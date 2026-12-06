namespace Rauchmelder {
  export const relayVersion = '0.1.2';
  const protocol = 1;
  const endpoint = 'rauchmelder_backend/';
  export const relayKinds = {
    smoke:['Rauch erkannt','fire'], pre_alarm:['Voralarm gemeldet','pre_alarm'],
    fire:['Feueralarmsirene gemeldet','fire'], burglar:['Einbruchalarm gemeldet','burglar'],
    panel:['Alarmanlage ausgelöst','burglar']
  } as const;
  type Kind = keyof typeof relayKinds;
  type RelayDevice = {device:string; smoke:string; siren:string; alarm:string};
  type RelayRule = {id:string; event:Kind; source:string|RelayDevice; targets:RelayDevice[]; enabled:boolean; allow_siren:boolean};
  type Settings = {enabled:boolean; rules:RelayRule[]};
  type Result = {outcome:'sent'|'failed'|'skipped'; reason?:string};
  type RelayEvent = {id:string; source:string; event:Kind; time:string; tone:string; targets:string[]; results:Record<string,Result>};
  export type ResetReport = {cleared:number; pending:number};
  export type RelaySnapshot = {api:number; version:string; revision:string; config:Settings;
    status:string; active_sources:string[]; events:RelayEvent[]; reset?:ResetReport|null;
    pending?:{device:string; entity?:string; kind:string; reset:boolean}[]; unmapped_intent?:boolean};

  const states:Record<string,string> = {
    disabled:'Deaktiviert', active:'Betriebsbereit', unavailable:'Backend nicht erreichbar', configuration_error:'Konfigurationsfehler',
    not_installed:'Backend nicht installiert', incompatible_version:'Inkompatible Backend-Version',
    unauthorized:'Backend-Daten nur für Administratoren', loading:'Backend wird geladen'
  };
  const reasons:Record<string,string> = {
    configuration_changed:'Konfiguration geändert', unavailable:'Nicht erreichbar',
    source_changed:'Quelle geändert', echo:'Mögliche Sirenenrückmeldung', registry:'Registerzuordnung ungültig',
    smoke:'Ziel meldet Rauch', uncertain:'Zustand unbekannt, veraltet oder nicht eindeutig',
    option:'Befehl nicht unterstützt', duplicate_or_priority:'Doppelter Befehl oder höhere Alarmpriorität',
    capacity:'Kapazitätsgrenze erreicht', storage:'Lokale Speicherung fehlgeschlagen', service:'HA-Service fehlgeschlagen'
  };

  function errorCode(error: unknown) {
    return (error as {code?:string} | undefined)?.code ?? 'unavailable';
  }

  export class RelayConnection {
    snapshot?: RelaySnapshot;
    state = 'not_installed';
    private connection?: Hass['connection'];
    private epoch = 0;
    private unsubscribe?: () => void;

    constructor(private changed: () => void) {}

    disconnect() {
      this.epoch++;
      this.unsubscribe?.();
      this.unsubscribe = undefined;
      this.connection = undefined;
      this.snapshot = undefined;
    }

    connect(hass: Hass | undefined, retry = false) {
      const connection = hass?.connection;
      if (!retry && connection && connection === this.connection && hass?.connected !== false && connection.connected !== false) return;
      if (!connection?.subscribeMessage || hass?.connected === false || connection.connected === false) {
        const state = connection?.connected === false || hass?.connected === false ? 'unavailable' : 'not_installed';
        if (retry || this.connection || this.state !== state) {
          this.disconnect();
          this.state = state;
          this.changed();
        }
        return;
      }
      this.disconnect();
      this.connection = connection;
      if (hass?.user?.is_admin === false) {
        this.state = 'unauthorized';
        this.changed();
        return;
      }
      const epoch = this.epoch;
      this.state = 'loading';
      this.changed();
      void connection.subscribeMessage<RelaySnapshot>(snapshot => {
        if (epoch !== this.epoch) return;
        this.snapshot = snapshot.api === protocol ? snapshot : undefined;
        this.state = this.snapshot?.status ?? 'incompatible_version';
        this.changed();
      },{type:endpoint+'subscribe',api:protocol}).then(unsubscribe => {
        if (epoch === this.epoch) this.unsubscribe = unsubscribe;
        else unsubscribe();
      }).catch(error => {
        if (epoch !== this.epoch) return;
        const code = errorCode(error);
        this.state = code === 'unknown_command' ? 'not_installed' : Object.hasOwn(states,code) ? code : 'unavailable';
        this.changed();
      });
    }
  }

  export function requestRelayReset(hass: Hass) {
    if (!hass.callWS) return Promise.reject(Error('Backend nicht verfügbar'));
    return hass.callWS<ResetReport>({type:endpoint+'reset',api:protocol});
  }

  export function resetLabel(report: ResetReport) {
    return (report.pending ? (report.cleared ? 'Rücksetzung teilweise abgeschlossen' : 'Rücksetzung ausstehend') :
      'Rücksetzung abgeschlossen')+
      ' · '+report.cleared+' freigegeben, '+report.pending+' ausstehend';
  }

  export function relayDashboard(container: HTMLElement, state: string, snapshot?: RelaySnapshot, hass?: Hass,
    reset?: () => void, feedback = '', preview = false) {
    const label = (id: string) => {
      const name = hass?.states[id]?.attributes.friendly_name;
      return typeof name === 'string' ? name : id;
    };
    const open = container.querySelector('details')?.open ?? true;
    container.replaceChildren(el('h2','','Automatische Alarmvernetzung'),
      el('p','',states[state] ?? states.unavailable));
    const version = el('small','', 'Karte '+relayVersion+(snapshot ? ' · Backend '+snapshot.version : ''));
    container.append(version);
    if (reset || preview) {
      const control = button('Alarmvernetzung zurücksetzen',()=>reset?.(),'control');
      control.dataset.action='reset-relay';
      control.disabled = !reset || preview;
      container.append(control);
    }
    if (feedback) container.append(el('p','',feedback));
    if (snapshot?.reset) container.append(el('p','',resetLabel(snapshot.reset)));
    if (snapshot?.unmapped_intent) container.append(el('p','','Sirenenweiterleitung bei vollem Ereignisjournal gesperrt. Rücksetzung anfordern.'));
    if (snapshot?.pending?.length) {
      const pending = el('ul','relay-pending');
      for (const item of snapshot.pending) {
        const cause = item.kind==='manual' ? 'Manueller Test · keine Weiterleitung' :
          item.kind==='query' ? 'Statusabfrage · Rückmeldung ausstehend' :
          item.kind==='stopping' ? 'Stopp angefordert · Ruhe-/Stummmeldung ausstehend' :
          item.kind==='failed' ? 'Übermittlung unbestätigt · Ruhe-/Stummmeldung ausstehend' :
          item.kind==='reset' ? 'Alarm weiterhin aktiv oder Gerätezustand unklar' : 'Erwartete Sirenenrückmeldung';
        pending.append(el('li','',label(item.entity ?? item.device)+' · '+cause+(item.reset ? ' · Rücksetzung ausstehend' : '')));
      }
      container.append(pending);
    }
    if (!snapshot?.events.length) return;
    const history = el('details','relay-history');
    history.open = open;
    history.append(el('summary','','Letzte Weiterleitungen'));
    for (const event of snapshot.events.slice(0,32)) {
      const item = el('div','relay-event');
      const partial = Object.values(event.results).some(result=>result.outcome==='failed');
      const complete = event.targets.every(id=>Boolean(event.results[id]));
      item.append(el('strong','',(partial ? 'Teilweise fehlgeschlagen' : complete ? 'Verarbeitet' : 'In Verarbeitung')+
        ' · '+(relayKinds[event.event]?.[0] ?? event.event)),el('p','',label(event.source)+' · '+
        new Date(event.time).toLocaleString('de-DE')+' · '+event.tone));
      const rows = el('ul');
      for (const target of event.targets) {
        const result = event.results[target];
        const description = !result ? 'Ausstehend' : result.outcome==='sent' ? 'An Home Assistant übermittelt' :
          (result.outcome==='failed' ? 'Fehlgeschlagen' : 'Übersprungen')+' · '+(reasons[result.reason ?? ''] ?? 'Unbekannt');
        rows.append(el('li','',label(target)+' · '+description));
      }
      item.append(rows);
      history.append(item);
    }
    container.append(el('small','','Die Übermittlung ist keine unabhängige Bestätigung der Gerätewirkung.'),history);
  }

  function verifiedDevices(hass: Hass | undefined, config: Config) {
    const devices = new Map<string,{name:string; ref:RelayDevice}>();
    const ambiguous = new Set<string>();
    for (const item of config.devices) {
      const {smoke,siren_state:siren,alarm} = item.entities;
      if (!smoke || !siren || !alarm) continue;
      const owner = hass?.entities?.[smoke]?.device_id;
      if (!owner || (item.registry_id && item.registry_id !== owner) ||
          [siren,alarm].some(id=>hass?.entities?.[id]?.device_id !== owner)) continue;
      const previous = devices.get(owner)?.ref;
      if (previous && (previous.smoke!==smoke || previous.siren!==siren || previous.alarm!==alarm)) ambiguous.add(owner);
      devices.set(owner,{name:item.name,ref:{device:owner,smoke,siren,alarm}});
    }
    for (const owner of ambiguous) devices.delete(owner);
    return devices;
  }

  export class RelayEditor {
    private view?: HTMLElement;
    private client = new RelayConnection(()=>this.onSnapshot());
    private draft?: Settings;
    private revision?: string;
    private saving = false;
    private message = '';

    constructor(private context: () => {hass?:Hass; config:Config}) {}

    mount() {
      this.view = el('div','section-body');
      this.render();
      return this.view;
    }

    connect() { this.client.connect(this.context().hass); }
    disconnect() { this.client.disconnect(); this.draft = undefined; this.revision = undefined; }

    private onSnapshot() {
      if (!this.draft && this.client.snapshot) this.reload();
      else this.refreshNotice();
    }

    private reload() {
      const snapshot = this.client.snapshot;
      this.draft = snapshot ? structuredClone(snapshot.config) : undefined;
      this.revision = snapshot?.revision;
      this.message = '';
      this.render();
    }

    private refreshNotice() {
      const snapshot = this.client.snapshot;
      const notice = this.view?.querySelector('.relay-config-status');
      if (!notice) return;
      const changed = snapshot && this.revision && snapshot.revision !== this.revision;
      const active = snapshot?.active_sources.length ? ' Eine Quelle meldet bereits Alarm. Nur neue Ereignisse können weitergeleitet werden.' : '';
      notice.textContent = (states[this.client.state] ?? states.unavailable)+(changed ?
        ' Die Backend-Regeln haben sich geändert. Lade sie vor dem Speichern neu.' : '')+active+(this.message ? ' '+this.message : '');
      const save = this.view?.querySelector<HTMLButtonElement>('[data-relay-save]');
      if (save) save.disabled = this.saving || Boolean(changed) || !snapshot;
    }

    private async save() {
      const {hass} = this.context();
      if (!this.draft || !this.revision || !hass?.callWS || this.saving) return;
      const active = this.draft.enabled && this.draft.rules.some(rule=>{
        if (!rule.enabled) return false;
        const id = typeof rule.source==='string' ? rule.source : rule.event==='smoke' ? rule.source.smoke : rule.source.siren;
        const expected = rule.event==='panel' ? 'triggered' : rule.event==='smoke' ? 'on' : rule.event;
        return hass.states[id]?.state===expected;
      });
      const caution = active ? '\nEine Quelle meldet bereits Alarm. Nur neue Ereignisse können weitergeleitet werden.' : '';
      if (!window.confirm('Diese Regeln gelten installationsweit und können Sirenen auslösen. Änderungen speichern?'+caution)) return;
      this.saving = true;
      this.refreshNotice();
      try {
        this.client.snapshot = await hass.callWS<RelaySnapshot>({
          type:endpoint+'save',api:protocol,revision:this.revision,config:structuredClone(this.draft)
        });
        this.reload();
        this.message = 'Gespeichert.';
      } catch (error) {
        this.message = errorCode(error)==='invalid_rules' ? 'Regeln, Freigaben und Gerätezuordnungen prüfen.' :
          errorCode(error)==='conflict' ? 'Die Regeln wurden anderweitig geändert. Bitte neu laden.' : 'Speichern fehlgeschlagen.';
      } finally {
        this.saving = false;
        this.refreshNotice();
      }
    }

    private toggle(label: string, checked: boolean, update: (value:boolean)=>void) {
      const wrap = el('label','check');
      const input = el('input');
      input.type = 'checkbox';
      input.checked = checked;
      input.addEventListener('change',()=>update(input.checked));
      wrap.append(input,document.createTextNode(label));
      return wrap;
    }

    private choose(label: string, options: [string,string][], value: string, update: (value:string)=>void) {
      const wrap = el('label','field');
      const input = el('select');
      for (const [id,name] of options) {
        const option = el('option','',name);
        option.value = id;
        input.append(option);
      }
      input.value = value;
      input.addEventListener('change',()=>update(input.value));
      wrap.append(document.createTextNode(label),input);
      return wrap;
    }

    private render() {
      if (!this.view) return;
      const {hass,config} = this.context();
      const verified = verifiedDevices(hass,config);
      const notice = el('p','hint relay-config-status');
      notice.setAttribute('role','status');
      const link = el('a','','Backend-Installationsanleitung');
      link.href = 'https://github.com/tach2004/rauchmelder-card#installation';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      this.view.replaceChildren(notice,link,button('Backend prüfen',()=>this.client.connect(this.context().hass,true)));
      const draft = this.draft;
      if (!draft) { this.refreshNotice(); return; }
      this.view.append(this.toggle('Alarmvernetzung installationsweit aktivieren',draft.enabled,value=>{draft.enabled=value;}),
        el('p','hint','Das Backend arbeitet auch bei geschlossenem Dashboard. Ausblenden deaktiviert nur die Anzeige.'));
      for (const rule of draft.rules) {
        const panel = rule.event==='panel';
        const source = rule.source;
        const sourceId = typeof source==='string' ? source : source.device;
        const fallbackName = typeof source==='string' ? source : source.smoke;
        const names = (device:RelayDevice) => verified.get(device.device)?.name ?? device.smoke;
        const line = el('fieldset','section-body');
        line.append(el('legend','',(verified.get(sourceId)?.name ?? fallbackName)+' · '+relayKinds[rule.event][0]+' → '+
          (rule.targets.map(names).join(', ') || 'Keine Ziele')));
        line.append(this.choose('Alarmereignis',Object.entries(relayKinds).map(([id,[label]])=>[id,label]),rule.event,value=>{
          rule.event = value as Kind;
          if (value==='panel' && !panel) rule.source=config.alarm_panel ?? '';
          else if (value!=='panel' && panel) rule.source=verified.values().next().value?.ref ?? '';
          rule.targets=rule.targets.filter(target=>typeof rule.source==='string' || target.device!==rule.source.device);
          rule.enabled=false; rule.allow_siren=false; this.render();
        }),el('p','hint','Nativer Befehl · '+relayKinds[rule.event][1]));
        const sources: [string,string][] = panel
          ? Object.keys(hass?.states ?? {}).filter(id=>entityId(id,'alarm_control_panel')).map(id=>[id,id===config.alarm_panel ? 'Konfigurierte Alarmzentrale · '+id : id])
          : [...verified].map(([id,device])=>[id,device.name]);
        if (!sources.some(([id])=>id===sourceId) && sourceId) sources.unshift([sourceId,fallbackName+' (prüfen)']);
        line.append(this.choose(panel ? 'Alarmzentrale' : 'Auslösender Melder',[['','Auswählen'],...sources],sourceId,id=>{
          rule.source=panel ? id : verified.get(id)?.ref ?? '';
          rule.targets=rule.targets.filter(target=> target.device!==id);
          this.render();
        }));
        const candidates = new Map(rule.targets.map(target=>[target.device,target]));
        for (const [id,{ref}] of verified) if (panel || id!==sourceId) candidates.set(id,ref);
        for (const [id,target] of candidates) {
          line.append(this.toggle(names(target),rule.targets.some(item=>item.device===id),checked=>{
            rule.targets=rule.targets.filter(item=>item.device!==id);
            if (checked) rule.targets.push(target);
            this.render();
          }));
        }
        line.append(button('Alle weiteren Melder auswählen',()=>{
          rule.targets=[...verified.values()].map(item=>item.ref).filter(item=>panel || item.device!==sourceId);
          this.render();
        }));
        if (rule.event!=='smoke' && !panel) {
          line.append(this.toggle('Gemeldeten Sirenenzustand ausdrücklich freigeben',rule.allow_siren,value=>{
            rule.allow_siren=value;
          }));
        }
        line.append(this.toggle('Regel aktivieren',rule.enabled,value=>{rule.enabled=value;}),
          button('Regel löschen',()=>{draft.rules=draft.rules.filter(item=>item!==rule);this.render();}));
        this.view.append(line);
      }
      const save = button('Backend-Regeln speichern',()=>void this.save());
      save.dataset.relaySave = '';
      this.view.append(button('Neue Regel hinzufügen',()=>{
          const first = verified.values().next().value?.ref;
          if (!first && !config.alarm_panel) return;
          draft.rules.push({id:crypto.randomUUID(),event:first ? 'smoke' : 'panel',source:first ?? config.alarm_panel!,
            targets:[],enabled:false,allow_siren:false});
          this.render();
        }), save,button('Backend-Regeln neu laden',()=>this.reload()));
      this.refreshNotice();
    }
  }

  export const relayExamples = ['smoke','pre_alarm','fire','burglar','panel','partial','disabled','not_installed','manual','reset_pending','reset_done'] as const;
  export type RelayExample = typeof relayExamples[number];
  export function relayExampleLabel(key: RelayExample) {
    if (key==='partial') return 'Teilweise fehlgeschlagen';
    if (key==='manual') return 'Manueller Test';
    if (key==='reset_pending') return 'Rücksetzung ausstehend';
    if (key==='reset_done') return 'Rücksetzung abgeschlossen';
    return key==='disabled' ? 'Deaktiviert' : key==='not_installed' ? 'Backend nicht verfügbar' : relayKinds[key][0]+' · übermittelt';
  }

  export function demoRelay(example: RelayExample) {
    if (example==='disabled' || example==='not_installed') return {state:example};
    const kind = example==='partial' ? 'smoke' : example;
    if (kind==='manual' || kind==='reset_pending' || kind==='reset_done') {
      const snapshot:RelaySnapshot = {
        api:protocol,version:relayVersion,revision:'demo',status:'active',config:{enabled:true,rules:[]},
        active_sources:[],events:[],
        pending:kind==='reset_done' ? [] : [{device:'Demomelder B',kind:kind==='manual' ? 'manual' : 'automatic',reset:kind==='reset_pending'}],
        reset:kind==='manual' ? null : {cleared:2,pending:kind==='reset_pending' ? 1 : 0}
      };
      return {state:'active',snapshot};
    }
    const targets = ['Demomelder B','Demomelder C'];
    const results:Record<string,Result> = {
      [targets[0]]:{outcome:'sent'}, [targets[1]]:example==='partial' ? {outcome:'failed',reason:'service'} : {outcome:'sent'}
    };
    const snapshot:RelaySnapshot = {
      api:protocol,version:relayVersion,revision:'demo',status:'active',
      config:{enabled:true,rules:[]},active_sources:[],
      events:[{id:'demo',source:example==='panel' ? 'Demo-Alarmanlage' : 'Demomelder A',
        event:kind,time:new Date().toISOString(),tone:relayKinds[kind][1],targets,results}]
    };
    return {state:'active',snapshot};
  }
}
