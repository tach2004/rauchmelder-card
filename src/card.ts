namespace Rauchmelder {
 export class Card extends HTMLElement {
  private c:Config=normalize({});private _h?:Hass;private root=this.attachShadow({mode:'open'});private selected='';private fingerprint='';private timer?:ReturnType<typeof setInterval>;private busy=false;private message='';private expanded=false;private resize?:ResizeObserver;private mobile=false;
  static getConfigElement(){return document.createElement('rauchmelder-card-editor');}
  static getStubConfig(){return {type:'custom:rauchmelder-card',title:'Rauchmelder-Zentrale',devices:[]};}
  getCardSize(){return 10;}
  setConfig(raw:Config){this.c=normalize(raw);if(!this.c.devices.some(d=>d.id===this.selected))this.selected=this.c.devices[0]?.id||'';this.fingerprint='';this.draw();}
  set hass(h:Hass){this._h=h;this.refresh();}
  connectedCallback(){this.draw();this.timer=setInterval(()=>this.refresh(),30000);this.resize=new ResizeObserver(([entry])=>{const m=entry.contentRect.width<=850;if(m!==this.mobile){this.mobile=m;this.draw();}});this.resize.observe(this);}
  disconnectedCallback(){if(this.timer)clearInterval(this.timer);this.timer=undefined;this.resize?.disconnect();}
  private refresh() {
    if (!this.isConnected) return;
    const ids = this.c.devices.flatMap(device =>
      [...Object.values(device.entities), device.availability].filter((id): id is string => !!id)
    ).concat(this.c.alarm_panel || []);
    const entities = ids.map(id => {
      const state = this._h?.states[id];
      return [id, state?.state, state?.attributes.unit_of_measurement,
        state?.attributes.options, this._h?.entities?.[id]?.device_id];
    });
    const canStop = this.c.controls && this.c.devices.map(device =>
      Boolean(command(this._h, device, this.c, 'stop'))
    );
    const fingerprint = JSON.stringify([entities, summary(this._h, this.c).states, canStop]);
    if (fingerprint !== this.fingerprint) {
      this.fingerprint = fingerprint;
      this.draw();
    }
  }
  private choose(d:Device){this.selected=d.id;this.draw();this.root.querySelector<HTMLElement>('.tile[aria-pressed=true]')?.focus({preventScroll:true});}
  private datum(d:Device,f:Field){const row=button('',()=>more(this,d.entities[f]),'datum',!d.entities[f]);row.append(el('span','muted',fields[f]),el('span','',display(get(this._h,d,f),f)));return row;}
  private metric(d:Device,f:Field,glyph:string){const b=button('',()=>more(this,d.entities[f]),'metric',!d.entities[f]);b.append(el('span','glyph',glyph),el('small','',fields[f]),el('strong','',display(get(this._h,d,f),f)));return b;}
  private async act(targets: Device[], action: Action) {
    if (this.busy || !targets.length) return;
    const config = this.c;
    const label = {
      burglar: 'Einbruchalarm auslösen (laut)',
      self_test: 'Selbsttest starten (laut möglich)',
      stop: 'Einbruchalarm stoppen'
    }[action];
    if (!targets.every(device => command(this._h, device, config, action))) return;
    if (!window.confirm(`${label} für ${targets.length} Gerät(e)?`)) return;

    this.busy = true;
    this.message = 'Befehl wird übermittelt …';
    this.draw();
    let sent = 0;
    try {
      for (const device of targets) {
        if (!this.isConnected || this.c !== config) throw new Error('card changed');
        const hass = this._h;
        const cmd = command(hass, device, config, action);
        if (!cmd || !hass) throw new Error('state changed');
        await hass.callService(cmd.domain, cmd.service, cmd.data);
        sent++;
      }
      this.message = `${sent} Befehl(e) übermittelt. Gerätestatus zur Bestätigung prüfen.`;
    } catch {
      this.message = `Aktion abgebrochen oder fehlgeschlagen. ${sent} Befehl(e) übermittelt. Gerätestatus prüfen.`;
    } finally {
      this.busy = false;
      this.draw();
    }
  }
  private action(d:Device[],a:Action,label:string){return button(label,()=>void this.act(d,a),'action',this.busy||!d.length||!d.every(x=>!!command(this._h,x,this.c,a)));}
  private draw(){const active=this.root.activeElement as HTMLElement|null;const focusKey=active?.dataset.focus;this.root.replaceChildren();const style=el('style');style.textContent=css;const card=el('div','card'+(this.c.animations?' animated':''));this.root.append(style,card);
    const head=el('div','head');const titles=el('div');titles.append(el('h1','',this.c.title),el('p','muted','Rauchwarnung, Luftqualität & Raumklima'));head.append(detector(),titles);card.append(head);
    const sum=summary(this._h,this.c);const bar=colored(el('div','summary'),sum.worst);bar.setAttribute('role','status');const a=el('div');a.append(el('strong','main',!this.c.devices.length?'Keine Melder eingerichtet':sum.worst==='ok'?'Kein Rauch gemeldet':stateText(sum.worst)),el('small','','Status laut Home Assistant · kein Schutzversprechen'));bar.append(a);for(const [v,l] of [[`${sum.normal} / ${this.c.devices.length}`,'Normalbetrieb'],[String(sum.alarms),'Alarme / Voralarme'],[`${sum.offline} / ${sum.batteries}`,'Unbekannt / Batteriewarnungen']]){const x=el('div');x.append(el('strong','',v),el('small','',l));bar.append(x);}card.append(bar);
    const upper=el('div','upper');const {area,stage}=house(this.c);this.c.devices.forEach((d,i)=>{const b=colored(button('',()=>this.choose(d),'marker'),sum.states[i]);b.setAttribute('aria-label',`${d.name}: ${stateText(sum.states[i])}`);b.setAttribute('aria-pressed',String(this.selected===d.id));b.style.left=(this.mobile?d.mobile_x??d.x:d.x)+'%';b.style.top=(this.mobile?d.mobile_y??d.y:d.y)+'%';b.dataset.focus='marker-'+d.id;b.append(detector(),el('span','',d.name));stage.append(b);});upper.append(area);
    const d=this.c.devices.find(x=>x.id===this.selected);const detail=el('section','panel detail');if(d){const st=status(this._h,d,this.c);colored(detail,st);const top=el('div','detail-top');const left=el('div','rows');left.append(el('h2','',d.name),el('p','muted','Rauchwarnmelder'),el('div','state',stateText(st)),this.datum(d,'siren_state'),...(['battery','linkquality','last_seen'] as Field[]).map(f=>this.datum(d,f)));const prod=el('div','product');prod.append(detector());top.append(left,prod);detail.append(top);const metrics=el('div','metrics');for(const [f,g] of [['temperature','♨'],['humidity','◈'],['aqi','≋'],['eco2','CO₂'],['illuminance','☼']] as [Field,string][])metrics.append(this.metric(d,f,g));detail.append(metrics);
      const extra=el('details');extra.open=this.expanded;extra.addEventListener('toggle',()=>{this.expanded=extra.open;});const label=el('summary','','Weitere Entitäten & Einstellungen');extra.append(label);const grid=el('div','details-extra');for(const f of ['smoke','alarm','sensitivity','heartbeat','pre_alarm','self_test'] as Field[])grid.append(this.datum(d,f));extra.append(grid);detail.append(extra);const actions=el('div','actions');actions.append(this.action([d],'self_test','Selbsttest'),this.action([d],'burglar','Einbruchalarm'),this.action([d],'stop','Einbruchalarm stoppen'));detail.append(actions);
    }else detail.append(el('h2','','Rauchmelder hinzufügen'),el('p','muted','Im Karteneditor Geräte und Entitäten zuordnen. Es werden keine Demowerte angezeigt.'));upper.append(detail);card.append(upper);
    const all=el('section','panel all');const sh=el('div','section-head');sh.append(el('h2','','Alle Rauchmelder'),el('small','',`${this.c.devices.length} Melder`));all.append(sh);const tiles=el('div','tiles');this.c.devices.forEach((device,i)=>{const tile=colored(button('',()=>this.choose(device),'tile'),sum.states[i]);tile.dataset.focus='tile-'+device.id;tile.setAttribute('aria-pressed',String(device.id===this.selected));const th=el('div','tile-head');th.append(detector(),el('h3','',device.name));tile.append(th,el('div','state',stateText(sum.states[i])));for(const f of ['battery','linkquality','last_seen'] as Field[]){const r=el('div','row');r.append(el('span','',fields[f]),el('span','',display(get(this._h,device,f),f)));tile.append(r);}const foot=el('div','tile-footer');for(const f of ['temperature','humidity','aqi'] as Field[])foot.append(el('span','',display(get(this._h,device,f),f)));tile.append(foot);tiles.append(tile);});tiles.append(el('div','add','＋ Weitere Rauchmelder im Karteneditor hinzufügen'));all.append(tiles);card.append(all);
    const alarm=el('section','panel alarm');const text=el('div');text.append(el('h2','','Alarm & Sirene'),el('p','muted',this.c.alarm_panel?`Alarmanlage: ${this._h?.states[this.c.alarm_panel]?.state||'—'}`:this.c.controls?'Manuelle Befehle aktiviert':'Manuelle Steuerung deaktiviert'));const actions=el('div','actions');actions.append(this.action(this.c.devices,'self_test','Alle Selbsttests'),this.action(this.c.devices,'burglar','Alle Einbruchalarme'),this.action(this.c.devices,'stop','Einbruchalarme stoppen'));alarm.append(text,actions,el('p','muted note','Nur Zusatzfunktionen. Die lokale Rauchwarnung ist unabhängig von der Karte.'),el('div','message note',this.message));card.append(alarm);
    if(focusKey){for(const e of this.root.querySelectorAll<HTMLElement>('[data-focus]'))if(e.dataset.focus===focusKey)e.focus({preventScroll:true});}
  }
 }
}
if(!customElements.get('rauchmelder-card-editor'))customElements.define('rauchmelder-card-editor',Rauchmelder.Editor);
if(!customElements.get('rauchmelder-card'))customElements.define('rauchmelder-card',Rauchmelder.Card);
const registry=window as unknown as {customCards?:{type:string;name:string;description:string}[]};registry.customCards??=[];if(!registry.customCards.some(x=>x.type==='rauchmelder-card'))registry.customCards.push({type:'rauchmelder-card',name:'Rauchmelder Card',description:'Lokale Rauchmelder-Übersicht mit Hausgrafik und Gerätestatus'});
