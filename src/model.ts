/** MIT licensed. No network access outside Home Assistant. */
namespace Rauchmelder {
  export const fields = {
    smoke:'Rauch erkannt', alarm:'Alarmsteuerung', sensitivity:'Empfindlichkeit', aqi:'Luftqualitätsindex',
    battery:'Batterie', eco2:'eCO₂', humidity:'Luftfeuchtigkeit', illuminance:'Helligkeit',
    last_seen:'Zuletzt gesehen', linkquality:'Verbindungsqualität', siren_state:'Sirenenstatus',
    temperature:'Temperatur', heartbeat:'LED-Heartbeat', pre_alarm:'Voralarmfunktion', self_test:'Selbsttest'
  } as const;
  export type Field = keyof typeof fields;
  export type State = {state:string; attributes:Record<string,unknown>; last_updated?:string};
  export type Hass = {states:Record<string,State>; entities?:Record<string,{device_id?:string;entity_id?:string}>;
    devices?:Record<string,{name?:string;name_by_user?:string}>; callService(domain:string,service:string,data:Record<string,unknown>):Promise<unknown>};
  export type Device = {id:string; name:string; x:number; y:number; mobile_x?:number; mobile_y?:number; entities:Partial<Record<Field,string>>; availability?:string};
  export type Config = {type:string; title:string; house_image:string; devices:Device[]; controls:boolean; animations:boolean; battery_warning:number; max_age_minutes:number; alarm_panel?:string};
  export type Status = 'fire'|'pre'|'burglar'|'test'|'offline'|'unknown'|'battery'|'ok';
  export const info:Record<Status,{label:string;color:string;rank:number}> = {
    fire:{label:'Rauchalarm',color:'#ff505b',rank:8}, pre:{label:'Voralarm',color:'#ffad42',rank:7},
    burglar:{label:'Einbruchalarm',color:'#bf86ff',rank:6}, test:{label:'Selbsttest',color:'#55c6ff',rank:3},
    offline:{label:'Nicht erreichbar',color:'#a2a9b0',rank:5}, unknown:{label:'Status unbekannt',color:'#a2a9b0',rank:4},
    battery:{label:'Batteriewarnung',color:'#f3d45d',rank:2}, ok:{label:'Kein Rauch',color:'#5bf58b',rank:1}
  };
  export const domain=(f:Field)=> f==='smoke'?'binary_sensor':f==='alarm'||f==='sensitivity'?'select':['heartbeat','pre_alarm','self_test'].includes(f)?'switch':'sensor';
  export function entityId(s:unknown, d?:string):s is string {return typeof s==='string'&&/^[a-z_]+\.[a-z0-9_]+$/.test(s)&&(!d||s.startsWith(d+'.'));}
  export function localImage(s:unknown):string {return typeof s==='string'&&/^\/(?:local|api\/image\/serve)\/[A-Za-z0-9_./-]+$/.test(s)&&!s.includes('..')&&!s.includes('//')?s:'';}
  function bounded(n:unknown,min:number,max:number,def:number){return typeof n==='number'&&Number.isFinite(n)?Math.min(max,Math.max(min,n)):def;}
  export function normalize(raw:Partial<Config>):Config {
    const devices:Device[]=[]; const used=new Set<string>();
    for(const item of Array.isArray(raw.devices)?raw.devices:[]){
      if(!item||typeof item!=='object')continue;
      const id=typeof item.id==='string'&&item.id?item.id:`device-${devices.length+1}`;
      if(used.has(id))throw new Error('Geräte-ID doppelt vergeben.'); used.add(id);
      const entities:Device['entities']={};
      for(const f of Object.keys(fields) as Field[]){const v=item.entities?.[f];if(entityId(v,domain(f)))entities[f]=v;}
      devices.push({id,name:typeof item.name==='string'&&item.name.trim()?item.name:'Rauchmelder',x:bounded(item.x,0,100,50),y:bounded(item.y,0,100,50),
        mobile_x:bounded(item.mobile_x,0,100,bounded(item.x,0,100,50)),mobile_y:bounded(item.mobile_y,0,100,bounded(item.y,0,100,50)),entities,
        ...(entityId(item.availability,'binary_sensor')?{availability:item.availability}:{})});
    }
    return {type:'custom:rauchmelder-card',title:typeof raw.title==='string'?raw.title:'Rauchmelder-Zentrale',house_image:localImage(raw.house_image),devices,controls:raw.controls===true,animations:raw.animations!==false,
      battery_warning:bounded(raw.battery_warning,0,100,20),max_age_minutes:bounded(raw.max_age_minutes,0,10080,1500),...(entityId(raw.alarm_panel,'alarm_control_panel')?{alarm_panel:raw.alarm_panel}:{})};
  }
  export const get=(h:Hass|undefined,d:Device,f:Field)=>h?.states[d.entities[f]||''];
  export const known=(s:State|undefined):s is State=>!!s&&!['unknown','unavailable',''].includes(s.state);
  function batteryLevel(state: State | undefined): number | undefined {
    if (!known(state) || !state.state.trim()) return;
    const level = Number(state.state);
    if (Number.isFinite(level) && level >= 0 && level <= 100) return level;
  }
  export function status(h:Hass|undefined,d:Device,c:Config,now=Date.now()):Status {
    const smoke=get(h,d,'smoke'), siren=get(h,d,'siren_state');const mode=siren?.state;
    // Report an existing alarm even if the connection subsequently becomes unavailable.
    if(smoke?.state==='on'||mode==='fire')return 'fire';
    if(mode==='pre_alarm')return 'pre'; if(mode==='burglar')return 'burglar';
    const available=d.availability?h?.states[d.availability]:undefined;
    if(smoke?.state==='unavailable'||siren?.state==='unavailable'||available?.state==='off'||available?.state==='unavailable')return 'offline';
    if(d.availability&&available?.state!=='on')return 'unknown';
    const seen=get(h,d,'last_seen');
    if(d.entities.last_seen&&c.max_age_minutes>0){
      const time=known(seen)?Date.parse(seen.state):NaN;
      if(!Number.isFinite(time)||time>now+300000)return 'unknown';
      if(now-time>c.max_age_minutes*60000)return 'offline';
    }
    if(smoke?.state!=='off'||!known(siren)||!['clear','self_test'].includes(mode||''))return 'unknown';
    if(mode==='self_test')return 'test';
    const battery = batteryLevel(get(h,d,'battery'));
    if (battery !== undefined && battery <= c.battery_warning) return 'battery';
    if (d.entities.battery && battery === undefined) return 'unknown';
    return 'ok';
  }
  export function summary(h:Hass|undefined,c:Config,now=Date.now()){
    const states=c.devices.map(d=>status(h,d,c,now));
    return {states,worst:states.reduce<Status>((a,b)=>info[b].rank>info[a].rank?b:a,states.length?'ok':'unknown'),
      normal:states.filter(s=>s==='ok').length,alarms:states.filter(s=>['fire','pre','burglar'].includes(s)).length,
      offline:states.filter(s=>s==='offline'||s==='unknown').length,
      batteries:c.devices.filter(d=>{
        const battery = batteryLevel(get(h,d,'battery'));
        return battery !== undefined && battery <= c.battery_warning;
      }).length};
  }
  export function display(s:State|undefined,f:Field):string{
    if(!known(s))return '—';
    if(f==='last_seen'){const t=Date.parse(s.state);return Number.isFinite(t)?new Date(t).toLocaleString('de-DE',{dateStyle:'short',timeStyle:'short'}):'—';}
    if(s.state==='on')return 'Ein'; if(s.state==='off')return 'Aus';
    const labels:Record<string,string>={clear:'Ruhe',pre_alarm:'Voralarm',fire:'Feueralarm',burglar:'Einbruchalarm',self_test:'Selbsttest',stop:'Stopp',low:'Niedrig',medium:'Mittel',high:'Hoch'};
    if(Object.hasOwn(labels,s.state))return labels[s.state];
    const n=Number(s.state);return (Number.isFinite(n)?n.toLocaleString('de-DE',{maximumFractionDigits:2}):s.state)+(typeof s.attributes.unit_of_measurement==='string'?' '+s.attributes.unit_of_measurement:'');
  }
  export function suggest(h:Hass|undefined,smoke:string):Device['entities']{
    if(!h||!entityId(smoke,'binary_sensor'))return {};
    const found:Device['entities']={smoke};const base=smoke.replace(/^binary_sensor\./,'').replace(/_smoke$/,'');const dev=h.entities?.[smoke]?.device_id;
    for(const f of Object.keys(fields) as Field[]){if(f==='smoke')continue;
      const matches=Object.keys(h.states).filter(id=>entityId(id,domain(f))&&id.endsWith('_'+f)&&(dev?h.entities?.[id]?.device_id===dev:id===domain(f)+'.'+base+'_'+f));
      if(matches.length===1)found[f]=matches[0];
    }return found;
  }
  // No fire activation, no generic silence, no write to sensitivity/pre-alarm in the overview.
  export type Action='burglar'|'self_test'|'stop';
  export function command(h:Hass|undefined,d:Device,c:Config,a:Action):{domain:string;service:string;data:Record<string,unknown>}|undefined {
    if(!c.controls||!h||!['burglar','self_test','stop'].includes(a))return; const s=status(h,d,c); const id=d.entities.alarm;
    const target=a==='self_test'?d.entities.self_test:id;
    if(!target||c.devices.filter(x=>(a==='self_test'?x.entities.self_test:x.entities.alarm)===target).length!==1)return;
    const registry = h.entities;
    const smokeDevice = registry?.[d.entities.smoke || '']?.device_id;
    if (!smokeDevice || registry?.[target]?.device_id !== smokeDevice ||
        registry?.[d.entities.siren_state || '']?.device_id !== smokeDevice) return;
    if (d.entities.last_seen && registry?.[d.entities.last_seen]?.device_id !== smokeDevice) return;
    if(get(h,d,'smoke')?.state!=='off')return;
    if(a==='self_test'&&['ok','battery'].includes(s)&&entityId(d.entities.self_test,'switch')&&known(get(h,d,'self_test'))&&get(h,d,'self_test')?.state==='off')return {domain:'switch',service:'turn_on',data:{entity_id:d.entities.self_test}};
    if(a==='self_test')return;
    if((a==='burglar'&&!['ok','battery'].includes(s))||(a==='stop'&&s!=='burglar'))return;
    if(a==='stop'){
      const seen = get(h, d, 'last_seen');
      const siren = get(h, d, 'siren_state');
      const reports = [known(seen) ? seen.state : '', siren?.last_updated ?? ''];
      const now = Date.now();
      const maxAge = Math.min(c.max_age_minutes * 60000, 120000);
      if (maxAge === 0 || !reports.every(report => {
        const age = now - Date.parse(report);
        return age >= 0 && age <= maxAge;
      })) return;
      if(d.availability&&h.states[d.availability]?.state!=='on')return;
    }
    const state=get(h,d,'alarm');if(!entityId(id,'select')||!known(state)||!Array.isArray(state.attributes.options)||!state.attributes.options.includes(a))return;
    return {domain:'select',service:'select_option',data:{entity_id:id,option:a}};
  }
}
