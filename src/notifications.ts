namespace Rauchmelder {
  type NotificationKind = 'smoke'|'pre_alarm'|'fire'|'burglar'|'panel';
  type NotificationDevice = {device:string; smoke:string; siren:string; alarm:string};
  type NotificationRule = {id:string; event:NotificationKind; source:string|NotificationDevice; enabled:boolean};
  type NotificationSettings = {enabled:boolean; rules:NotificationRule[]};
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
      this.view.append(master,el('p','hint','Unabhängig von der automatischen Alarmvernetzung. Änderungen an Weiterleitungsregeln beeinflussen diese Einstellungen nicht.'));
      for(const rule of draft.rules) {
        const row=el('fieldset','section-body');
        row.append(el('legend','', 'Benachrichtigungsregel'));
        const event=el('select');
        const events:[NotificationKind,string][]=[
          ['smoke','Rauch erkannt'],['pre_alarm','Voralarm'],['fire','Feueralarm'],
          ['burglar','Einbruchalarm'],['panel','Alarmanlage ausgelöst']];
        for(const [id,label] of events){const option=el('option','',label);option.value=id;event.append(option);}
        event.value=rule.event;event.addEventListener('change',()=>{
          const wasPanel=rule.event==='panel';
          const becomesPanel=event.value==='panel';
          rule.event=event.value as NotificationKind;
          if(becomesPanel && !wasPanel) rule.source=config.alarm_panel||'';
          else if(!becomesPanel && wasPanel) rule.source=devices.values().next().value||'';
          this.render();
        });
        const eventLabel=el('label','field');eventLabel.append(document.createTextNode('Ereignis'),event);
        row.append(eventLabel);
        const source=el('select');
        const panel=rule.event==='panel';
        const options:[string,string][] = panel
          ? (config.alarm_panel?[[config.alarm_panel,'Konfigurierte Alarmanlage']]:[])
          : [...devices].map(([id,ref])=>[id,hass?.devices?.[id]?.name_by_user||hass?.devices?.[id]?.name||ref.smoke]);
        for(const [id,label] of options){const option=el('option','',label);option.value=id;source.append(option);}
        const current=typeof rule.source==='string'?rule.source:rule.source.device;
        if(current&&!options.some(([id])=>id===current)){const option=el('option','',current+' (nicht verfügbar)');option.value=current;source.append(option);}
        source.value=current;
        source.addEventListener('change',()=>{rule.source=panel?source.value:devices.get(source.value)||'';});
        const sourceLabel=el('label','field');sourceLabel.append(document.createTextNode('Quellmelder / Alarmanlage'),source);
        row.append(sourceLabel);
        const enabled=el('label','check'), active=el('input');active.type='checkbox';active.checked=rule.enabled;
        active.addEventListener('change',()=>{rule.enabled=active.checked;});
        enabled.append(active,document.createTextNode('Regel aktivieren'));row.append(enabled);
        row.append(button('Regel löschen',()=>{draft.rules=draft.rules.filter(item=>item!==rule);this.render();}));
        this.view.append(row);
      }
      const save=button('Benachrichtigungen speichern',()=>void this.save());
      save.disabled=this.saving||!this.revision||changed;
      this.view.append(button('Neue Benachrichtigungsregel',()=>{
        const first=devices.values().next().value;
        const panel=config.alarm_panel;
        if(!first&&!panel)return;
        draft.rules.push({id:crypto.randomUUID(),event:first?'smoke':'panel',source:first||panel!,enabled:false});
        this.render();
      }),save,button('Konfiguration neu laden',()=>this.reload()));
      if(this.saving) this.view.append(el('p','hint','Speichern …'));
    }
  }
}
