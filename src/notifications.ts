namespace Rauchmelder {
  export type NotificationKind = 'smoke'|'pre_alarm'|'fire'|'burglar'|'panel';
  type NotificationDevice = {device:string; smoke:string; siren:string; alarm:string};
  export type NotificationInterruptionLevel = 'inherit'|'standard'|'passive'|'active'|'time-sensitive'|'critical';
  type NotificationRule = {id:string; event:NotificationKind; source:string|NotificationDevice; enabled:boolean; ios_interruption_level:NotificationInterruptionLevel};
  export type NotificationSettings = {enabled:boolean; rules:NotificationRule[]};
  type NotificationSnapshot = {revision:string; config:NotificationSettings; status:string};

  export class NotificationsEditor {
    private view?:HTMLElement;
    private snapshot?:NotificationSnapshot;
    private draft?:NotificationSettings;
    private unsubscribe?:()=>void;
    private connection?:Hass['connection'];
    private connecting=false;
    private epoch=0;
    private revision?:string;
    private saving=false;
    private message='';

    constructor(private context:()=>{hass?:Hass; config:Config}) {}

    mount() {
      this.view=el('div','section-body');
      this.render();
      return this.view;
    }

    connect() {
      const hass=this.context().hass, connection=hass?.connection;
      if (!connection?.subscribeMessage || hass?.connected===false || connection.connected===false) {
        this.disconnect();
        this.message='Home-Assistant-Verbindung nicht verfügbar.';
        this.render();
        return;
      }
      if (hass?.user?.is_admin===false) {
        this.disconnect();
        this.message='Für die Benachrichtigungseinstellungen sind Administratorrechte erforderlich.';
        this.render();
        return;
      }
      if (connection===this.connection && (this.unsubscribe || this.connecting)) return;
      this.disconnect();
      this.connection=connection;
      const epoch=this.epoch;
      this.connecting=true;
      void connection.subscribeMessage<NotificationSnapshot>(snapshot=>{
        if(epoch!==this.epoch) return;
        this.snapshot=snapshot;
        if (snapshot.status==='starting'||snapshot.status==='unavailable') this.render();
        else if (!this.draft) this.reload();
        else this.render();
      },{type:'rauchmelder_backend/notifications/subscribe',api:1}).then(unsubscribe=>{
        if(epoch===this.epoch && this.connection===connection) {
          this.unsubscribe=unsubscribe;
          this.connecting=false;
        } else unsubscribe();
      }).catch(()=>{
        if(epoch!==this.epoch) return;
        this.unsubscribe=undefined;
        this.connection=undefined;
        this.connecting=false;
        this.message='Backend nicht erreichbar oder keine Administratorrechte.';
        this.render();
      });
    }

    disconnect() {
      this.epoch++;
      this.unsubscribe?.();
      this.unsubscribe=undefined;
      this.connection=undefined;
      this.connecting=false;
      this.snapshot=undefined;
      this.draft=undefined;
      this.revision=undefined;
    }

    private reload() {
      this.draft=this.snapshot?structuredClone(this.snapshot.config):undefined;
      this.revision=this.snapshot?.revision;
      this.message='';
      this.render();
    }

    private devices() {
      const {hass,config}=this.context();
      const result=new Map<string,NotificationDevice>();
      for(const device of config.devices) {
        const smoke=device.entities.smoke, siren=device.entities.siren_state, alarm=device.entities.alarm;
        const owner=smoke?hass?.entities?.[smoke]?.device_id:undefined;
        if(!owner||!smoke||!siren||!alarm) continue;
        if(hass?.entities?.[siren]?.device_id!==owner||hass?.entities?.[alarm]?.device_id!==owner) continue;
        result.set(owner,{device:owner,smoke,siren,alarm});
      }
      return result;
    }

    private async save() {
      const hass=this.context().hass;
      if(!hass?.callWS||!this.snapshot||!this.draft||!this.revision||this.saving) return;
      if(this.snapshot.revision!==this.revision) {
        this.message='Die Konfiguration wurde zwischenzeitlich geändert. Bitte zuerst neu laden.';
        this.render();
        return;
      }
      const submittedRevision=this.revision;
      this.saving=true;this.render();
      try {
        const saved=await hass.callWS<NotificationSnapshot>({
          type:'rauchmelder_backend/notifications/save',api:1,
          revision:submittedRevision,config:structuredClone(this.draft)
        });
        // A subscription update may already contain a subsequent save. Never
        // replace that newer snapshot with the response to this older request.
        if(this.snapshot?.revision===submittedRevision || this.snapshot?.revision===saved.revision) {
          this.snapshot=saved;
          this.reload();
          this.message='Benachrichtigungsregeln gespeichert.';
        } else {
          this.message='Nach dem Speichern wurden weitere Änderungen erkannt. Bitte neu laden.';
        }
      } catch(error) {
        const code=(error as {code?:string})?.code;
        this.message=code==='invalid_rules'?'Bitte Ereignisse und Melderzuordnungen prüfen.':
          code==='conflict'?'Die Konfiguration wurde geändert. Bitte neu laden.':'Speichern fehlgeschlagen.';
      } finally {this.saving=false;this.render();}
    }

    private render() {
      if(!this.view) return;
      const {hass,config}=this.context();
      const draft=this.draft, devices=this.devices();
      const status=this.snapshot?.status==='active'?'Gestartet – Benachrichtigungen aktiv (Initialisierung erfolgreich)':
        this.snapshot?.status==='disabled'?'Gestartet – Benachrichtigungen deaktiviert (Initialisierung erfolgreich)':
        this.snapshot?.status==='starting'?'Initialisierung läuft parallel zur Alarmvernetzung …':
        this.snapshot?.status==='configuration_error'?'Fehler: Benachrichtigungskonfiguration konnte nicht geladen werden oder ist ungültig.':
        this.snapshot?.status==='unavailable'?'Benachrichtigungsbackend nicht verfügbar':'Verbindung wird hergestellt …';
      const changed=Boolean(draft && this.revision && this.snapshot &&
        this.snapshot.revision!==this.revision);
      const notice=el('p','hint',this.message||(changed?
        'Die Benachrichtigungskonfiguration wurde zwischenzeitlich geändert. Bitte neu laden.':status));
      notice.setAttribute('role','status');
      this.view.replaceChildren(notice,button('Benachrichtigungsbackend prüfen',()=>{
        this.disconnect();
        this.connect();
      }));
      if(!draft || this.snapshot?.status==='starting' || this.snapshot?.status==='unavailable') {
        this.view.append(el('p','hint','Die unabhängige Benachrichtigungskonfiguration wird vom Backend geladen. Die Alarmvernetzung bleibt währenddessen separat verfügbar.'));
        return;
      }
      const master=el('label','check'), checkbox=el('input');
      checkbox.type='checkbox';checkbox.checked=draft.enabled;
      checkbox.addEventListener('change',()=>{draft.enabled=checkbox.checked;});
      master.append(checkbox,document.createTextNode('HA-Benachrichtigungen installationsweit aktivieren'));
      this.view.append(
        master,
        el('p','hint','Unabhängig von der automatischen Alarmvernetzung. Änderungen an Weiterleitungsregeln beeinflussen diese Einstellungen nicht.'),
        el('p','hint','Eine einzige Automation aus dem Benachrichtigungs-Blueprint genügt. Lege für jedes gewünschte Ereignis eine eigene Regel an und wähle darin die Quellmelder per Checkbox aus. Rauch, Feueralarmsirene, Voralarm, Einbruchalarm und Alarmanlage bleiben getrennte Ereignisse. Die iOS-Unterbrechungsstufe gilt für alle Quellmelder derselben Regel.')
      );
      const events:[NotificationKind,string][]=[
        ['smoke','Rauch'],['fire','Feueralarmsirene'],['pre_alarm','Voralarm'],
        ['burglar','Einbruchalarm'],['panel','Alarmanlage']
      ];
      const ruleSourceId=(rule:NotificationRule)=>typeof rule.source==='string'?rule.source:rule.source.device;
      const interruptionLevels:[NotificationInterruptionLevel,string][]=[
        ['inherit','Blueprint-Einstellung übernehmen'],['standard','Standard'],['passive','Passiv'],
        ['active','Aktiv'],['time-sensitive','Zeitkritisch'],['critical','Kritisch']
      ];
      const configuredEvents=[...new Set(draft.rules.map(rule=>rule.event))];
      for(const ruleEvent of configuredEvents) {
        const eventRules=draft.rules.filter(rule=>rule.event===ruleEvent);
        const row=el('fieldset','section-body');
        row.append(el('legend','','Benachrichtigungsregel'));

        const event=el('select');
        for(const [id,label] of events) {
          const option=el('option','',label);
          option.value=id;
          option.disabled=(id!==ruleEvent&&configuredEvents.includes(id))||
            (id==='panel'&&(!config.alarm_panel||eventRules.length>1))||
            (id!=='panel'&&devices.size===0);
          event.append(option);
        }
        event.value=ruleEvent;
        event.addEventListener('change',()=>{
          if(!eventRules.length)return;
          const nextEvent=event.value as NotificationKind;
          if(nextEvent==='panel') {
            const keep=eventRules[0];
            draft.rules=draft.rules.filter(item=>item.event!==ruleEvent||item===keep);
            keep.event=nextEvent;
            keep.source=config.alarm_panel||'';
          } else if(ruleEvent==='panel') {
            const keep=eventRules[0];
            keep.event=nextEvent;
            keep.source=devices.values().next().value||'';
          } else {
            for(const rule of eventRules) rule.event=nextEvent;
          }
          this.render();
        });
        const eventLabel=el('label','field');
        eventLabel.append(document.createTextNode('Ereignis'),event);
        row.append(eventLabel);

        const options:Array<{id:string;label:string;source:string|NotificationDevice}>=ruleEvent==='panel'
          ? (config.alarm_panel?[{id:config.alarm_panel,label:'Konfigurierte Alarmanlage',source:config.alarm_panel}]:[])
          : [...devices].map(([id,ref])=>({
              id,
              label:hass?.devices?.[id]?.name_by_user||hass?.devices?.[id]?.name||ref.smoke,
              source:ref
            }));
        for(const rule of eventRules) {
          const id=ruleSourceId(rule);
          if(!options.some(option=>option.id===id))
            options.push({id,label:id+' (nicht verfügbar)',source:rule.source});
        }
        for(const option of options) {
          const sourceRule=eventRules.find(rule=>ruleSourceId(rule)===option.id);
          const sourceLabel=el('label','check'), sourceCheckbox=el('input');
          sourceCheckbox.type='checkbox';
          sourceCheckbox.checked=Boolean(sourceRule);
          sourceCheckbox.addEventListener('change',()=>{
            const current=draft.rules.find(rule=>rule.event===ruleEvent&&ruleSourceId(rule)===option.id);
            if(sourceCheckbox.checked) {
              if(!current) {
                const levels=new Set(eventRules.map(rule=>rule.ios_interruption_level??'inherit'));
                const allEnabled=eventRules.length>0&&eventRules.every(rule=>rule.enabled);
                draft.rules.push({
                  id:crypto.randomUUID(),event:ruleEvent,source:option.source,enabled:allEnabled,
                  ios_interruption_level:levels.size===1?[...levels][0]:'inherit'
                });
              }
            } else if(current) {
              draft.rules=draft.rules.filter(rule=>rule!==current);
            }
            this.render();
          });
          sourceLabel.append(sourceCheckbox,document.createTextNode(option.label));
          row.append(sourceLabel);
        }

        const allEnabled=eventRules.length>0&&eventRules.every(rule=>rule.enabled);
        const someEnabled=eventRules.some(rule=>rule.enabled);
        const enabled=el('label','check'), active=el('input');
        active.type='checkbox';
        active.checked=allEnabled;
        active.indeterminate=someEnabled&&!allEnabled;
        active.addEventListener('change',()=>{
          for(const rule of eventRules) rule.enabled=active.checked;
          this.render();
        });
        enabled.append(active,document.createTextNode('Regel aktivieren'));
        row.append(enabled);

        const activeLevels=new Set(eventRules.map(rule=>rule.ios_interruption_level??'inherit'));
        const interruption=el('select');
        if(activeLevels.size>1) {
          const mixed=el('option','','Unterschiedliche Einstellungen beibehalten');
          mixed.value='__mixed__';
          interruption.append(mixed);
        }
        for(const [id,label] of interruptionLevels) {
          const option=el('option','',label);
          option.value=id;
          interruption.append(option);
        }
        interruption.value=activeLevels.size===1?[...activeLevels][0]:'__mixed__';
        interruption.addEventListener('change',()=>{
          if(interruption.value==='__mixed__') return;
          for(const rule of eventRules)
            rule.ios_interruption_level=interruption.value as NotificationInterruptionLevel;
          this.render();
        });
        const interruptionLabel=el('label','field');
        interruptionLabel.append(document.createTextNode('iOS-Unterbrechungsstufe'),interruption);
        row.append(interruptionLabel);
        row.append(button('Regel löschen',()=>{
          draft.rules=draft.rules.filter(rule=>rule.event!==ruleEvent);
          this.render();
        }));
        this.view.append(row);
      }

      const nextEvent=events.find(([id])=>!draft.rules.some(rule=>rule.event===id)&&
        (id==='panel'?Boolean(config.alarm_panel):devices.size>0));
      const addRule=button('Neue Benachrichtigungsregel',()=>{
        if(!nextEvent)return;
        const [id]=nextEvent;
        const source=id==='panel'?config.alarm_panel:devices.values().next().value;
        if(!source)return;
        draft.rules.push({id:crypto.randomUUID(),event:id,source,enabled:false,ios_interruption_level:'inherit'});
        this.render();
      });
      addRule.disabled=!nextEvent;
      const save=button('Benachrichtigungen speichern',()=>void this.save());
      save.disabled=this.saving||!this.revision||changed;
      this.view.append(addRule,save,button('Konfiguration neu laden',()=>this.reload()));
      if(this.saving) this.view.append(el('p','hint','Speichern …'));
    }
  }
}


