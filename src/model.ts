/** MIT licensed. All entity and registry lookups are local to Home Assistant. */
namespace Rauchmelder {
  export const fields = {
    smoke: 'Rauch erkannt', alarm: 'Alarmsteuerung', sensitivity: 'Empfindlichkeit', aqi: 'Luftqualitätsindex',
    battery: 'Batterie', eco2: 'eCO₂', humidity: 'Luftfeuchtigkeit', illuminance: 'Helligkeit',
    last_seen: 'Letzte Kommunikation', linkquality: 'Verbindungsqualität', siren_state: 'Sirenenstatus',
    temperature: 'Temperatur', heartbeat: 'LED-Heartbeat', pre_alarm: 'Voralarmfunktion', self_test: 'Selbsttest'
  } as const;
  export type Field = keyof typeof fields;
  const profileFields = Object.keys(fields) as Field[];
  export type State = {state: string; attributes: Record<string, unknown>; last_updated?: string; last_reported?: string; last_changed?: string};
  export type RegistryEntry = {
    device_id?: string | null; entity_id?: string; name?: string | null; original_name?: string | null;
    unique_id?: string; device_class?: string | null; original_device_class?: string | null;
    translation_key?: string | null; platform?: string; disabled_by?: string | null;
  };
  export type Hass = {
    states: Record<string, State>; entities?: Record<string, RegistryEntry>;
    devices?: Record<string, {
      id?:string; name?:string | null; name_by_user?:string | null;
      model?:string | null; model_id?:string | null; manufacturer?:string | null;
    }>;
    connected?: boolean; connection?: {connected?: boolean; subscribeMessage?<T>(receive: (message:T)=>void, request:Record<string,unknown>):Promise<()=>void>}; user?: {id?:string; is_admin?:boolean};
    callWS?<T>(request: Record<string, unknown>): Promise<T>;
    callService(domain:string, service:string, data:Record<string, unknown>): Promise<unknown>;
  };
  type FullRegistry = Record<string, RegistryEntry>;
  const pendingRegistries = new WeakMap<NonNullable<Hass['connection']>,Map<string,Promise<FullRegistry|undefined>>>();
  const registryUser = (h: Hass) => h.user?.id ? JSON.stringify([h.user.id,h.user.is_admin]) : undefined;

  function loadEntityRegistry(h: Hass, user: string | undefined) {
    const fetch = async () => {
      const entries = await h.callWS!<RegistryEntry[]>({type:'config/entity_registry/list'});
      if (Array.isArray(entries)) {
        return Object.fromEntries(entries.filter(entry => entityId(entry.entity_id)).map(entry => [entry.entity_id,entry]));
      }
    };
    if (!h.connection || !user) return fetch();
    const connection = h.connection;
    let pending = pendingRegistries.get(connection);
    if (!pending) pendingRegistries.set(connection,pending = new Map());
    const existing = pending.get(user);
    if (existing) return existing;
    const request = fetch().finally(() => {
      if (pending.get(user) === request) pending.delete(user);
    });
    pending.set(user,request);
    return request;
  }

  export class EntityRegistryView {
    private connection?: Hass['connection'];
    private provider?: Hass['callWS'];
    private full?: Record<string, RegistryEntry>;
    private display?: Hass['entities'];
    private combined?: Hass['entities'];
    private request?: object;
    private user?: string;
    private admin?: boolean;
    private sawDisplay = false;

    reset() {
      this.full = undefined;
      this.display = undefined;
      this.combined = undefined;
      this.request = undefined;
      this.sawDisplay = false;
    }

    update(h: Hass, changed: () => void) {
      const user = registryUser(h);
      const offline = h.connected === false || h.connection?.connected === false;
      if (offline && h.connection && user) pendingRegistries.get(h.connection)?.delete(user);
      if (h.connection !== this.connection || user !== this.user || h.user?.is_admin !== this.admin ||
          (!h.connection && h.callWS !== this.provider) ||
          offline) this.reset();
      this.user = user;
      this.admin = h.user?.is_admin;
      this.connection = h.connection;
      this.provider = h.callWS;
      if (!h.callWS || this.request || offline) return;
      const request = this.request = {};
      void loadEntityRegistry(h,user).then(full => {
        if (this.request !== request || !full) return;
        this.full = full;
        this.combined = undefined;
        changed();
      }).catch(() => {
        // The compact registry supplied by HA is still available to users without registry access.
      });
    }

