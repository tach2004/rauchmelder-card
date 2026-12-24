namespace Rauchmelder {
  type DeviceSource = () => Device;
  const demoAirIndex: Record<Exclude<AirGrade,'unknown'>,number> = {good:25,medium:75,poor:240};
  const rowIcons = { linkquality: 'signal', last_seen: 'clock' } as const;
  const setText = (node: HTMLElement,value: string) => {
    if (node.textContent !== value) node.textContent = value;
  };
  const setAttribute = (node: HTMLElement,name: string,value: string) => {
    if (node.getAttribute(name) !== value) node.setAttribute(name,value);
  };
  const setDisabled = (node: HTMLButtonElement,value: boolean) => {
    if (node.disabled !== value) node.disabled = value;
  };
  const actionText: Record<Action, string> = {
    pre_alarm:'Voralarm auslösen', fire:'Feueralarmsirene testen', burglar:'Einbruchalarm auslösen',
    self_test:'Selbsttest starten', stop:'Sirene stoppen'
  };
  const actionIcons: Record<Action, IconName> = {
    pre_alarm:'warning', fire:'bell', burglar:'volume', self_test:'pulse', stop:'stop'
  };
  export const panelNames: Record<string, string> = {
    disarmed:'Unscharf', armed_away:'Scharf bei Abwesenheit', armed_home:'Scharf bei Anwesenheit',
    armed_night:'Nachtmodus', armed_vacation:'Urlaubsmodus', armed_custom_bypass:'Teilscharf',
    pending:'Auslöseverzögerung', arming:'Scharfschaltverzögerung', disarming:'Wird unscharf geschaltet',
    triggered:'Alarm ausgelöst', unavailable:'Nicht verfügbar', unknown:'Unbekannt'
  };
  type Request = { action: Action; sent: boolean };
  type NativeAlarmCard = HTMLElement & {hass: Hass; setConfig(config: object): void};
  type AlarmHelpers = {createCardElement(config: object): NativeAlarmCard};

  export class Card extends HTMLElement {
    private c = normalize({});
    private _h?: Hass;
    private registry = new EntityRegistryView();
    private preview?: ReadonlyMap<string, Status>;
    private previewPanel?: string;
    private previewAir?: Record<AirField,State>;
    private previewBattery?: State;
    private previewRelay?: RelayExample;
    private previewLifetimeGrade: LifetimeGrade = 'unknown';
    private relay = new RelayConnection(()=>this.renderRelay());
    private relayView?: HTMLElement;
    private notifications = new NotificationsConnection(()=>this.renderNotifications());
    private notificationsView?: HTMLElement;
    private relayMessage = '';
    private resetting = false;
    private connectionEpoch = 0;
    private disconnected = false;
    private requests = new Map<string, Request>();
    private root = this.attachShadow({ mode: 'open' });
    private selected?: Device;
    private group = new Set<string>();
    private groupMode: 'all'|'selection' = 'all';
    private live: Array<() => void> = [];
    private dialogs = el('div');
    private timer?: ReturnType<typeof setInterval>;
    private busy = false;
    private message = '';
    private inputs: unknown[] = [];
    private presentation?: {
      devices: Map<string,ReturnType<typeof devicePresentation>>;
      air: Map<string,ReturnType<typeof assessAirPurity>>;
    };
    private ids: string[] = [];
    private totals = summary(undefined, this.c);

    static getConfigElement() { return document.createElement('rauchmelder-card-editor'); }
    static getStubConfig() { return { type: 'custom:rauchmelder-card', title: 'Rauchmelder-Zentrale', devices: [], rooms: standardRooms() }; }
    getCardSize() { return 9 + Math.ceil(this.c.devices.length / 5) * 2; }
    getGridOptions() { return { columns: 'full', rows: 'auto' }; }

    setConfig(raw: Config) {
      const previous = this.selected?.id;
      this.c = normalize(raw);
      this.requests.clear();
      this.selected = this.c.devices.find(d => d.id === previous) ?? this.c.devices[0];
      this.groupMode = 'all';
      this.group = new Set(this.c.devices.filter(d => d.group_enabled !== false).map(d => d.id));
      this.ids = [...new Set(this.c.devices.flatMap(d => Object.values(d.entities).concat(d.availability || []))
        .concat(this.c.alarm_panel || []))];
      this.build();
      if (this.isConnected) {
        this.loadRegistry();
        this.connectRelay();
        this.connectNotifications();
      }
    }
    setVisualPreview(states: ReadonlyMap<string, Status>, panel?: string, air: AirGrade = 'unknown', battery?: number,
      relay?: RelayExample, lifetime: LifetimeGrade = 'unknown') {
      const wasPreview = Boolean(this.preview), hadPanel = Boolean(this.previewPanel);
      this.preview = new Map(states);
      this.previewRelay = relay;
      this.previewLifetimeGrade = lifetime;
      this.previewPanel = panel && Object.hasOwn(panelNames,panel) ? panel : undefined;
      const index = air === 'unknown' ? undefined : demoAirIndex[air];
      this.previewAir = index === undefined ? undefined : {
        aqi:{state:String(index),attributes:{}},
        eco2:{state:String(index * 10 + 500),attributes:{unit_of_measurement:'ppm'}}
      };
      this.previewBattery = battery === undefined ? undefined : {state:String(battery),attributes:{unit_of_measurement:'%'}};
      if (!wasPreview || hadPanel !== Boolean(this.previewPanel)) {
        clearInterval(this.timer);
        this.timer = undefined;
        this._h = undefined;
        this.relay.disconnect();
        this.notifications.disconnect();
        this.registry.reset();
        this.requests.clear();
        this.build();
      } else {
        this.refresh(true);
        this.renderRelay();
      }
    }

    set hass(h: Hass) {
      if (this.preview) return;
      const disconnected = h.connected === false || h.connection?.connected === false;
      if (this._h && (this._h.connection !== h.connection || this.disconnected !== disconnected)) {
        this.connectionEpoch++;
        this.requests.clear();
      }
      this.disconnected = disconnected;
      this._h = h;
      if (this.isConnected) {
        this.loadRegistry();
        this.connectRelay();
        this.connectNotifications();
        this.refresh();
      }
    }

    private connectRelay() {
      if (!this.preview && this.c.show_relay) this.relay.connect(this._h);
      else this.relay.disconnect();
    }

    private connectNotifications() {
      if (!this.preview && this.c.show_notifications) this.notifications.connect(this._h);
      else this.notifications.disconnect();
    }

    private renderNotifications() {
      if (!this.notificationsView) return;
      notificationDashboard(this.notificationsView,this.notifications.state,this.notifications.snapshot,this._h);
    }

    private renderRelay() {
      if (!this.relayView) return;
      if (this.preview) {
        const demo = demoRelay(this.previewRelay ?? 'disabled');
        relayDashboard(this.relayView,demo.state,demo.snapshot,undefined,undefined,'',true);
      } else {
        relayDashboard(this.relayView,this.relay.state,this.relay.snapshot,this._h,
          this.relay.snapshot && !this.resetting ? ()=>void this.resetRelay() : undefined,this.relayMessage);
      }
    }

    private async resetRelay() {
      const hass = this._h;
      if (this.preview || !hass || !this.relay.snapshot || this.resetting ||
          !window.confirm('Alarmvernetzung installationsweit zurücksetzen? Aktive oder unklare Ereignisse bleiben geschützt.')) return;
      this.resetting = true;
      this.relayMessage = 'Rücksetzung läuft';
      this.renderRelay();
      try {
        this.relayMessage = resetLabel(await requestRelayReset(hass));
      } catch {
        this.relayMessage = 'Rücksetzung fehlgeschlagen oder Backend nicht verfügbar.';
      } finally {
        this.resetting = false;
        this.renderRelay();
      }
    }

    private loadRegistry() {
      if (this._h && this.c.devices.length) this.registry.update(this._h, () => this.refresh(true));
    }
    private get source() { return this.registry.source(this._h); }

    connectedCallback() {
      if (!this.root.childElementCount) this.build();
      this.loadRegistry();
      this.connectRelay();
      this.connectNotifications();
      this.refresh(true);
      if (!this.preview) this.timer = setInterval(() => this.refresh(true), 30000);
    }
    disconnectedCallback() {
      clearInterval(this.timer);
      this.timer = undefined;
      this.connectionEpoch++;
      this.registry.reset();
      this.relay.disconnect();
      this.notifications.disconnect();
      this.requests.clear();
      this.inputs.length = 0;
    }

    private displayInputsChanged(hass?: Hass) {
      // Copy only the values used by the view, including the contents of Select options.
      // A new top-level HA snapshot usually changes entities unrelated to this card.
      let index = 0;
      let changed = false;
      const read = (value: unknown) => {
        if (!Object.is(this.inputs[index],value)) {
          this.inputs[index] = value;
          changed = true;
        }
        index++;
      };
      read(hass?.connected);
      read(hass?.connection);
      read(hass?.connection?.connected);
      read(hass?.user?.is_admin);
      for (const id of this.ids) {
        const state = hass?.states[id];
        const entry = hass?.entities?.[id];
        const attributes = state?.attributes;
        read(state?.state); read(state?.last_updated); read(state?.last_reported); read(state?.last_changed);
        read(attributes?.unit_of_measurement); read(attributes?.device_class); read(attributes?.supported_features);
        const options = attributes?.options;
        read(Array.isArray(options) ? options.length : undefined);
        if (Array.isArray(options)) for (const option of options) read(option);
        read(entry?.device_id); read(entry?.device_class); read(entry?.original_device_class);
        read(entry?.translation_key); read(entry?.original_name); read(entry?.unique_id); read(entry?.platform); read(entry?.disabled_by);
      }
      if (this.c.air_quality_rating) for (const device of this.c.devices) {
        const owner = hass?.entities?.[device.entities.eco2 || '']?.device_id;
        const profile = owner ? hass?.devices?.[owner] : undefined;
        read(profile?.model_id); read(profile?.model); read(profile?.manufacturer);
      }
      if (this.inputs.length !== index) {
        this.inputs.length = index;
        changed = true;
      }
      return changed;
    }

    private refresh(force = false) {
      const hass = this.source;
      if (!this.displayInputsChanged(hass) && !force) return;
      const now = Date.now();
      const devices = new Map(this.c.devices.map(device => [device.id,devicePresentation(hass,device,this.c,now,this.preview)]));
      this.presentation = {devices,air:new Map()};
      try {
        this.totals = summary(hass,this.c,now,this.preview,devices);
        for (const update of this.live) update();
      } finally {
        this.presentation = undefined;
      }
    }
    private text<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, read: () => string) {
      const node = el(tag, cls);
      this.live.push(() => setText(node,read()));
      return node;
    }
    private value(d: Device, f: Field) {
      const state = this.preview && f === 'smoke' ? simulatedReports(this.state(d)).smoke : get(this._h,d,f);
      return display(state,f);
    }
    private airReading(d: Device, field: AirField) {
      return this.preview ? this.previewAir?.[field] : get(this._h,d,field);
    }
    private airRating(d: Device) {
      const cache = this.presentation?.air;
      const result = cache?.get(d.id) ?? assessAirPurity(this.airReading(d,'aqi'),this.airReading(d,'eco2'),isTwinguardEco2(this.source,d));
      cache?.set(d.id,result);
      return result;
    }
    private state(d: Device) { return this.presentation?.devices.get(d.id)?.state ??
      (this.preview ? this.preview.get(d.id) ?? 'unknown' : status(this.source,d,this.c)); }
    private reachable(d: Device): Reachability {
      return this.presentation?.devices.get(d.id)?.reach ??
        devicePresentation(this.source,d,this.c,Date.now(),this.preview).reach;
    }
    private more(id?: string) { if (!this.preview) more(this,id); }
    private requestText(device: Device) {
      const request = this.requests.get(device.id);
      if (!request) return '';
      const label = actionText[request.action];
      if (!request.sent) return label + ' · Übermittlung läuft';
      return label + ' · an Home Assistant übermittelt, Gerätewirkung unbestätigt';
    }

    private sirenReport(device: Device) {
      return this.preview
        ? sirenReport(simulatedReports(this.state(device)).siren,true)
        : sirenReport(get(this._h,device,'siren_state'),Boolean(device.entities.siren_state));
    }

    private sirenRow(source: DeviceSource, clickable: boolean) {
      const row = clickable ? button('', () => this.more(source().entities.siren_state), 'siren-state')
        : el('span','tile-siren');
      const reading = el('span','siren-reading');
      if (!clickable) row.append(icon('bell'));
      row.append(document.createTextNode(clickable ? 'Sirenenstatus laut Home Assistant · ' : 'Sirene · '),reading);
      row.title = 'Gemeldeter Sirenenstatus. Die physische Auslösung ist damit nicht bestätigt.';
      this.live.push(() => {
        const {status,label} = this.sirenReport(source());
        colored(row,status);
        setText(reading,label + (this.preview ? ' (simuliert)' : ''));
        if (row instanceof HTMLButtonElement) setDisabled(row,Boolean(this.preview) || !source().entities.siren_state);
      });
      return row;
    }
    private choose(d: Device) { this.selected = d; this.refresh(true); }

    private modal(title: string) {
      const dialog = el('dialog', 'popup');
      const head = el('div', 'popup-head');
      const heading = el('h2', '', title);
      const close = button('', () => dialog.close(), 'icon-button');
      close.setAttribute('aria-label', 'Schließen');
      close.append(icon('close'));
      dialog.setAttribute('aria-label', title);
      head.append(heading, close);
      dialog.append(head);
      this.dialogs.append(dialog);
      return dialog;
    }

    private addDevice() {
      if (this.preview) return;
      type Wrapper = HTMLElement & { path?: unknown[]; lovelace?: { mode: string; editMode: boolean; setEditMode?: (edit: boolean) => void } };
      let node: Node | null = this;
      let dashboard: Wrapper['lovelace'];
      while (node) {
        if (node instanceof HTMLElement) {
          const wrapper = node as Wrapper;
          if (wrapper.lovelace) dashboard = wrapper.lovelace;
          if (['hui-card-edit-mode', 'hui-card-options'].includes(wrapper.localName) &&
              dashboard?.editMode && Array.isArray(wrapper.path)) {
            wrapper.dispatchEvent(new CustomEvent('ll-edit-card', { detail: { path: wrapper.path }, bubbles: true, composed: true }));
            return;
          }
        }
        node = node instanceof ShadowRoot ? node.host : node.parentNode;
      }
      const dialog = this.modal('Rauchmelder hinzufügen');
      dialog.append(el('p', '', 'Öffne im Dashboard „Bearbeiten“ und anschließend den Karteneditor dieser Karte. Unter „Rauchmelder“ kannst du ein Gerät hinzufügen und die Konfiguration speichern.'));
      if (dashboard?.mode === 'storage' && dashboard.setEditMode && (this._h as {user?: {is_admin?: boolean}})?.user?.is_admin) {
        dialog.append(button('Dashboard bearbeiten', () => { dialog.close(); dashboard?.setEditMode?.(true); }, 'control'));
      } else {
        dialog.append(el('p', 'muted', 'Für schreibgeschützte Dashboards kann eine berechtigte Person die Kartenkonfiguration anpassen.'));
      }
      dialog.addEventListener('close', () => dialog.remove(), { once: true });
      dialog.showModal();
    }

    private header() {
      const head = el('header', 'head');
      const titles = el('div');
      titles.append(el('h1', '', this.c.title), el('p', '', 'Rauchwarnung, Luftqualität & Raumklima'));
      head.append(photo(assets.ceiling, 'head-device'), titles);
      return head;
    }
    private overview() {
      const bar = el('section', 'summary');
      bar.setAttribute('aria-label', 'Gesamtstatus');
      this.live.push(() => colored(bar, this.totals.worst));
      const item = (graphic: Node, value: HTMLElement, caption: HTMLElement, cls = '') => {
        const cell = el('div', 'summary-cell ' + cls);
        const words = el('div');
        words.append(value, caption);
        cell.append(graphic, words);
        bar.append(cell);
      };
      const statusTitle = this.text('strong', 'main', () => {
        if (!this.c.devices.length) return 'Keine Melder eingerichtet';
        return this.preview ? previewLabel(this.totals.worst) : info[this.totals.worst].label;
      });
      statusTitle.setAttribute('role', 'status');
      item(icon('shield'), statusTitle, el('small', '', 'Gesamtstatus der Rauchmelder'), 'overall');
      const count = (key: string, read: () => string) => {
        const value = this.text('strong', '', read);
        value.dataset.summary = key;
        return value;
      };
      item(photo(assets.ceiling, 'summary-device'), count('online', () => this.totals.online + ' / ' + this.totals.total), el('small', '', 'Melder erreichbar'));
      item(icon('bell'), count('alarms', () => String(this.totals.alarms)), el('small', '', 'Alarme'));
      item(icon('battery'), count('batteries', () => String(this.totals.batteries)), el('small', '', 'Batterie­warnungen'));
      const add = button('', () => this.addDevice(), 'summary-add');
      add.append(icon('plus'), el('span', '', 'Erweiterbar'));
      add.setAttribute('aria-label', 'Weitere Melder hinzufügen');
      if (!this.preview) bar.append(add);
      return bar;
    }
    private position(node: HTMLElement, position: {x: number; y: number; mobile_x?: number; mobile_y?: number}) {
      node.style.setProperty('--x', position.x + '%');
      node.style.setProperty('--y', position.y + '%');
      node.style.setProperty('--mx', (position.mobile_x ?? position.x) + '%');
      node.style.setProperty('--my', (position.mobile_y ?? position.y) + '%');
    }
    private selectIndicator(node: HTMLElement, d: Device) {
      this.live.push(() => {
        const st = this.state(d);
        colored(node, st);
        setAttribute(node,'aria-pressed',String(this.selected === d));
        setAttribute(node,'aria-label',[node.dataset.label || d.name,this.preview ? previewLabel(st) : info[st].label].join(', '));
      });
    }
    private house() {
      const stage = el('div', 'house');
      const img = photo(this.c.house_image || assets.house, 'house-image', 'Hausschnitt mit Melderpositionen');
      if (this.c.house_image) img.addEventListener('error', () => {
        img.alt = 'Eigenes Hausbild nicht verfügbar. Standardhaus als Ersatz.';
        img.src = assets.house;
        stage.append(el('span', 'image-error', 'Eigenes Hausbild nicht verfügbar'));
      }, { once: true });
      stage.append(img);
      for (const room of this.c.rooms) {
        const d = this.c.devices.find(device => device.id === room.device_id);
        const label = d ? button(room.name, () => this.choose(d), 'room-label') : el('span', 'room-label empty-room', room.name);
        label.dataset.label = room.name;
        this.position(label, room);
        if (d) this.selectIndicator(label, d);
        stage.append(label);
      }
      for (const d of this.c.devices) {
        const marker = button('', () => this.choose(d), 'marker');
        marker.append(photo(assets.ceiling, 'ceiling'));
        if (!this.c.rooms.some(room => room.device_id === d.id)) marker.append(el('span', 'marker-label', d.name));
        this.position(marker, d);
        this.selectIndicator(marker, d);
        stage.append(marker);
      }
      return stage;
    }

    private badge(source: DeviceSource) {
      const badge = el('span', 'state');
      const mark = this.text('span', 'state-icon', () => {
        const st = this.state(source());
        return st === 'ok' ? '✓' : st === 'unknown' ? '?' : st === 'offline' ? '−' : '!';
      });
      mark.setAttribute('aria-hidden', 'true');
      badge.append(mark, this.text('strong', '', () => this.preview ? previewLabel(this.state(source())) : info[this.state(source())].label));
      this.live.push(() => colored(badge, this.state(source())));
      return badge;
    }
    private connection(source: DeviceSource) {
      const labels = { online: 'Erreichbar', offline: 'Offline', unknown: 'Erreichbarkeit unbekannt' };
      const tag = this.text('span', 'reach', () => labels[this.reachable(source())]);
      this.live.push(() => { setAttribute(tag,'data-reach',this.reachable(source())); });
      return tag;
    }
    private batteryRow(source: DeviceSource, clickable: boolean) {
      const row = clickable ? button('', () => this.more(source().entities.battery), 'row datum battery-row')
        : el('span','row battery-row');
      const bar = el('span','battery-bar');
      bar.setAttribute('aria-hidden','true');
      const fill = el('span','battery-fill');
      bar.append(fill);
      const value = el('span','battery-value');
      const reading = el('span','reading');
      reading.append(bar,value);
      row.append(icon('battery'),el('span','row-label',fields.battery),reading);
      this.live.push(() => {
        const device = source();
        const {level,grade,text} = batteryDisplay(this.preview ? this.previewBattery : get(this._h,device,'battery'));
        const width = (level ?? 0) + '%';
        if (fill.style.width !== width) fill.style.width = width;
        fill.toggleAttribute('hidden',level === undefined);
        setAttribute(row,'data-battery-grade',grade);
        setText(value,text);
        row.classList.toggle('low',grade === 'critical' ||
          (this.presentation?.devices.get(device.id)?.low ?? lowBattery(this._h,device,this.c)));
        if (row instanceof HTMLButtonElement) setDisabled(row,Boolean(this.preview) || !device.entities.battery);
      });
      return row;
    }

    private lifetimeRow(source: DeviceSource) {
      const row = el('div','row datum lifetime-row');
      const bar = el('span','lifetime-bar');
      bar.setAttribute('aria-hidden','true');
      const value = el('span','lifetime-value');
      const reading = el('span','reading');
      reading.append(bar,value);
      row.append(icon('calendar'),el('span','row-label','Ablaufdatum'),reading);
      this.live.push(() => {
        const {grade,text} = this.preview ? previewLifetime(this.previewLifetimeGrade) : lifetimeDisplay(source());
        setAttribute(row,'data-lifetime-grade',grade);
        setText(value,text);
        setAttribute(value,'title',lifetimeLabels[grade]);
        setAttribute(value,'aria-label',text + ' · ' + lifetimeLabels[grade]);
      });
      return row;
    }

    private row(source: DeviceSource, f: keyof typeof rowIcons, clickable: boolean) {
      const row = clickable ? button('', () => this.more(source().entities[f]), 'row datum') : el('span', 'row');
      if (row instanceof HTMLButtonElement) this.live.push(() => { setDisabled(row,Boolean(this.preview) || !source().entities[f]); });
      const reading = el('span','reading');
      if (f === 'last_seen') {
        const relative = el('strong','relative-time'), exact = el('small','exact-time');
        reading.append(relative,exact);
        this.live.push(() => {
          const value = communicationTime(get(this._h,source(),f));
          setText(relative,value?.relative ?? '—');
          setText(exact,value?.exact ?? '');
        });
      } else {
        if (f === 'linkquality') {
          const bars = el('span','lqi-bars');
          bars.setAttribute('aria-hidden','true');
          for (let i=0;i<4;i++) bars.append(el('span'));
          this.live.push(() => {
            const level = linkBars(get(this._h,source(),f));
            bars.hidden = level === undefined;
            Array.from(bars.children).forEach((bar,i) => bar.classList.toggle('filled',i < (level ?? 0)));
          });
          reading.append(bars);
        }
        reading.append(this.text('span','',() => this.value(source(),f)));
      }
      const label = f==='linkquality' ? 'Signalqualität' : f==='last_seen' ? 'Letzte Meldung' : fields[f];
      row.append(icon(rowIcons[f]),el('span','row-label',label),reading);
      return row;
    }
    private metric(source: DeviceSource, f: 'temperature'|'humidity'|'illuminance') {
      const node = button('', () => this.more(source().entities[f]), 'metric');
      const label = f==='humidity' ? 'Luft\u00adfeuchtigkeit' : fields[f];
      node.append(icon(f), el('small', '', label), this.text('strong', '', () => this.value(source(), f)));
      this.live.push(() => { setDisabled(node,Boolean(this.preview) || !source().entities[f]); });
      return node;
    }

    private airPurity(source: DeviceSource) {
      const tile = el('div','metric air-purity');
      const heading = el('div','air-heading');
      heading.append(icon('aqi'),el('strong','','Luftreinheit'));
      tile.append(heading);
      const readings = el('div','air-readings');
      for (const [field,label] of [['aqi','AQI'],['eco2','eCO₂']] as const) {
        const reading = button('',() => this.more(source().entities[field]),'air-reading');
        reading.dataset.airReading = field;
        reading.append(el('small','',label),
          this.text('strong','',() => display(this.airReading(source(),field),field)));
        if (field === 'eco2') reading.append(el('small','estimate','Schätzwert'));
        this.live.push(() => { setDisabled(reading,Boolean(this.preview) || !source().entities[field]); });
        readings.append(reading);
      }
      tile.append(readings);
      if (this.c.air_quality_rating) {
        const scale = el('div','air-scale');
        scale.setAttribute('aria-hidden','true');
        const marker = el('span','air-marker');
        scale.append(marker);
        const label = el('small','air-label');
        tile.append(scale,label);
        this.live.push(() => {
          const rating = this.airRating(source());
          setAttribute(tile,'data-air-grade',rating.grade);
          setText(label,airGrades[rating.grade]);
          marker.toggleAttribute('hidden',rating.grade === 'unknown');
          const position = rating.grade === 'unknown' ? '' : rating.position * 100 + '%';
          if (marker.style.getPropertyValue('--air-position') !== position) marker.style.setProperty('--air-position',position);
        });
      }
      return tile;
    }

    private detail() {
      const box = el('section', 'panel detail');
      if (!this.selected) {
        box.append(el('h2', '', 'Ersten Rauchmelder einrichten'), button('Rauchmelder hinzufügen', () => this.addDevice(), 'control'));
        return box;
      }
      const source = () => this.selected!;
      const dialog = this.modal('Entitäten & Einstellungen');
      const extra = el('div', 'details-extra');
      for (const f of ['smoke', 'alarm', 'sensitivity', 'heartbeat', 'pre_alarm', 'self_test'] as Field[]) {
        const safeDetails = f !== 'alarm' && f !== 'self_test';
        const row = safeDetails ? button('', () => { dialog.close(); this.more(source().entities[f]); }, 'extra-row') : el('div', 'extra-row');
        const value = f === 'alarm'
          ? () => source().entities.alarm ? 'Befehlsentität' : 'Nicht zugeordnet'
          : () => this.value(source(), f);
        row.append(el('span', '', fields[f]), this.text('strong', '', value));
        if (row instanceof HTMLButtonElement) this.live.push(() => { setDisabled(row,Boolean(this.preview) || !source().entities[f]); });
        extra.append(row);
      }
      dialog.append(this.text('h3', '', () => source().name), extra);
      const selfTest = el('div','device-test');
      selfTest.append(this.actionButton(() => [source()],'self_test'),
        el('small','','Der Selbsttest am Gerät kann die Sirene auslösen.'));
      dialog.append(selfTest);
      const open = button('', () => dialog.showModal(), 'control details-open');
      open.append(icon('settings'),document.createTextNode('Details & Einstellungen'));
      const heading = el('div', 'detail-heading');
      const top = el('div', 'detail-top');
      const data = el('div', 'detail-data');
      const title = el('div', 'device-heading');
      const titleWords = el('div');
      titleWords.append(this.text('h2', '', () => source().name), el('small', '', 'Rauchwarnmelder'));
      title.append(photo(assets.ceiling, 'device-symbol'), titleWords);
      heading.append(title,open);
      const report = el('div', 'detail-state');
      report.append(this.badge(source), this.connection(source));
      this.live.push(() => colored(box,this.state(source())));
      data.append(report,this.sirenRow(source,true),this.text('small','request-note',() => this.requestText(source())),
        this.batteryRow(source,true),this.row(source,'linkquality',true),this.row(source,'last_seen',true),this.lifetimeRow(source));
      const product = el('div', 'product');
      product.append(photo(assets.detector, 'device-photo', 'Rauchwarnmelder von unten'));
      top.append(data, product);
      const metrics = el('div', 'metrics');
      metrics.append(this.metric(source,'temperature'),this.metric(source,'humidity'),
        this.airPurity(source),this.metric(source,'illuminance'));
      box.append(heading,top,metrics);
      return box;
    }

    private overviewTiles() {
      const section = el('section', 'panel all');
      const head = el('div', 'section-head');
      const add = button('', () => this.addDevice(), 'control add-small');
      add.append(icon('plus'), document.createTextNode('Melder hinzufügen'));
      head.append(el('h2', '', 'Alle Rauchmelder'), this.text('span','count',() => this.totals.total + ' Melder'));
      if (!this.preview) head.append(add);
      const tiles = el('div', this.c.devices.length < 4 ? 'tiles sparse' : 'tiles');
      for (const d of this.c.devices) {
        const source = () => d;
        const tile = button('', () => this.choose(d), 'tile');
        this.selectIndicator(tile, d);
        const title = el('span', 'tile-head');
        title.append(photo(assets.ceiling, 'device-symbol'), el('strong', '', d.name), icon('chevron'));
        const report = el('span', 'tile-status');
        report.append(this.badge(source), this.connection(source));
        tile.append(title,report,this.sirenRow(source,false));
        tile.append(this.text('small','duplicate-note', () =>
          alreadyAssigned(this.source,this.c.devices,d,{smoke:d.entities.smoke,deviceId:d.registry_id})
            ? 'Doppelte Gerätezuordnung' : ''));
        tile.append(this.batteryRow(source,false),this.row(source,'linkquality',false),this.row(source,'last_seen',false));
        const foot = el('span', 'tile-footer');
        for (const f of ['temperature', 'humidity', 'aqi'] as const) {
          const reading = el('span');
          reading.title = fields[f];
          reading.append(icon(f),this.text('span','',() =>
            f === 'aqi' ? display(this.airReading(d,f),f) : this.value(d,f)));
          if (f === 'aqi') {
            reading.classList.add('tile-aqi');
            if (this.c.air_quality_rating) this.live.push(() => {
              const {grade} = this.airRating(d);
              setAttribute(reading,'data-air-grade',grade);
              setAttribute(reading,'title',fields[f] + ' – Luftreinheit: ' + airGrades[grade]);
            });
          }
          foot.append(reading);
        }
        tile.append(foot);
        tiles.append(tile);
      }
      const addTile = button('', () => this.addDevice(), 'add');
      addTile.append(icon('plus'), el('strong', '', 'Weiteren Rauchmelder hinzufügen'));
      if (!this.preview) tiles.append(addTile);
      const duplicates = this.text('p','duplicate-note', () => this.totals.duplicates
        ? this.totals.duplicates + ' doppelte Zuordnung(en). Bitte im Karteneditor prüfen.' : '');
      section.append(head, duplicates, tiles);
      return section;
    }
    private decision(device: Device, action: Action) {
      return assessCommand(this.source,device,this.c,action);
    }

    private registeredDevice(device: Device, action: Action) {
      const key = action === 'stop' ? 'alarm' : 'smoke';
      return this.source?.entities?.[device.entities[key] || '']?.device_id || undefined;
    }

    private targetLabel(device: Device) {
      return this.c.devices.some(other => other.id !== device.id && other.name === device.name)
        ? device.name + ' (' + (device.entities.smoke || device.id) + ')' : device.name;
    }

    private plan(targets: Device[], action: Action) {
      return targets.map(device => ({
        device, label:this.targetLabel(device), decision:this.decision(device,action),
        deviceId:this.registeredDevice(device,action)
      }));
    }

    private async act(targets: Device[], action: Action, groupStop = false) {
      if (this.preview || this.busy || !targets.length) return;
      const config = this.c;
      const epoch = this.connectionEpoch;
      const plan = this.plan(targets,action);
      const eligible = plan.filter(({decision}) => 'command' in decision);
      if (!eligible.length) return;
      const skipped = plan.flatMap(({label,decision}) => 'reason' in decision
        ? [label + ' · ' + commandReasons[decision.reason]] : []);
      const confirmation = [actionText[action] + '?'];
      if (action !== 'stop') confirmation.push('Die Sirene kann laut ertönen.');
      if (action === 'stop') confirmation.push('Nativer Stopp für die Sirene. Das Gerät entscheidet über die Stummschaltung. Die Rauchmeldung bleibt maßgeblich.');
      if (action === 'stop' && groupStop && this._h?.user?.is_admin) confirmation.push('Das Backend soll anschließend abgeschlossene Vernetzungsereignisse zurücksetzen.');
      if (action === 'fire') confirmation.push('Manueller Test der Feueralarmsirene.');
      confirmation.push('Ansteuern: ' + eligible.map(({label}) => label).join(', '));
      if (skipped.length) confirmation.push('Überspringen:\n' + skipped.join('\n'));
      if (!window.confirm(confirmation.join('\n\n'))) return;

      this.busy = true;
      this.message = 'Befehle werden übermittelt …';
      this.refresh(true);
      const sent: string[] = [];
      const failed: string[] = [];
      let reset = '';
      try {
        for (const {device,deviceId,label} of eligible) {
          if (!this.isConnected || this.c !== config || this.connectionEpoch !== epoch) {
            skipped.push(label + ' · Karte, Verbindung oder Konfiguration geändert.');
            continue;
          }
          if (this.registeredDevice(device,action) !== deviceId) {
            skipped.push(label + ' · Gerätezuordnung seit der Bestätigung geändert.');
            continue;
          }
          const hass = this._h;
          const decision = this.decision(device,action);
          if ('reason' in decision || !hass) {
            skipped.push(label + ' · ' + commandReasons['reason' in decision ? decision.reason : 'unknown']);
            continue;
          }
          const {domain,service,data} = decision.command;
          const request: Request = {action,sent:false};
          this.requests.set(device.id,request);
          try {
            await hass.callService(domain,service,data);
            request.sent = true;
            sent.push(label);
          } catch {
            if (this.requests.get(device.id) === request) this.requests.delete(device.id);
            failed.push(label);
          }
        }
        const hass = this._h;
        if (groupStop && action==='stop' && hass?.user?.is_admin && hass.callWS &&
            this.isConnected && this.c===config && this.connectionEpoch===epoch) {
          try { reset = resetLabel(await requestRelayReset(hass)); }
          catch (error) {
            if ((error as {code?:string} | undefined)?.code!=='unknown_command') reset = 'Rücksetzung fehlgeschlagen.';
          }
        }
      } finally {
        this.message = [
          'Übermittelt (' + sent.length + ')' + (sent.length ? ': ' + sent.join(', ') : '.'),
          'Fehlgeschlagen (' + failed.length + ')' + (failed.length ? ': ' + failed.join(', ') : '.'),
          'Übersprungen (' + skipped.length + ')' + (skipped.length ? ': ' + skipped.join(' | ') : '.'),
          'Der gemeldete Gerätezustand bleibt maßgeblich.', reset
        ].filter(Boolean).join('\n');
        this.busy = false;
        this.refresh(true);
      }
    }

    private actionButton(targets: () => Device[], action: Action, group = false) {
      const choice = el('div','action-choice');
      const reason = el('small','action-reason');
      reason.id = 'action-reason-' + ++this.reasonSerial;
      const control = button('', () => void this.act(targets(),action,group && this.groupMode==='all'),'action control');
      control.dataset.action = action;
      control.setAttribute('aria-describedby',reason.id);
      control.append(icon(actionIcons[action]),document.createTextNode(actionText[action]));
      this.live.push(() => {
        const list = targets();
        const reasons: CommandReason[] = [];
        let available = 0;
        if (this.preview) reasons.push('preview');
        else if (this.busy) reasons.push('busy');
        else if (!list.length) reasons.push('none');
        else for (const {decision} of this.plan(list,action)) {
          if ('reason' in decision) reasons.push(decision.reason);
          else available++;
        }
        setDisabled(control,!available);
        const text = available && reasons.length
          ? available + ' geeignet, ' + reasons.length + ' werden übersprungen'
          : [...new Set(reasons)].map(key => commandReasons[key]).join(' ');
        if (reason.textContent !== text) reason.textContent = text;
      });
      choice.append(control,reason);
      return choice;
    }
    private queryButton(targets: () => Device[]) {
      const control = button('',()=>void this.querySiren(targets()),'control');
      control.dataset.action = 'query-siren';
      control.append(icon('refresh'),document.createTextNode('Sirenenstatus abfragen'));
      this.live.push(()=>{
        setDisabled(control,Boolean(this.preview || this.busy || !this._h?.user?.is_admin || !targets().length));
        control.title = this.preview ? 'Im visuellen Test gesperrt' :
          !this._h?.user?.is_admin ? 'MQTT-Abfrage erfordert HA-Administratorrechte' : 'Status einmalig abfragen';
      });
      return control;
    }

    private async querySiren(targets: Device[]) {
      const hass = this._h;
      if (this.preview || this.busy || !hass?.user?.is_admin || !targets.length) return;
      const config = this.c, epoch = this.connectionEpoch;
      const owners = new Set<string>();
      const plan: {device:Device; label:string; owner:string; topic:string}[] = [];
      const assignments = new Map<string,Set<string>>();
      const assign = (topic: string, owner: string) => {
        const mapped = assignments.get(topic) ?? new Set<string>();
        mapped.add(owner);
        assignments.set(topic,mapped);
      };
      const sent: string[] = [], failed: string[] = [], skipped: string[] = [];
      const current = () => this.isConnected && !this.preview && this.c===config && this.connectionEpoch===epoch;
      this.busy=true;
      this.message='Sirenenstatus wird abgefragt …';
      this.refresh(true);
      try {
        for (const device of targets) {
          const label=this.targetLabel(device);
          const owner=alarmQueryOwner(device,this.source);
          if (!current() || !owner || owners.has(owner)) {
            skipped.push(label+' · Zuordnung fehlt, ist doppelt oder wurde geändert');
            continue;
          }
          owners.add(owner);
          let target;
          try { target = await resolveAlarmQuery(hass,device,this.source); }
          catch { skipped.push(label+' · MQTT-Zuordnung konnte nicht geprüft werden'); continue; }
          if (!current() || owner!==alarmQueryOwner(device,this.source) || !target.topic || target.reason) {
            skipped.push(label+' · '+(target.reason ?? 'Zuordnung hat sich geändert'));
            continue;
          }
          plan.push({device,label,owner,topic:target.topic});
          assign(target.topic,owner);
        }
        for (const device of config.devices) {
          const topic = device.alarm_query_topic;
          const owner = alarmQueryOwner(device,this.source);
          if (owner && topic && assignments.has(topic)) assign(topic,owner);
        }
        for (const {device,label,owner,topic} of plan) {
          if (!current() || owner!==alarmQueryOwner(device,this.source) || !this._h?.user?.is_admin) {
            skipped.push(label+' · Zuordnung oder Verbindung hat sich geändert');
            continue;
          }
          if (assignments.get(topic)!.size!==1) {
            skipped.push(label+' · Topic ist mehreren Geräten zugeordnet');
            continue;
          }
          try {
            await hass.callService('mqtt','publish',{topic,payload:'{"alarm":""}',qos:0,retain:false});
            sent.push(label);
          } catch { failed.push(label); }
        }
      } finally {
        this.message = [
          'Abfrage an Home Assistant übermittelt ('+sent.length+') '+sent.join(', '),
          'Fehlgeschlagen ('+failed.length+') '+failed.join(', '),
          'Übersprungen ('+skipped.length+') '+skipped.join(' | '),
          'Die Antwort des Melders bleibt unbestätigt.'
        ].join('\n');
        this.busy=false;
        this.refresh(true);
      }
    }

    private reasonSerial = 0;

    private alarm() {
      const alarm = el('section','panel alarm');
      const title = el('div','alarm-title');
      const words = el('div');
      const siren = () => {
        const states = this.c.devices.map(device => {
          const {status:reported} = this.sirenReport(device);
          if (this.preview) return reported;
          if (['fire','pre','burglar','test','silenced'].includes(reported)) return reported;
          const connection = this.reachable(device);
          return connection === 'online' ? reported : connection;
        });
        return states.reduce<Status>((a,b) => info[b].rank > info[a].rank ? b : a, states.length ? 'ok' : 'unknown');
      };
      words.append(el('h2','','Manuelle Sirenensteuerung'));
      title.append(icon('bell'),words);
      const report = el('div','alarm-report');
      const statusNote = this.text('strong','alarm-status', () => siren() === 'ok'
        ? 'Sirenen in Ruhe' : info[siren()].label);
      this.live.push(() => colored(statusNote,siren()));
      const smokeNote = this.text('small','request-note', () => this.totals.states.includes('smoke')
        ? this.preview ? 'Simulierter Rauchstatus' : 'Rauch erkannt · lokale Warnung hat Vorrang' : '');
      report.append(statusNote,smokeNote);
      alarm.append(title,report);
      if (this.preview) { alarm.append(this.queryButton(()=>[])); return alarm; }

      const selection = this.modal('Melder frei auswählen');
      const group = el('fieldset','group-devices');
      group.append(el('legend','','Teilnehmende Rauchmelder'));
      for (const device of this.c.devices) {
        const checkbox = el('input');
        checkbox.type = 'checkbox';
        checkbox.checked = this.group.has(device.id);
        checkbox.disabled = device.group_enabled === false;
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) this.group.add(device.id);
          else this.group.delete(device.id);
          this.refresh(true);
        });
        const label = el('label');
        label.append(checkbox,document.createTextNode(this.targetLabel(device) + (checkbox.disabled ? ' · im Editor ausgeschlossen' : '')));
        group.append(label);
      }
      selection.append(group,button('Auswahl verwenden', () => {
        this.groupMode = 'selection';
        selection.close();
        this.refresh(true);
      }, 'control use-selection'));
      const single = this.modal('Sirenensteuerung für einzelnen Melder');
      single.append(this.text('h3','',() => this.selected?.name || 'Kein Melder ausgewählt'));
      const singleActions = el('div','single-actions');
      const selected = () => this.selected ? [this.selected] : [];
      for (const action of actions) singleActions.append(this.actionButton(selected,action));
      singleActions.append(this.queryButton(selected));
      const feedback = this.text('p','message',() => this.message);
      feedback.setAttribute('role','status');
      single.append(singleActions,this.text('p','message',() => this.message));
      const controls = el('div','alarm-actions');
      const groupHeading = el('div','alarm-tools');
      const select = button('Melder frei auswählen',() => selection.showModal(),'control group-open');
      const all = button('Alle freigegebenen Melder',() => { this.groupMode = 'all'; this.refresh(true); },'control all-open');
      const singleButton = button('Einzelner Rauchmelder',() => single.showModal(),'control single-open');
      this.live.push(() => {
        setAttribute(select,'aria-pressed',String(this.groupMode === 'selection'));
        setAttribute(all,'aria-pressed',String(this.groupMode === 'all'));
      });
      const targets = () => this.c.devices.filter(device => device.group_enabled !== false &&
        (this.groupMode === 'all' || this.group.has(device.id)));
      const targetNames = this.text('small','group-targets',() => {
        const names = targets().map(device => this.targetLabel(device)).join(', ');
        return (this.groupMode === 'all' ? 'Alle freigegebenen Melder' : 'Freie Auswahl') + ' · ' + (names || 'Kein Melder ausgewählt');
      });
      groupHeading.append(singleButton,select,all,targetNames);
      for (const action of actions) controls.append(this.actionButton(targets,action,true));
      controls.append(this.queryButton(targets));
      if (!this.c.controls) {
        controls.classList.add('controls-locked');
        groupHeading.append(el('small','',commandReasons.disabled));
      }
      alarm.append(groupHeading,controls,feedback);
      return alarm;
    }

    private alarmPanel() {
      const id = this.c.alarm_panel;
      if (this.preview ? !this.previewPanel : !id || !this.c.show_alarm_panel) return;
      const panel = el('section','panel alarm-panel');
      const state = () => id ? this._h?.states[id] : undefined;
      const panelState = () => this.preview ? this.previewPanel : state()?.state;
      const label = this.text('strong','alarm-status', () => {
        const value = panelState();
        const name = value && Object.hasOwn(panelNames,value) ? panelNames[value] : 'Status unbekannt';
        return this.preview ? name + ' (simuliert)' : name;
      });
      this.live.push(() => {
        const value = panelState();
        colored(label, value === 'triggered' ? 'burglar' : value === 'pending' || value === 'arming' ? 'pre'
          : value === 'unavailable' ? 'offline' : value && value !== 'unknown' && Object.hasOwn(panelNames,value) ? 'ok' : 'unknown');
      });
      panel.append(el('h2','','Alarmanlage'),label);
      if (!this.preview && id && this.c.panel_controls) this.addNativeAlarmControls(panel,id,state);
      return panel;
    }

    private addNativeAlarmControls(panel: HTMLElement, id: string, state: () => State | undefined) {
      const container = el('div','native-alarm');
      const modes = () => supportedArmingOptions(state());
      panel.append(this.text('small','request-note',() => {
        const current = state();
        if (!known(current)) return 'Bedienung bei unbekanntem Anlagenzustand gesperrt.';
        if (current.state !== 'disarmed') return 'Bedienoption · Unscharf';
        const available = modes().map(mode => mode.label);
        return available.length ? 'Bedienoptionen · ' + available.join(', ') : '';
      }));
      let native: NativeAlarmCard | undefined;
      let configured = '';
      let pending = false;
      let expanded = false;
      container.hidden = true;
      const sync = () => {
        if (!native || !this._h) return;
        const states = modes().map(mode => mode.key);
        const key = states.join(',');
        if (key !== configured) {
          native.setConfig({ type:'alarm-panel', entity:id, states });
          configured = key;
        }
        native.hass = this._h;
        container.hidden = !expanded || !known(state());
      };
      const open = button('In Home Assistant bedienen',async () => {
        if (pending || this.preview || !known(state())) return;
        if (native) { expanded = !expanded; sync(); return; }
        const config = this.c;
        const helpers = (window as Window & {loadCardHelpers?: () => Promise<AlarmHelpers>}).loadCardHelpers;
        if (!helpers) { this.more(id); return; }
        pending = true;
        try {
          const loader = await helpers.call(window);
          if (!this.isConnected || this.c !== config || !known(state())) return;
          const states = modes().map(mode => mode.key);
          const element = loader.createCardElement({type:'alarm-panel',entity:id,states});
          if (element.localName === 'hui-alarm-panel-card' && !customElements.get(element.localName)) {
            let timeout: ReturnType<typeof setTimeout> | undefined;
            try {
              await Promise.race([
                customElements.whenDefined(element.localName),
                new Promise((_,reject) => { timeout = setTimeout(() => reject(new Error('HA card unavailable')),5000); })
              ]);
            } finally {
              clearTimeout(timeout);
            }
          }
          if (!this.isConnected || this.c !== config || !known(state())) return;
          if (element.localName === 'hui-error-card' || typeof element.setConfig !== 'function') {
            throw new Error('HA alarm control unavailable');
          }
          native = element;
          configured = states.join(',');
          expanded = true;
          sync();
          container.replaceChildren(native);
        } catch {
          if (this.isConnected && this.c === config) this.more(id);
        } finally {
          pending = false;
        }
      },'control');
      this.live.push(() => { open.disabled = !known(state()); if (native) sync(); });
      panel.append(open,container);
    }
    private build() {
      this.live = [];
      this.reasonSerial = 0;
      this.dialogs = el('div', 'dialogs');
      const style = el('style');
      style.textContent = css;
      const c = this.c;
      this.style.maxWidth = c.desktop_width + 'px';
      this.style.setProperty('--font-desktop-scale', String(c.desktop_font / 100));
      this.style.setProperty('--font-mobile', c.mobile_font + '%');
      this.style.setProperty('--tile-width', c.desktop_tile_width + 'px');
      this.style.setProperty('--mobile-columns', String(c.mobile_columns));
      const card = el('article', 'card');
      card.classList.toggle('animated', c.animations);
      card.classList.toggle('compact', c.mobile_compact);
      const upper = el('div', 'upper');
      upper.append(this.house(), this.detail());
      if (this.preview) card.append(el('strong','preview-warning','VISUELLER TEST – KEIN ECHTER ALARM'));
      card.append(this.header(), this.overview(), upper, this.overviewTiles(), this.alarm());
      const panel = this.alarmPanel();
      if (panel) card.append(panel);
      this.relayView = c.show_relay ? el('section','panel relay') : undefined;
      if (this.relayView) {
        card.append(this.relayView);
        this.renderRelay();
      }
      this.notificationsView = c.show_notifications && !this.preview ? el('section','panel notification-dashboard') : undefined;
      if (this.notificationsView) {
        card.append(this.notificationsView);
        this.renderNotifications();
      }
      this.root.replaceChildren(style, card, this.dialogs);
      this.refresh(true);
    }
  }
}
if (!customElements.get('rauchmelder-card-editor')) customElements.define('rauchmelder-card-editor', Rauchmelder.Editor);
if (!customElements.get('rauchmelder-card')) customElements.define('rauchmelder-card', Rauchmelder.Card);
const registry = window as unknown as {customCards?: {type: string; name: string; description: string}[]};
registry.customCards ??= [];
if (!registry.customCards.some(x => x.type === 'rauchmelder-card')) {
  registry.customCards.push({type: 'rauchmelder-card', name: 'Rauchmelder Card', description: 'Lokale Rauchmelder-Übersicht mit Hausgrafik und Gerätestatus'});
}