namespace Rauchmelder {
  export type NotificationHistoryItem = {
    event_id:string;
    event_type:NotificationKind;
    source_entity:string;
    source_name:string;
    source_device?:string|null;
    source_state:string;
    occurred_at:string;
    status:'pending'|'sent'|'unconfirmed'|'suppressed';
    target?:string|null;
    reported_at?:string|null;
    suppression_reason?:'automatic'|'failed'|'legacy'|'reset'|'stopping'|null;
    manual?:boolean;
  };
  export type NotificationDashboardSnapshot = {
    revision:string;
    config:NotificationSettings;
    status:string;
    initialized:boolean;
    active_rules:number;
    history:NotificationHistoryItem[];
  };

  const notificationStatusLabels:Record<string,string> = {
    active:'Betriebsbereit',
    disabled:'Deaktiviert',
    starting:'Initialisierung läuft',
    configuration_error:'Konfigurationsfehler',
    unavailable:'Backend nicht erreichbar',
    loading:'Backend wird geladen',
    not_installed:'Backend nicht installiert',
    incompatible_version:'Inkompatible Backend-Version',
    unauthorized:'Backend-Daten nur für Administratoren'
  };
  const notificationEventLabels:Record<NotificationKind,string> = {
    smoke:'Rauch erkannt',
    pre_alarm:'Voralarm',
    fire:'Feueralarm',
    burglar:'Einbruchalarm',
    panel:'Alarmanlage ausgelöst'
  };
  const notificationResultLabels:Record<NotificationHistoryItem['status'],string> = {
    pending:'Notify-Aufruf ausstehend',
    sent:'Notify-Service erfolgreich ausgeführt',
    unconfirmed:'Keine Erfolgsrückmeldung erhalten',
    suppressed:'Benachrichtigung unterdrückt'
  };
  const notificationSuppressionMessages:Record<string,string> = {
    automatic:'Rückmeldung eines automatisch weitergeleiteten Alarms – Echo-Schutz verhindert eine doppelte Benachrichtigung.',
    failed:'Ein vorheriger Sirenenbefehl konnte nicht sicher bestätigt werden – die Meldung wird vorsorglich unterdrückt.',
    legacy:'Ein älterer Sirenenbefehl ist noch nicht eindeutig abgeschlossen – die Meldung wird vorsorglich unterdrückt.',
    reset:'Ein zurückgesetzter Sirenenbefehl ist noch nicht eindeutig abgeschlossen – die Meldung wird vorsorglich unterdrückt.',
    stopping:'Ein Sirenen-Stopp ist noch nicht eindeutig abgeschlossen – die Meldung wird vorsorglich unterdrückt.'
  };