    source(h?: Hass): Hass | undefined {
      if (!h || !this.full) return h;
      if (!this.sawDisplay && h.entities) {
        // Check for the first live entry without allocating an array of the registry keys.
        for (const id in h.entities) {
          if (Object.hasOwn(h.entities,id)) { this.sawDisplay = true; break; }
        }
      }
      if (!this.sawDisplay) return {...h, entities:this.full};
      if (!this.combined || h.entities !== this.display) {
        this.display = h.entities;
        // HA's live display registry is authoritative for membership and removals.
        this.combined = Object.fromEntries(Object.entries(h.entities || {}).map(([id, entry]) => [
          id, {...this.full?.[id], ...entry, device_id:entry.device_id,
            translation_key:entry.translation_key ?? this.full?.[id]?.translation_key}
        ]));
      }
      return {...h, entities:this.combined};
    }
  }
  export type Position = { x:number; y:number; mobile_x?:number; mobile_y?:number };
  export type Room = Position & { id:string; name:string; device_id?:string };
  export function standardRooms(): Room[] {
    const layout = [
      ['Schlafzimmer','schlafzimmer',26,36], ['Heizungsraum','heizungsraum',52,36], ['Abstellraum','abstellraum',75,36],
      ['Wohnzimmer','wohnzimmer',26,63], ['Flur EG','flur-eg',51,63], ['Küche','kueche',75,63],
      ['Werkstatt','werkstatt',26,88], ['Flur Keller','flur-keller',51,88], ['Waschküche','waschkueche',75,88]
    ] as const;
    return layout.map(([name,id,x,y]) => ({id:'haus-'+id,name,x,y,mobile_x:x,mobile_y:y}));
  }
  export type Device = Position & {
    id:string; name:string; entities: Partial<Record<Field,string>>; availability?:string;
    registry_id?:string; group_enabled?:boolean; alarm_query_topic?:string;
    installation_date?:string; lifetime_years?:number;
  };
  export type Config = {
    type:string; title:string; house_image:string; devices:Device[]; rooms:Room[];
    controls:boolean; show_relay:boolean; show_notifications:boolean; animations:boolean; air_quality_rating:boolean; battery_warning:number; max_age_minutes:number;
    alarm_panel?:string; panel_controls:boolean; show_alarm_panel:boolean;
    desktop_width:number; desktop_font:number; desktop_tile_width:number;
    mobile_font:number; mobile_columns:1|2; mobile_compact:boolean;
  };
  export type Status = 'smoke'|'fire'|'pre'|'burglar'|'test'|'offline'|'unknown'|'battery'|'silenced'|'ok';
  export const info:Record<Status,{label:string;color:string;rank:number}> = {
    smoke:{label:'Rauch erkannt',color:'#ff505b',rank:9}, fire:{label:'Feueralarmsirene gemeldet',color:'#ff505b',rank:8}, pre:{label:'Voralarm',color:'#ffad42',rank:7},
    burglar:{label:'Einbruchalarm',color:'#bf86ff',rank:6}, test:{label:'Selbsttest',color:'#55c6ff',rank:3},
    offline:{label:'Nicht erreichbar',color:'#a2a9b0',rank:5}, unknown:{label:'Status unbekannt',color:'#a2a9b0',rank:4},
    battery:{label:'Batteriewarnung',color:'#f3d45d',rank:2}, silenced:{label:'Sirene stumm gemeldet',color:'#a2a9b0',rank:1.5}, ok:{label:'Kein Rauch gemeldet',color:'#5bf58b',rank:1}
  };
  export function previewLabel(state: Status) {
    if (state === 'ok') return 'Normalbetrieb';
    if (state === 'fire') return 'Feueralarmsirene (ohne Rauchmeldung)';
    return info[state].label;
  }

  export function sirenStatus(state: State | undefined): Status {
    switch (state?.state) {
      case 'fire': return 'fire';
      case 'pre_alarm': return 'pre';
      case 'burglar': return 'burglar';
      case 'self_test': return 'test';
      case 'silenced': return 'silenced';
      case 'clear': return 'ok';
      case 'unavailable': return 'offline';
      default: return 'unknown';
    }
  }

  export function sirenReport(state: State | undefined, assigned: boolean) {
    const status = sirenStatus(state);
    const labels = {
      clear:'Ruhe', pre_alarm:'Voralarm', fire:'Feueralarmsirene', burglar:'Einbruchalarm',
      self_test:'Selbsttest', silenced:'Stumm gemeldet', unknown:'Unbekannt', unavailable:'Nicht verfügbar'
    } as const;
    const value = state?.state ?? 'unknown';
    const label = Object.hasOwn(labels,value) ? labels[value as keyof typeof labels] : 'Unbekannter Sirenenstatus';
    return assigned ? {status,label} : {status:'unknown' as const,label:'Nicht zugeordnet'};
  }

  export function simulatedReports(status: Status) {
    const sirens: Record<Status,string> = {
      ok:'clear', battery:'clear', smoke:'clear', fire:'fire', pre:'pre_alarm', burglar:'burglar',
      test:'self_test', silenced:'silenced', offline:'unavailable', unknown:'unknown'
    };
    return {
      smoke:{state:status === 'smoke' ? 'on' : status === 'offline' ? 'unavailable' : status === 'unknown' ? 'unknown' : 'off', attributes:{}},
      siren:{state:sirens[status], attributes:{}}
    };
  }

  export const domain = (field:Field) => field === 'smoke' ? 'binary_sensor'
    : ['alarm','sensitivity'].includes(field) ? 'select'
    : ['heartbeat','pre_alarm','self_test'].includes(field) ? 'switch' : 'sensor';
  export function entityId(value: unknown, expectedDomain?: string): value is string {
    return typeof value === 'string' && /^[a-z_]+\.[a-z0-9_]+$/.test(value) &&
      (!expectedDomain || value.startsWith(expectedDomain + '.'));
  }
  export function localImage(value:unknown):string {
    return typeof value==='string' && /^\/(?:local|api\/image\/serve)\/[A-Za-z0-9_./-]+$/.test(value) &&
      !value.includes('..') && !value.includes('//') ? value : '';
  }
  function bounded(n:unknown,min:number,max:number,fallback:number) {
    return typeof n==='number' && Number.isFinite(n) ? Math.min(max,Math.max(min,n)) : fallback;
  }
  function position(item:Partial<Position>):Position {
    const x = bounded(item.x,0,100,50), y = bounded(item.y,0,100,50);
    return {x,y,mobile_x:bounded(item.mobile_x,0,100,x),mobile_y:bounded(item.mobile_y,0,100,y)};
  }
  function stableId(value: unknown, prefix: string, used: Set<string>, reserved: Set<string>, index:number) {
    let id = value;
    if (typeof id !== 'string' || !id) {
      while (used.has(prefix+index) || reserved.has(prefix+index)) index++;
      id = prefix+index;
    }
    const result = String(id);
    if (used.has(result)) throw new Error('ID doppelt vergeben.');
    used.add(result);
    return result;
  }
  export const defaultLifetimeYears = 10;
  type CalendarDate = {year:number; month:number; day:number};
  export const lifetimeLabels = {good:'In Ordnung', soon:'Austausch nähert sich', expired:'Abgelaufen', unknown:'Installationsdatum unbekannt'} as const;
  export type LifetimeGrade = keyof typeof lifetimeLabels;

