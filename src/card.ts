namespace Rauchmelder {
  type DeviceSource = () => Device;
  const metricFields = ['temperature', 'humidity', 'aqi', 'eco2', 'illuminance'] as const;
  const rowIcons = { battery: 'battery', linkquality: 'signal', last_seen: 'clock' } as const;
  const actionText: Record<Action, string> = { self_test: 'Selbsttest', burglar: 'Einbruchalarm', stop: 'Einbruchalarm stoppen' };
  const actionIcons: Record<Action, IconName> = { self_test: 'pulse', burglar: 'volume', stop: 'stop' };

  export class Card extends HTMLElement {
    private c = normalize({});
    private _h?: Hass;
    private root = this.attachShadow({ mode: 'open' });
    private selected?: Device;
    private group = new Set<string>();
    private live: Array<() => void> = [];
    private dialogs = el('div');
    private timer?: ReturnType<typeof setInterval>;
    private busy = false;
    private message = '';
    private fingerprint = '';
    private ids: string[] = [];
    private totals = summary(undefined, this.c);

    static getConfigElement() { return document.createElement('rauchmelder-card-editor'); }
    static getStubConfig() { return { type: 'custom:rauchmelder-card', title: 'Rauchmelder-Zentrale', devices: [] }; }
    getCardSize() { return 9 + Math.ceil(this.c.devices.length / 5) * 2; }
    getGridOptions() { return { columns: 'full', rows: 'auto' }; }

    setConfig(raw: Config) {
      const previous = this.selected?.id;
      this.c = normalize(raw);
      this.selected = this.c.devices.find(d => d.id === previous) ?? this.c.devices[0];
      this.group = new Set(this.c.devices.filter(d => d.group_enabled !== false).map(d => d.id));
      this.ids = [...new Set(this.c.devices.flatMap(d => Object.values(d.entities).concat(d.availability || []))
        .concat(this.c.alarm_panel || []))];
      this.build();
    }
    set hass(h: Hass) { this._h = h; if (this.isConnected) this.refresh(); }

    connectedCallback() {
      if (!this.root.childElementCount) this.build();
      this.refresh(true);
      this.timer = setInterval(() => this.refresh(true), 30000);
    }
    disconnectedCallback() {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    private refresh(force = false) {
      const hass = this._h;
      const entities = this.ids.map(id => {
        const state = hass?.states[id];
        const entry = hass?.entities?.[id];
        const attributes = state?.attributes;
        return [state?.state, state?.last_updated, state?.last_reported, attributes?.unit_of_measurement,
          attributes?.options, attributes?.device_class, entry?.device_id, entry?.device_class,
          entry?.original_device_class, entry?.translation_key, entry?.original_name, entry?.unique_id];
      });
      const fingerprint = JSON.stringify([hass?.connected, hass?.connection?.connected, entities]);
      if (!force && fingerprint === this.fingerprint) return;
      this.fingerprint = fingerprint;
      this.totals = summary(this._h, this.c);
      for (const update of this.live) update();
    }
    private text<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, read: () => string) {
      const node = el(tag, cls);
      this.live.push(() => {
        const value = read();
        if (node.textContent !== value) node.textContent = value;
      });
      return node;
    }
    private value(d: Device, f: Field) { return display(get(this._h, d, f), f); }
    private state(d: Device) { return status(this._h, d, this.c); }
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
        return this.totals.worst === 'ok' ? 'Kein Rauch gemeldet' : info[this.totals.worst].label;
      });
      statusTitle.setAttribute('role', 'status');
      item(icon('shield'), statusTitle, el('small', '', 'Gesamtstatus der Rauchmelder'), 'overall');
      const count = (key: string, read: () => string) => {
        const value = this.text('strong', '', read);
        value.dataset.summary = key;
        return value;
      };
      item(photo(assets.ceiling, 'summary-device'), count('online', () => this.totals.online + ' / ' + this.c.devices.length), el('small', '', 'Melder erreichbar'));
      item(icon('bell'), count('alarms', () => String(this.totals.alarms)), el('small', '', 'Alarme'));
      item(icon('battery'), count('batteries', () => String(this.totals.batteries)), el('small', '', 'Batterie­warnungen'));
      const add = button('', () => this.addDevice(), 'summary-add');
      add.append(icon('plus'), el('span', '', 'Erweiterbar'));
      add.setAttribute('aria-label', 'Weitere Melder hinzufügen');
      bar.append(add);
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
        node.setAttribute('aria-pressed', String(this.selected === d));
        node.setAttribute('aria-label', [node.dataset.label || d.name, info[st].label].join(', '));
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
      badge.append(mark, this.text('strong', '', () => info[this.state(source())].label));
      this.live.push(() => colored(badge, this.state(source())));
      return badge;
    }
    private connection(source: DeviceSource) {
      const labels = { online: 'Erreichbar', offline: 'Offline', unknown: 'Erreichbarkeit unbekannt' };
      const tag = this.text('span', 'reach', () => labels[reachability(this._h, source(), this.c)]);
      this.live.push(() => { tag.dataset.reach = reachability(this._h, source(), this.c); });
      return tag;
    }
    private row(source: DeviceSource, f: keyof typeof rowIcons, clickable: boolean) {
      const row = clickable ? button('', () => more(this, source().entities[f]), 'row datum') : el('span', 'row');
      if (row instanceof HTMLButtonElement) this.live.push(() => { row.disabled = !source().entities[f]; });
      row.append(icon(rowIcons[f]), el('span', 'row-label', fields[f]), this.text('span', 'reading', () => this.value(source(), f)));
      if (f === 'battery') this.live.push(() => { row.classList.toggle('low', lowBattery(this._h, source(), this.c)); });
      return row;
    }
    private metric(source: DeviceSource, f: typeof metricFields[number]) {
      const node = button('', () => more(this, source().entities[f]), 'metric');
      node.append(icon(f), el('small', '', fields[f]), this.text('strong', '', () => this.value(source(), f)));
      this.live.push(() => { node.disabled = !source().entities[f]; });
      return node;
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
        const row = safeDetails ? button('', () => { dialog.close(); more(this, source().entities[f]); }, 'extra-row') : el('div', 'extra-row');
        row.append(el('span', '', fields[f]), this.text('strong', '', () => this.value(source(), f)));
        if (row instanceof HTMLButtonElement) this.live.push(() => { row.disabled = !source().entities[f]; });
        extra.append(row);
      }
      const single = el('div', 'single-actions');
      for (const a of ['self_test', 'burglar', 'stop'] as Action[]) single.append(this.actionButton(() => [source()], a));
      dialog.append(this.text('h3', '', () => source().name), extra, single);
      const open = button('', () => dialog.showModal(), 'icon-button details-open');
      open.setAttribute('aria-label', 'Weitere Entitäten, Einstellungen und Einzelaktionen');
      open.append(icon('detail'));
      const top = el('div', 'detail-top');
      const data = el('div', 'detail-data');
      const title = el('div', 'device-heading');
      const titleWords = el('div');
      titleWords.append(this.text('h2', '', () => source().name), el('small', '', 'Rauchwarnmelder'));
      title.append(photo(assets.ceiling, 'device-symbol'), titleWords);
      const report = el('div', 'detail-state');
      report.append(this.badge(source), this.connection(source));
      const siren = button('', () => more(this, source().entities.siren_state), 'siren-state');
      siren.append(this.text('span', '', () => 'Sirene · ' + this.value(source(), 'siren_state')));
      this.live.push(() => { siren.disabled = !source().entities.siren_state; });
      data.append(title, report, siren);
      for (const f of ['battery', 'linkquality', 'last_seen'] as const) data.append(this.row(source, f, true));
      const product = el('div', 'product');
      product.append(photo(assets.detector, 'device-photo', 'Rauchwarnmelder von unten'));
      top.append(data, product);
      const metrics = el('div', 'metrics');
      for (const f of metricFields) metrics.append(this.metric(source, f));
      box.append(open, top, metrics);
      return box;
    }

    private overviewTiles() {
      const section = el('section', 'panel all');
      const head = el('div', 'section-head');
      const add = button('', () => this.addDevice(), 'control add-small');
      add.append(icon('plus'), document.createTextNode('Melder hinzufügen'));
      head.append(el('h2', '', 'Alle Rauchmelder'), el('span', 'count', this.c.devices.length + ' Melder'), add);
      const tiles = el('div', 'tiles');
      for (const d of this.c.devices) {
        const source = () => d;
        const tile = button('', () => this.choose(d), 'tile');
        this.selectIndicator(tile, d);
        const title = el('span', 'tile-head');
        title.append(photo(assets.ceiling, 'device-symbol'), el('strong', '', d.name), icon('chevron'));
        const report = el('span', 'tile-status');
        report.append(this.badge(source), this.connection(source));
        tile.append(title, report);
        for (const f of ['battery', 'linkquality', 'last_seen'] as const) tile.append(this.row(source, f, false));
        const foot = el('span', 'tile-footer');
        for (const f of ['temperature', 'humidity', 'aqi'] as const) {
          const reading = el('span');
          reading.title = fields[f];
          reading.append(icon(f), this.text('span', '', () => this.value(d, f)));
          foot.append(reading);
        }
        tile.append(foot);
        tiles.append(tile);
      }
      const addTile = button('', () => this.addDevice(), 'add');
      addTile.append(icon('plus'), el('strong', '', 'Weiteren Rauchmelder hinzufügen'));
      tiles.append(addTile);
      section.append(head, tiles);
      return section;
    }
    private async act(targets: Device[], action: Action) {
      if (this.busy || !targets.length) return;
      const config = this.c;
      if (!targets.every(d => command(this._h, d, config, action))) return;
      const names = targets.map(d => d.name).join(', ');
      const warning = action === 'stop' ? '' : ' Die Sirene kann laut ertönen.';
      if (!window.confirm(actionText[action] + ' für ' + names + '?' + warning)) return;
      this.busy = true;
      this.message = 'Befehl wird übermittelt …';
      this.refresh(true);
      const sent: string[] = [];
      let pending = '';
      try {
        for (const d of targets) {
          pending = d.name;
          if (!this.isConnected || this.c !== config) throw new Error('Konfiguration geändert');
          const h = this._h;
          const cmd = command(h, d, config, action);
          if (!h || !cmd) throw new Error('Zustand geändert');
          await h.callService(cmd.domain, cmd.service, cmd.data);
          sent.push(d.name);
        }
        this.message = 'Übermittelt an ' + sent.join(', ') + '. Gerätezustand zur Bestätigung prüfen.';
      } catch {
        this.message = 'Bei ' + pending + ' abgebrochen. ' + sent.length + ' von ' + targets.length + ' Befehlen übermittelt. Gerätezustände prüfen.';
      } finally {
        this.busy = false;
        this.refresh(true);
      }
    }
    private actionButton(targets: () => Device[], a: Action) {
      const b = button('', () => void this.act(targets(), a), 'action control');
      b.dataset.action = a;
      b.append(icon(actionIcons[a]), document.createTextNode(actionText[a]));
      this.live.push(() => {
        const selected = targets();
        b.disabled = this.busy || !selected.length || !selected.every(d => command(this._h, d, this.c, a));
      });
      return b;
    }

    private alarm() {
      const alarm = el('section', 'panel alarm');
      const dialog = this.modal('Alarm & Sirene');
      const group = el('fieldset', 'group-devices');
      group.append(el('legend', '', 'Melder für gemeinsame Befehle'));
      for (const d of this.c.devices) {
        const check = el('input');
        check.type = 'checkbox';
        check.checked = this.group.has(d.id);
        check.disabled = d.group_enabled === false;
        check.addEventListener('change', () => {
          if (check.checked) this.group.add(d.id);
          else this.group.delete(d.id);
          this.refresh(true);
        });
        const label = el('label');
        label.append(check, document.createTextNode(d.name));
        group.append(label);
      }
      dialog.append(group, el('p', 'muted', this.c.controls ? 'Manuelle Sirenenbedienung aktiviert.' : 'Manuelle Sirenenbedienung im Karteneditor deaktiviert.'));
      const panel = this.c.alarm_panel;
      const panelNames: Record<string, string> = { disarmed: 'Unscharf', armed_away: 'Scharf bei Abwesenheit', armed_home: 'Scharf bei Anwesenheit', armed_night: 'Nachts scharf', armed_vacation: 'Urlaubsmodus', armed_custom_bypass: 'Teilscharf', pending: 'Auslöseverzögerung', arming: 'Wird scharf geschaltet', disarming: 'Wird unscharf geschaltet', triggered: 'Alarm ausgelöst', unavailable: 'Nicht verfügbar', unknown: 'Unbekannt' };
      const panelStatus = () => {
        const state = panel && this._h?.states[panel]?.state;
        return !panel ? 'Alarmanlage nicht eingerichtet' : 'Alarmanlage · ' + (state && Object.hasOwn(panelNames, state) ? panelNames[state] : 'Unbekannt');
      };
      dialog.append(this.text('p', '', panelStatus));
      if (panel && this.c.panel_controls) dialog.append(button('Alarmanlage in Home Assistant öffnen', () => {
        dialog.close();
        more(this, panel);
      }, 'control'));
      const title = el('div', 'alarm-title');
      const words = el('div');
      words.append(el('h2', '', 'Alarm & Sirene'), this.text('small', '', () => {
        const sirens = this.c.devices.map(d => get(this._h, d, 'siren_state')?.state);
        if (!sirens.length) return 'Keine Sirene eingerichtet';
        const inUse = sirens.filter(s => ['fire', 'pre_alarm', 'burglar', 'self_test'].includes(s || '')).length;
        if (inUse) return 'Sirenen aktiv gemeldet: ' + inUse;
        return sirens.every(s => s === 'clear') && this.totals.online === sirens.length ? 'Sirenen in Ruhe' : 'Sirenenstatus unvollständig';
      }));
      title.append(icon('bell'), words);
      const statusNote = this.text('strong', 'alarm-status', () => {
        if (!this.c.devices.length) return 'Keine Statusmeldungen';
        if (this.totals.alarms) return this.totals.alarms + (this.totals.alarms === 1 ? ' Alarm' : ' Alarme');
        if (this.totals.states.some(s => s === 'unknown' || s === 'offline')) return 'Status unvollständig';
        return 'Kein Alarm gemeldet';
      });
      this.live.push(() => colored(statusNote, this.totals.worst));
      const summaryGroup = el('div', 'alarm-report');
      summaryGroup.append(statusNote);
      if (panel) summaryGroup.append(this.text('small', '', panelStatus));
      const targets = () => this.c.devices.filter(d => this.group.has(d.id));
      const actions = el('div', 'alarm-actions');
      for (const a of ['self_test', 'burglar', 'stop'] as Action[]) actions.append(this.actionButton(targets, a));
      const settings = button('', () => dialog.showModal(), 'control group-open');
      settings.append(icon('settings'), document.createTextNode('Auswahl'));
      actions.append(settings);
      const feedback = this.text('p', 'message', () => this.message);
      feedback.setAttribute('role', 'status');
      alarm.append(title, summaryGroup, actions, feedback);
      return alarm;
    }
    private build() {
      this.live = [];
      this.dialogs = el('div', 'dialogs');
      const style = el('style');
      style.textContent = css;
      const c = this.c;
      this.style.maxWidth = c.desktop_width + 'px';
      this.style.setProperty('--font-desktop', c.desktop_font + '%');
      this.style.setProperty('--font-mobile', c.mobile_font + '%');
      this.style.setProperty('--tile-width', c.desktop_tile_width + 'px');
      this.style.setProperty('--mobile-columns', String(c.mobile_columns));
      const card = el('article', 'card');
      card.classList.toggle('animated', c.animations);
      card.classList.toggle('compact', c.mobile_compact);
      const upper = el('div', 'upper');
      upper.append(this.house(), this.detail());
      card.append(this.header(), this.overview(), upper, this.overviewTiles(), this.alarm());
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