  export class NotificationsConnection {
    snapshot?:NotificationDashboardSnapshot;
    state='not_installed';
    private connection?:Hass['connection'];
    private epoch=0;
    private unsubscribe?:()=>void;
    private connecting=false;

    constructor(private changed:()=>void) {}

    disconnect() {
      this.epoch++;
      this.unsubscribe?.();
      this.unsubscribe=undefined;
      this.connection=undefined;
      this.connecting=false;
      this.snapshot=undefined;
      this.state='not_installed';
    }

    connect(hass:Hass|undefined,retry=false) {
      const connection=hass?.connection;
      if(!retry && connection && connection===this.connection &&
          hass?.connected!==false && connection.connected!==false &&
          (this.unsubscribe || this.connecting)) return;
      if(!connection?.subscribeMessage || hass?.connected===false || connection.connected===false) {
        const state=connection?.connected===false || hass?.connected===false?'unavailable':'not_installed';
        if(retry || this.connection || this.state!==state) {
          this.disconnect();
          this.state=state;
          this.changed();
        }
        return;
      }
      this.disconnect();
      this.connection=connection;
      if(hass?.user?.is_admin===false) {
        this.state='unauthorized';
        this.changed();
        return;
      }
      const epoch=this.epoch;
      this.connecting=true;
      this.state='loading';
      this.changed();
      void connection.subscribeMessage<NotificationDashboardSnapshot>(snapshot=>{
        if(epoch!==this.epoch) return;
        if(!snapshot || typeof snapshot.status!=='string' || !snapshot.config ||
            !Array.isArray(snapshot.config.rules) || !Array.isArray(snapshot.history)) {
          this.snapshot=undefined;
          this.state='incompatible_version';
        } else {
          this.snapshot=snapshot;
          this.state=snapshot.status;
        }
        this.changed();
      },{type:'rauchmelder_backend/notifications/subscribe',api:1}).then(unsubscribe=>{
        if(epoch===this.epoch && this.connection===connection) {
          this.unsubscribe=unsubscribe;
          this.connecting=false;
        } else unsubscribe();
      }).catch(error=>{
        if(epoch!==this.epoch) return;
        this.unsubscribe=undefined;
        this.connecting=false;
        const code=(error as {code?:string}|undefined)?.code;
        this.state=code==='unknown_command'?'not_installed':
          code==='incompatible_version'?'incompatible_version':
          code==='unauthorized'?'unauthorized':'unavailable';
        this.changed();
      });
    }
  }