  function daysInMonth(year: number, month: number) {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    return [31,leap ? 29 : 28,31,30,31,30,31,31,30,31,30,31][month-1];
  }
  function readCalendarDate(value: unknown): CalendarDate | undefined {
    if (typeof value !== 'string' || value.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
    const [year,month,day] = value.split('-').map(Number);
    if (year > 0 && day > 0 && day <= daysInMonth(year,month)) return {year,month,day};
  }
  export const validInstallationDate = (value: unknown): value is string => Boolean(readCalendarDate(value));
  export const validLifetimeYears = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
  const padCalendar = (value: number, width = 2) => String(value).padStart(width,'0');
  function localCalendar(now: number): CalendarDate {
    const date = new Date(now);
    return {year:date.getFullYear(),month:date.getMonth()+1,day:date.getDate()};
  }
  export function todayInstallationDate(now = Date.now()) {
    const {year,month,day} = localCalendar(now);
    return [padCalendar(year,4),padCalendar(month),padCalendar(day)].join('-');
  }
  function addCalendarYears(date: CalendarDate, years: number): CalendarDate {
    const year = date.year + years;
    return {year,month:date.month,day:Math.min(date.day,daysInMonth(year,date.month))};
  }
  function compareCalendar(a: CalendarDate, b: CalendarDate) {
    return a.year-b.year || a.month-b.month || a.day-b.day;
  }
  export function lifetimeDisplay(device: Pick<Device,'installation_date'|'lifetime_years'>, now = Date.now()): {grade:LifetimeGrade; text:string} {
    const installation = readCalendarDate(device.installation_date);
    const years = validLifetimeYears(device.lifetime_years) ? device.lifetime_years : defaultLifetimeYears;
    if (!installation || !Number.isSafeInteger(installation.year + years)) return {grade:'unknown',text:'Nicht hinterlegt'};
    const expiry = addCalendarYears(installation,years);
    const today = localCalendar(now);
    const grade = compareCalendar(today,expiry) >= 0 ? 'expired' :
      compareCalendar(today,addCalendarYears(expiry,-2)) >= 0 ? 'soon' : 'good';
    return {grade,text:[padCalendar(expiry.day),padCalendar(expiry.month),padCalendar(expiry.year,4)].join('.')};
  }
  export function previewLifetime(grade: LifetimeGrade, now = Date.now()) {
    const today = localCalendar(now);
    const installation = addCalendarYears(today,grade==='good' ? -5 : grade==='soon' ? -9 : -10);
    return lifetimeDisplay({
      installation_date:grade==='unknown' ? undefined :
        [padCalendar(installation.year,4),padCalendar(installation.month),padCalendar(installation.day)].join('-'),
      lifetime_years:defaultLifetimeYears
    },now);
  }

  export function normalize(raw:Partial<Config>):Config {
    const items = (Array.isArray(raw.devices) ? raw.devices : []).filter(item=>item && typeof item==='object');
    const used = new Set<string>(), reserved = new Set(items.map(item=>item.id));
    const devices = items.map((item,index):Device => {
      const entities:Device['entities'] = {};
      for (const key of profileFields) {
        const entity = item.entities?.[key];
        if (entityId(entity,domain(key))) entities[key] = entity;
      }
      return {
        id:stableId(item.id,'device-',used,reserved,index+1),
        name:typeof item.name==='string' && item.name.trim() ? item.name : 'Rauchmelder',
        ...position(item), entities, group_enabled:item.group_enabled!==false,
        lifetime_years:validLifetimeYears(item.lifetime_years) ? item.lifetime_years : defaultLifetimeYears,
        ...(validInstallationDate(item.installation_date) ? {installation_date:item.installation_date} : {}),
        ...(typeof item.registry_id==='string' && item.registry_id ? {registry_id:item.registry_id} : {}),
        ...(alarmQueryTopic(item.alarm_query_topic) ? {alarm_query_topic:item.alarm_query_topic} : {}),
        ...(entityId(item.availability,'binary_sensor') ? {availability:item.availability} : {})
      };
    });
    const labels = (Array.isArray(raw.rooms) ? raw.rooms : []).filter(item=>item && typeof item==='object');
    const roomIds = new Set<string>(), reservedRooms = new Set(labels.map(item=>item.id));
    const rooms = labels.map((item,index):Room=>({
      id:stableId(item.id,'room-',roomIds,reservedRooms,index+1),
      name:typeof item.name==='string' && item.name.trim() ? item.name : 'Raum', ...position(item),
      ...(item.device_id && used.has(item.device_id) ? {device_id:item.device_id} : {})
    }));
    return {
      type:'custom:rauchmelder-card', title:typeof raw.title==='string' ? raw.title : 'Rauchmelder-Zentrale',
      house_image:localImage(raw.house_image), devices, rooms, controls:raw.controls===true, show_relay:raw.show_relay!==false, show_notifications:raw.show_notifications!==false,
      animations:raw.animations!==false, air_quality_rating:raw.air_quality_rating!==false,
      battery_warning:bounded(raw.battery_warning,0,100,20),
      max_age_minutes:bounded(raw.max_age_minutes,0,10080,1500), panel_controls:raw.panel_controls===true, show_alarm_panel:raw.show_alarm_panel!==false,
      desktop_width:bounded(raw.desktop_width,900,3200,1400), desktop_font:bounded(raw.desktop_font,80,150,100),
      desktop_tile_width:bounded(raw.desktop_tile_width,160,320,205), mobile_font:bounded(raw.mobile_font,80,150,100),
      mobile_columns:raw.mobile_columns===2 ? 2 : 1, mobile_compact:raw.mobile_compact===true,
      ...(entityId(raw.alarm_panel,'alarm_control_panel') ? {alarm_panel:raw.alarm_panel} : {})
    };
  }
  export function alarmQueryTopic(topic: unknown): topic is string {
    if (typeof topic !== 'string' || topic.length > 512 || /[+#$\x00-\x1f\x7f]/.test(topic)) return false;
    const parts = topic.split('/');
    return parts.length >= 3 && parts.at(-1) === 'get' &&
      parts.slice(0,-1).every(part=>part.length > 0 && part === part.trim() &&
        !/^(?:bridge|broadcast|all|group|groups|set|get|\.{1,2})$/i.test(part));
  }

  type MqttDebug = {entities?: {entity_id:string; discovery_data?:{payload?:unknown}; subscriptions?:{topic:string}[]}[]};

  export function alarmQueryOwner(device: Device, registry?: Hass) {
    const {smoke,siren_state,alarm} = device.entities;
    const owner = registry?.entities?.[smoke || '']?.device_id;
    if (!registry || !owner || (device.registry_id && device.registry_id!==owner) || !smoke || !siren_state || !alarm ||
        !matchesField(registry,smoke,'smoke') || !matchesField(registry,siren_state,'siren_state') ||
        !matchesField(registry,alarm,'alarm') ||
        [smoke,siren_state,alarm].some(id=>{
          const entry = registry.entities?.[id];
          return entry?.device_id!==owner || entry.platform!=='mqtt' || entry.disabled_by;
        })) return undefined;
    return owner;
  }

  export async function resolveAlarmQuery(hass: Hass | undefined, device: Device, registry = hass): Promise<{topic?:string; reason?:string}> {
    const owner = alarmQueryOwner(device,registry);
    const {siren_state,alarm} = device.entities;
    if (!owner || !siren_state || !alarm) return {reason:'MQTT-Gerätezuordnung nicht verifiziert'};
    if (!hass?.user?.is_admin) return {reason:'MQTT-Abfrage erfordert HA-Administratorrechte'};
    const manual = device.alarm_query_topic;
    let discovery: MqttDebug | undefined;
    try {
      discovery = await hass.callWS?.<MqttDebug>({type:'mqtt/device/debug_info',device_id:owner});
    } catch { /* Older or unavailable discovery falls back to the explicit local mapping. */ }
    const rows = new Map((discovery?.entities ?? []).map(row=>[row.entity_id,row]));
    const parse = (id: string) => {
      const raw = rows.get(id)?.discovery_data?.payload;
      try {
        const value = typeof raw==='string' ? JSON.parse(raw) : raw;
        return value && typeof value==='object' ? value as Record<string,unknown> : {};
      } catch { return {}; }
    };
    const expand = (value:unknown,payload:Record<string,unknown>) => typeof value==='string' ?
      value.replace(/^~(?=\/|$)/,()=>typeof payload['~']==='string' ? payload['~'] : '~') : '';
    const command = parse(alarm);
    const commandTopic = expand(command.command_topic ?? command.cmd_t,command);
    const base = commandTopic.match(/^(.+)\/set(?:\/alarm)?$/)?.[1];
    const state = parse(siren_state);
    const stateTopic = expand(state.state_topic ?? state.stat_t,state);
    const subscriptions = rows.get(siren_state)?.subscriptions?.map(row=>row.topic) ?? [];
    const matchingState = (topic: string) => topic===base || topic===base+'/siren_state';
    if (base && (matchingState(stateTopic) || (!stateTopic && subscriptions.some(matchingState)))) {
      const topic = base+'/get';
      if (!alarmQueryTopic(topic)) return {reason:'Discovery-Topic ist ungültig'};
      if (manual && manual!==topic) return {topic,reason:'Manuelle Zuordnung widerspricht MQTT-Discovery'};
      return {topic};
    }
    if (alarmQueryTopic(manual)) {
      const manualBase = manual.slice(0,-4);
      if ((!base || base===manualBase) && (!stateTopic || stateTopic===manualBase || stateTopic===manualBase+'/siren_state')) {
        return {topic:manual};
      }
      return {reason:'Manuelle Zuordnung widerspricht MQTT-Discovery'};
    }
    return {reason:commandTopic || stateTopic ? 'MQTT-Discovery liefert keine eindeutige Zuordnung' :
      'Kein bestätigtes MQTT-Abfrage-Topic'};
  }

  export const get = (h:Hass|undefined,d:Device,f:Field)=>h?.states[d.entities[f] || ''];
  export const known = (s:State|undefined):s is State=>!!s && typeof s.state==='string' &&
    !!s.state.trim() && !['unknown','unavailable'].includes(s.state);
  function batteryLevel(state: State | undefined): number | undefined {
    if (!known(state)) return;
    const unit = state.attributes.unit_of_measurement;
    if (unit && unit !== '%') return;
    const level = numericReading(state);
    if (level !== undefined && level >= 0 && level <= 100) return level;
  }
  export function batteryDisplay(state: State | undefined) {
    const level = batteryLevel(state);
    const grade = level === undefined ? 'unknown' : level < 20 ? 'critical' : level < 30 ? 'low' : 'normal';
    return {level,grade,text:level === undefined ? '—' : integer.format(level) + ' %'};
  }

  export function lowBattery(h:Hass|undefined, d:Device, c:Config) {
    const battery = batteryLevel(get(h,d,'battery'));
    return battery !== undefined && battery <= c.battery_warning;
  }
  export type Reachability = 'online'|'offline'|'unknown';
  export function availabilityAssignment(h: Hass | undefined, d: Device): 'ok'|'missing'|'unverified' {
    if (!d.availability) return 'ok';
    const device = h?.entities?.[d.entities.smoke || '']?.device_id;
    const assigned = h?.entities?.[d.availability]?.device_id;
    if (assigned && (device || d.registry_id) && assigned !== (device || d.registry_id)) return 'missing';
    return device && assigned ? 'ok' : 'unverified';
  }
  export function reachability(h:Hass|undefined,d:Device,c:Config,now=Date.now()):Reachability {
    if (!h) return 'unknown';
    if (h.connected===false || h.connection?.connected===false) return 'offline';
    const smoke=get(h,d,'smoke'), siren=get(h,d,'siren_state');
    if (smoke?.state==='unavailable' || siren?.state==='unavailable') return 'offline';
    if (availabilityAssignment(h,d) !== 'ok') return 'unknown';
    const available = d.availability ? h.states[d.availability]?.state : undefined;
    if (available==='off' || available==='unavailable') return 'offline';
    if (d.availability && available!=='on') return 'unknown';
    if (c.max_age_minutes>0) {
      const seen = get(h,d,'last_seen');
      // HA state changes can be old on a sleeping sensor. Prefer its actual last-seen
      // timestamp or explicit availability; otherwise use HA's latest sensor report.
      let time: number | undefined;
      if (d.entities.last_seen) time = known(seen) ? Date.parse(seen.state) : NaN;
      else if (!d.availability) {
        const required = d.entities.siren_state ? [smoke, siren] : [smoke];
        const stamps = required.map(state=>Date.parse(state?.last_reported || state?.last_updated || ''));
        if (stamps.some(stamp=>!Number.isFinite(stamp) || stamp>now+300000)) return 'unknown';
        time = Math.min(...stamps);
      }
      if (time!==undefined && (!Number.isFinite(time) || time>now+300000)) return 'unknown';
      if (time!==undefined && now-time>c.max_age_minutes*60000) return 'offline';
    }
    if (available==='on') return 'online';
    if (smoke?.state!=='on' && smoke?.state!=='off') return 'unknown';
    if (d.entities.siren_state && !known(siren)) return 'unknown';
    return 'online';
  }
  export function status(h:Hass|undefined,d:Device,c:Config,now=Date.now(), knownReach?:Reachability, knownLow?:boolean):Status {
    const smoke=get(h,d,'smoke'), mode=get(h,d,'siren_state')?.state;
    if (smoke?.state==='on') return 'smoke';
    if (mode==='fire') return 'fire';
    if (mode==='pre_alarm') return 'pre';
    if (mode==='burglar') return 'burglar';
    const connection = knownReach ?? reachability(h,d,c,now);
    if (connection!=='online') return connection;
    if (smoke?.state!=='off' || !['clear','self_test','silenced'].includes(mode || '')) return 'unknown';
    if (mode==='self_test') return 'test';
    if (knownLow ?? lowBattery(h,d,c)) return 'battery';
    if (d.entities.battery && batteryLevel(get(h,d,'battery'))===undefined) return 'unknown';
    return mode==='silenced' ? 'silenced' : 'ok';
  }
  export const alarmStatus = (state: Status) => ['smoke','fire','pre','burglar'].includes(state);

  function identityKeys(h: Hass | undefined, item: DiscoverySource): string[] {
    const smoke = item.smoke;
    const deviceId = (smoke && h?.entities?.[smoke]?.device_id) || item.deviceId;
    return [...(deviceId ? ['device:' + deviceId] : []), ...(smoke ? ['smoke:' + smoke] : [])];
  }

  function deviceSource(device: Device): DiscoverySource {
    return { deviceId: device.registry_id, smoke: device.entities.smoke };
  }

  export function deviceGroups(h: Hass | undefined, devices: Device[]): Device[][] {
    const byKey = new Map<string, Set<Device>>();
    const groups = new Set<Set<Device>>();
    for (const device of devices) {
      const keys = identityKeys(h, deviceSource(device));
      const group = new Set([device]);
      for (const key of keys) {
        const previous = byKey.get(key);
        if (!previous || !groups.delete(previous)) continue;
        for (const member of previous) group.add(member);
      }
      for (const member of group) {
        for (const key of identityKeys(h, deviceSource(member))) byKey.set(key, group);
      }
      groups.add(group);
    }
    return Array.from(groups, group => [...group]);
  }

  export function alreadyAssigned(h: Hass | undefined, devices: Device[], current: Device, choice: DiscoverySource) {
    const keys = identityKeys(h, choice);
    return devices.some(device => device.id !== current.id &&
      identityKeys(h, deviceSource(device)).some(key => keys.includes(key)));
  }

  export function devicePresentation(h:Hass|undefined,d:Device,c:Config,now:number,preview?:ReadonlyMap<string,Status>) {
    if (preview) {
      const state = preview.get(d.id) ?? 'unknown';
      return {state,reach:state === 'offline' || state === 'unknown' ? state : 'online' as const,low:state==='battery'};
    }
    const reach = reachability(h,d,c,now), low = lowBattery(h,d,c);
    return {state:status(h,d,c,now,reach,low),reach,low};
  }
  export function summary(h: Hass | undefined, c: Config, now = Date.now(), preview?: ReadonlyMap<string, Status>,
    views = new Map(c.devices.map(d => [d.id,devicePresentation(h,d,c,now,preview)]))) {
    const states = c.devices.map(d => views.get(d.id)!.state);
    const groups = deviceGroups(h,c.devices);
    const online = groups.filter(group => group.some(d => views.get(d.id)!.reach==='online')).length;
    return {
      states, total: groups.length, duplicates: c.devices.length - groups.length,
      worst: states.reduce<Status>((a,b)=>info[b].rank>info[a].rank ? b : a,states.length ? 'ok' : 'unknown'),
      normal: groups.filter(group => group.every(d => views.get(d.id)!.state==='ok')).length,
      alarms: groups.filter(group => group.some(d => alarmStatus(views.get(d.id)!.state))).length,
      online,
      offline: groups.filter(group => group.every(d => {
        const {state,reach}=views.get(d.id)!;
        return state==='offline' || state==='unknown' || reach!=='online';
      })).length,
      batteries: groups.filter(group => group.some(d => views.get(d.id)!.low)).length
    };
  }
  const integer = new Intl.NumberFormat('de-DE',{maximumFractionDigits:0});
  const decimal = new Intl.NumberFormat('de-DE',{minimumFractionDigits:1,maximumFractionDigits:1});
  const numberFormat = new Intl.NumberFormat('de-DE',{maximumFractionDigits:2});
  const dateFormat = new Intl.DateTimeFormat('de-DE',{dateStyle:'short',timeStyle:'medium'});
  const relative = new Intl.RelativeTimeFormat('de-DE',{numeric:'always'});
  const units: Partial<Record<Field,string>> = {battery:'%',humidity:'%',eco2:'ppm',illuminance:'lx',linkquality:'LQI'};

  export function communicationTime(s: State | undefined, now = Date.now()) {
    if (!known(s) || !/^\d{4}-\d{2}-\d{2}T/.test(s.state)) return;
    const time = Date.parse(s.state);
    if (!Number.isFinite(time) || time > now+300000) return;
    const elapsed = Math.max(0,now-time);
    const minutes = Math.floor(elapsed/60000);
    const hours = Math.floor(minutes/60);
    const text = !minutes ? 'gerade eben' : minutes < 60 ? relative.format(-minutes,'minute')
      : hours < 24 ? relative.format(-hours,'hour') : relative.format(-Math.floor(hours/24),'day');
    return {relative:text,exact:dateFormat.format(time)};
  }

  function numericReading(s: State): number | undefined {
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s.state.trim())) return;
    const value = Number(s.state);
    return Number.isFinite(value) ? value : undefined;
  }

  export type AirField = 'aqi'|'eco2';
  export const airGrades = {good:'Gut',medium:'Mittel',poor:'Schlecht',unknown:'Unbekannt'} as const;
  export type AirGrade = keyof typeof airGrades;

  function airNumber(state: State, field: AirField) {
    const unit = state.attributes.unit_of_measurement;
    if (unit && (typeof unit !== 'string' || unit.trim().toLowerCase() !== (field === 'aqi' ? 'aqi' : 'ppm'))) return;
    const n = numericReading(state);
    const [min,max] = field === 'aqi' ? [0,500] : [500,5500];
    if (n !== undefined && n >= min && n <= max) return n;
  }

  export function isTwinguardEco2(h: Hass | undefined, d: Device) {
    const target = d.entities.eco2;
    if (!h || !target || !matchesField(h,target,'eco2')) return false;
    const entry = h.entities?.[target];
    const owner = entry?.device_id;
    if (entry?.platform !== 'mqtt' || !owner || owner !== h.entities?.[d.entities.smoke || '']?.device_id ||
        (d.registry_id && owner !== d.registry_id)) return false;
    const device = h.devices?.[owner];
    return device?.model_id === '8750001213' || (!device?.model_id &&
      (device?.model === '8750001213' || (device?.manufacturer === 'Bosch' &&
        ['Twinguard','Twinguard (8750001213)'].includes(device.model || ''))));
  }

  export function assessAirPurity(aqi: State | undefined, eco2: State | undefined, verifiedEco2 = false):
    {grade:'unknown'} | {grade:Exclude<AirGrade,'unknown'>; position:number} {
    const index = known(aqi) ? airNumber(aqi,'aqi') : undefined;
    const equivalent = known(eco2) ? airNumber(eco2,'eco2') : undefined;
    const invalid = (state: State | undefined, value: number | undefined) =>
      state && value === undefined && !['unknown','unavailable'].includes(state.state);
    if (invalid(aqi,index) || invalid(eco2,equivalent)) return {grade:'unknown'};
    if (index !== undefined && equivalent !== undefined && Math.abs(index * 10 + 500 - equivalent) > 0.5) {
      return {grade:'unknown'};
    }
    const n = index ?? (verifiedEco2 && equivalent !== undefined ? (equivalent - 500) / 10 : undefined);
    if (n === undefined) return {grade:'unknown'};
    if (n < 50) return {grade:'good',position:n / 50 / 3};
    if (n <= 100) return {grade:'medium',position:(1 + (n - 50) / 50) / 3};
    return {grade:'poor',position:(2 + (n - 100) / 400) / 3};
  }

  export function linkBars(s: State | undefined) {
    if (!known(s)) return;
    const unit = s.attributes.unit_of_measurement;
    if (unit && (typeof unit !== 'string' || unit.toLowerCase() !== 'lqi')) return;
    const value = numericReading(s);
    if (value === undefined || value < 0 || value > 255) return;
    return Math.ceil(value / 64);
  }

  export function display(s:State|undefined,f:Field):string {
    if (!known(s)) return '—';
    if (f==='last_seen') return communicationTime(s)?.exact ?? '—';
    if (f==='battery' && batteryLevel(s)===undefined) return '—';
    if (f==='temperature' || f==='humidity' || f==='aqi' || f==='eco2' || f==='illuminance' ||
        f==='battery' || f==='linkquality') {
      const value = f==='aqi' || f==='eco2' ? airNumber(s,f) : numericReading(s);
      if (value === undefined || (f!=='temperature' && value<0) || (f==='humidity' && value>100)) return '—';
      const format = f==='temperature' || f==='humidity' ? decimal : f==='aqi' ? numberFormat : integer;
      const attribute = s.attributes.unit_of_measurement;
      const unit = typeof attribute==='string' && attribute ? attribute : units[f];
      const label = f==='linkquality' && unit?.toLowerCase()==='lqi' ? 'LQI' : unit;
      return format.format(value) + (label ? ' '+label : '');
    }
    const labels:Record<string,string> = {
      on:'Ein',off:'Aus',clear:'Ruhe',pre_alarm:'Voralarm',fire:'Feueralarm',burglar:'Einbruchalarm',
      self_test:'Selbsttest',stop:'Stopp',silenced:'Stumm gemeldet',low:'Niedrig',medium:'Mittel',high:'Hoch'
    };
    return Object.hasOwn(labels,s.state) ? labels[s.state] : s.state;
  }

  export type DeviceChoice = {key:string; name:string; deviceId?:string; smoke?:string};
  export type DiscoverySource = {deviceId?:string; smoke?:string};
  const classes:Partial<Record<Field,string>> = {
    smoke:'smoke',temperature:'temperature',humidity:'humidity',illuminance:'illuminance',battery:'battery',aqi:'aqi'
  };
  const profileAliases:Partial<Record<Field,string[]>> = {
    eco2:['eco2','equivalent_co2'], linkquality:['linkquality','link_quality'], aqi:['aqi','air_quality_index']
  };
  function propertyName(value:unknown):string {
    if (typeof value !== 'string') return '';
    return value.toLowerCase().replaceAll('₂','2').replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'');
  }
  function matchesField(h:Hass, id:string, field:Field):boolean {
    if (!entityId(id,domain(field))) return false;
    const entry = h.entities?.[id], attributes = h.states[id]?.attributes;
    const deviceClass = attributes?.device_class || entry?.device_class || entry?.original_device_class;
    if (deviceClass && classes[field]) return deviceClass===classes[field];
    const aliases = profileAliases[field] || [field];
    const names = [
      id.split('.')[1], entry?.translation_key, entry?.original_name,
      entry?.unique_id?.replace(/_zigbee2mqtt$/i,'')
    ].map(propertyName);
    if (aliases.some(alias=>names.some(name=>name===alias || name.endsWith('_'+alias)))) return true;
    // A renamed command selector also has the profile's distinctive option set.
    const options = attributes?.options;
    return field==='alarm' && Array.isArray(options) && ['stop','pre_alarm','fire','burglar'].every(v=>options.includes(v));
  }
  export function stateEntitiesByDevice(h?: Hass) {
    if (!h?.entities || !Object.keys(h.entities).length) return;
    const groups = new Map<string,string[]>();
    for (const id of Object.keys(h.states)) {
      const owner = h.entities[id]?.device_id;
      if (!owner) continue;
      const group = groups.get(owner);
      if (group) group.push(id);
      else groups.set(owner,[id]);
    }
    return groups;
  }
  function members(h:Hass, choice:DiscoverySource, groups?:ReadonlyMap<string,string[]>):string[] {
    const smokeDevice = h.entities?.[choice.smoke || '']?.device_id;
    if (smokeDevice && choice.deviceId && smokeDevice!==choice.deviceId) return [];
    const device = choice.deviceId || smokeDevice;
    if (device && groups) return groups.get(device) ?? [];
    if (device && h.entities && Object.keys(h.entities).length) {
      return Object.keys(h.states).filter(id=>h.entities?.[id]?.device_id===device);
    }
    if (!entityId(choice.smoke,'binary_sensor')) return [];
    if (!choice.smoke.endsWith('_smoke')) return h.states[choice.smoke] ? [choice.smoke] : [];
    const prefix = choice.smoke.split('.')[1].slice(0,-'_smoke'.length);
    const exact = new Set(profileFields.map(field=>domain(field)+'.'+prefix+'_'+field));
    exact.add(choice.smoke);
    return Object.keys(h.states).filter(id=>!h.entities?.[id]?.device_id && exact.has(id));
  }
  export function deviceChoices(h:Hass|undefined):DeviceChoice[] {
    if (!h) return [];
    const groups = new Map<string,{deviceId?:string; smoke:string[]; hasSiren:boolean}>();
    for (const id of Object.keys(h.states)) {
      const smoke = matchesField(h,id,'smoke'), siren = matchesField(h,id,'siren_state');
      if (!smoke && !siren) continue;
      const deviceId = h.entities?.[id]?.device_id || undefined;
      if (!deviceId && !smoke) continue;
      const key = deviceId || id;
      const group = groups.get(key) || {deviceId,smoke:[],hasSiren:false};
      if (smoke) group.smoke.push(id);
      if (siren) group.hasSiren=true;
      groups.set(key,group);
    }
    return Array.from(groups,([key,group])=>{
      const smoke = group.smoke.length===1 ? group.smoke[0] : undefined;
      const device = h.devices?.[group.deviceId || ''];
      const friendlyName = h.states[smoke || '']?.attributes.friendly_name;
      return {
        key,deviceId:group.deviceId,smoke,priority:group.smoke.length ? (group.hasSiren ? 0 : 1) : 2,
        name:device?.name_by_user || device?.name || (typeof friendlyName==='string' ? friendlyName : key)
      };
    }).sort((a,b)=>a.priority-b.priority || a.name.localeCompare(b.name,'de'));
  }
  export function fieldCandidates(h:Hass|undefined,field:Field,choice:DiscoverySource,advanced=false):string[] {
    if (!h) return [];
    const ids = advanced ? Object.keys(h.states) : members(h,choice);
    return ids.filter(id=>entityId(id,domain(field))).sort((a,b)=>
      Number(matchesField(h,b,field))-Number(matchesField(h,a,field)) || a.localeCompare(b,'de')
    );
  }
  export function discover(h:Hass|undefined,choice:DiscoverySource,groups?:ReadonlyMap<string,string[]>) {
    const entities:Device['entities'] = {};
    const ambiguous:Field[] = [];
    if (h) {
      const ids = members(h,choice,groups);
      for (const field of profileFields) {
        if (field==='smoke' && entityId(choice.smoke,'binary_sensor') && ids.includes(choice.smoke)) {
          entities.smoke = choice.smoke;
          continue;
        }
        const matches = ids.filter(id=>matchesField(h,id,field));
        if (matches.length===1) entities[field]=matches[0];
        else if (matches.length>1) ambiguous.push(field);
      }
    }
    return {entities,ambiguous};
  }
  export function suggest(h:Hass|undefined,smoke:string):Device['entities'] {
    return discover(h,{smoke}).entities;
  }