  export type NotificationResetReport = {cleared:number};

  export function requestNotificationReset(hass:Hass) {
    if (!hass.callWS) return Promise.reject(Error('Backend nicht verfügbar'));
    return hass.callWS<NotificationResetReport>({type:'rauchmelder_backend/notifications/reset',api:1});
  }

  type NotificationDashboardViewState = {
    state:string;
    snapshot?:NotificationDashboardSnapshot;
    hass?:Hass;
    resetting:boolean;
    message:string;
  };
  const notificationDashboardViewStates = new WeakMap<HTMLElement,NotificationDashboardViewState>();

  async function resetNotificationHistory(container:HTMLElement, viewState:NotificationDashboardViewState) {
    const hass=viewState.hass;
    if (!hass?.callWS || viewState.resetting || !viewState.snapshot?.history.length) return;
    if (!window.confirm('Nur den Benachrichtigungsverlauf in dieser Karte löschen? Benachrichtigungsregeln, HA-Mitteilungen, Handy-Pushs und Alarmvernetzung bleiben unverändert.')) return;
    viewState.resetting=true;
    viewState.message='Benachrichtigungsverlauf wird zurückgesetzt …';
    notificationDashboard(container,viewState.state,viewState.snapshot,viewState.hass);
    try {
      const report=await requestNotificationReset(hass);
      viewState.message=report.cleared===1?'1 Verlaufseintrag gelöscht.':
        report.cleared===0?'Der Benachrichtigungsverlauf war bereits leer.':
        report.cleared+' Verlaufseinträge gelöscht.';
    } catch {
      viewState.message='Benachrichtigungsverlauf konnte nicht zurückgesetzt werden.';
    } finally {
      viewState.resetting=false;
      notificationDashboard(container,viewState.state,viewState.snapshot,viewState.hass);
    }
  }

  export function notificationDashboard(
    container:HTMLElement,
    state:string,
    snapshot?:NotificationDashboardSnapshot,
    hass?:Hass
  ) {
    let viewState=notificationDashboardViewStates.get(container);
    if (!viewState) {
      viewState={state,snapshot,hass,resetting:false,message:''};
      notificationDashboardViewStates.set(container,viewState);
    }
    viewState.state=state;
    viewState.snapshot=snapshot;
    viewState.hass=hass;
    const open=container.querySelector('details')?.open??true;
    container.replaceChildren(
      el('h2','','HA-Benachrichtigungen'),
      el('p','',notificationStatusLabels[state]??notificationStatusLabels.unavailable)
    );
    if(snapshot) {
      const enabled=snapshot.config.enabled;
      const count=snapshot.active_rules??snapshot.config.rules.filter(rule=>rule.enabled).length;
      const ruleLabel=count===1?'1 aktivierte Regel':count+' aktivierte Regeln';
      container.append(el('small','',ruleLabel+' · '+(enabled?'installationsweit aktiviert':'installationsweit deaktiviert')));
    }
    container.append(el('p','hint','Die Regeln legen fest, welche Melder und Ereignisse Benachrichtigungen auslösen. Für HA-Mitteilungen und Push-Nachrichten genügt eine einzige Automation aus dem mitgelieferten Blueprint. Unterdrückte Rückmeldungen automatisch weitergeleiteter Alarme werden hier im Verlauf angezeigt.'));
    const history=snapshot?.history??[];
    if(snapshot) {
      const reset=button('Benachrichtigungsverlauf zurücksetzen',()=>void resetNotificationHistory(container,viewState),'control');
      reset.dataset.action='reset-notification-history';
      reset.disabled=!hass?.callWS||viewState.resetting||history.length===0;
      container.append(reset);
    }
    if(viewState.message) container.append(el('p','hint',viewState.message));
    if(!history.length) {
      container.append(el('p','hint','Noch keine Benachrichtigungsereignisse.'));
      return;
    }
    const details=el('details','notification-history');
    details.open=open;
    details.append(el('summary','','Letzte Benachrichtigungen'));
    const label=(id:string)=> {
      const name=hass?.entities?.[id]?.name??hass?.entities?.[id]?.original_name??hass?.states[id]?.attributes.friendly_name;
      return typeof name==='string'&&name?name:id;
    };
    for(const entry of history.slice(0,32)) {
      const item=el('div','relay-event');
      const heading=el('strong','',
        (notificationEventLabels[entry.event_type]??entry.event_type)+' · '+
        (notificationResultLabels[entry.status]??'Status unbekannt'));
      const when=Number.isNaN(Date.parse(entry.occurred_at))?entry.occurred_at:
        new Date(entry.occurred_at).toLocaleString('de-DE');
      item.append(heading,el('p','',(entry.source_name||label(entry.source_entity))+' · '+when));
      if(entry.target) item.append(el('p','', 'Ziel: '+label(entry.target)));
      if(entry.status==='suppressed') item.append(el('p','hint',notificationSuppressionMessages[entry.suppression_reason??'']??'Die Benachrichtigung wurde zur Vermeidung einer doppelten Meldung unterdrückt.'));
      else if(entry.status==='pending') item.append(el('p','hint','Warte auf Rückmeldung der Blueprint-Automation.'));
      if(entry.manual) item.append(el('p','hint','Manuell ausgelöster Alarmzustand – die Benachrichtigung wird trotzdem versendet.'));
      if(entry.reported_at) {
        const reported=Number.isNaN(Date.parse(entry.reported_at))?entry.reported_at:new Date(entry.reported_at).toLocaleString('de-DE');
        item.append(el('small','', 'Notify-Rückmeldung: '+reported));
      }
      item.append(el('small','', 'Quellzustand: '+entry.source_state));
      details.append(item);
    }
    container.append(details,el('small','',
      'Erfolg bestätigt nur die erfolgreiche Ausführung des HA-Notify-Serviceaufrufs, nicht den tatsächlichen Empfang oder das Lesen auf dem Endgerät.'));
  }

}