  export const actions = ['pre_alarm','fire','burglar','self_test','stop'] as const;
  export type Action = typeof actions[number];
  export type ServiceCommand = { domain: string; service: string; data: Record<string, unknown> };
  export const commandReasons = {
    disabled: 'Manuelle Sirenensteuerung im Karteneditor freigeben.',
    missing: 'Eine benötigte Entität fehlt oder ist falsch zugeordnet.',
    unsupported: 'Das Gerät unterstützt diese Option nicht.',
    offline: 'Melder nicht erreichbar.',
    unknown: 'Gerätezustand unbekannt oder veraltet.',
    smoke: 'Rauch erkannt. Der auslösende Melder lässt sich nur am Gerät stummschalten.',
    duplicate: 'Doppelte Geräte- oder Befehlszuordnung im Editor prüfen.',
    unverified: 'Gerätezuordnung im Home-Assistant-Register nicht eindeutig verifiziert.',
    active: 'Eine andere Sirenenmeldung ist aktiv.',
    busy: 'Ein Befehl wird bereits ausgeführt.',
    none: 'Kein Melder ausgewählt.',
    preview: 'Im visuellen Test sind echte Befehle gesperrt.',
    already: 'Gewünschter Zustand bereits gemeldet.'
  } as const;
  export type CommandReason = keyof typeof commandReasons;
  export type CommandDecision = { command: ServiceCommand } | { reason: CommandReason };

  function stopCommand(h: Hass, d: Device, c: Config): CommandDecision {
    const target = d.entities.alarm;
    if (!target || !matchesField(h,target,'alarm')) return { reason:'missing' };
    const targetOwner = (device: Device) => h.entities?.[device.entities.alarm || '']?.device_id;
    const owner = targetOwner(d);
    const smokeOwner = h.entities?.[d.entities.smoke || '']?.device_id;
    if (owner && ((d.registry_id && owner !== d.registry_id) || (smokeOwner && owner !== smokeOwner))) {
      return { reason:'missing' };
    }
    if (!owner || (!d.registry_id && !smokeOwner)) return { reason:'unverified' };
    if (alreadyAssigned(h,c.devices,d,deviceSource(d)) ||
        c.devices.some(other => other.id !== d.id && targetOwner(other) === owner)) {
      return { reason:'duplicate' };
    }
    const options = h.states[target]?.attributes.options;
    if (!Array.isArray(options) || !options.includes('stop')) return { reason:'unsupported' };
    return { command:{domain:'select',service:'select_option',data:{entity_id:target,option:'stop'}} };
  }

  export function assessCommand(h: Hass | undefined, d: Device, c: Config, action: Action, now = Date.now()): CommandDecision {
    if (!c.controls) return { reason: 'disabled' };
    if (!actions.includes(action)) return { reason: 'unsupported' };
    if (!h) return { reason: 'unknown' };
    if (action === 'stop') return stopCommand(h,d,c);
    const smoke = get(h,d,'smoke');
    const siren = get(h,d,'siren_state');
    if (smoke?.state === 'on') return { reason: 'smoke' };

    const field = action === 'self_test' ? 'self_test' : 'alarm';
    const required: Field[] = ['smoke','siren_state',field];
    if (d.entities.last_seen) required.push('last_seen');
    if (required.some(key => !d.entities[key] || !matchesField(h,d.entities[key]!,key))) {
      return { reason: 'missing' };
    }
    const target = d.entities[field]!;
    if (alreadyAssigned(h,c.devices,d,deviceSource(d)) ||
        c.devices.some(other => other.id !== d.id && other.entities[field] === target)) {
      return { reason: 'duplicate' };
    }

    const deviceId = h.entities?.[d.entities.smoke!]?.device_id;
    const foreign = required.some(key => {
      const owner = h.entities?.[d.entities[key]!]?.device_id;
      return Boolean(deviceId && owner && owner !== deviceId);
    });
    if (foreign || (deviceId && d.registry_id && d.registry_id !== deviceId)) return { reason: 'missing' };
    if (!deviceId || required.some(key => !h.entities?.[d.entities[key]!]?.device_id)) {
      return { reason: 'unverified' };
    }

    const availability = availabilityAssignment(h,d);
    if (availability !== 'ok') return { reason: availability };
    const state = h.states[target];
    if (reachability(h,d,{...c,max_age_minutes:0},now) === 'offline' || state?.state === 'unavailable') {
      return { reason: 'offline' };
    }
    if (reachability(h,d,c,now) !== 'online' || smoke?.state !== 'off' || !known(siren) || !state ||
        (action === 'self_test' && !known(state))) {
      return { reason: 'unknown' };
    }
    // The alarm select publishes command options and normally reports unknown.
    const options = state.attributes.options;
    if (action !== 'self_test' && (!Array.isArray(options) || !options.includes(action))) {
      return { reason: 'unsupported' };
    }

    if (action === siren.state || (action === 'self_test' && state.state === 'on')) return { reason: 'already' };
    if (['fire','pre_alarm','burglar','self_test'].includes(siren.state)) return { reason: 'active' };
    if (siren.state !== 'clear' || (action === 'self_test' && state.state !== 'off') ||
        (d.entities.battery && batteryLevel(get(h,d,'battery')) === undefined)) return { reason: 'unknown' };

    return action === 'self_test'
      ? { command: {domain:'switch',service:'turn_on',data:{entity_id:target}} }
      : { command: {domain:'select',service:'select_option',data:{entity_id:target,option:action}} };
  }

  export function command(h: Hass | undefined, d: Device, c: Config, action: Action) {
    const result = assessCommand(h,d,c,action);
    return 'command' in result ? result.command : undefined;
  }

  const alarmModes = [
    { key:'arm_away', label:'Abwesend', feature:2 },
    { key:'arm_home', label:'Anwesend', feature:1 },
    { key:'arm_night', label:'Nachtmodus', feature:4 }
  ] as const;

  export function supportedArmingOptions(state?: State) {
    const mask = state?.attributes.supported_features;
    if (typeof mask !== 'number') return [];
    return alarmModes.filter(mode => Boolean(mask & mode.feature));
  }
}
