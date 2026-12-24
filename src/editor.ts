namespace Rauchmelder {
  type Choice = {key: string; name: string; search?: string; disabled?: boolean};
  type Scope = {deviceId?: string; smoke?: string};
  const previewBatteries = ['100','50','30','25','20','15','5','0'] as const;
  const profileFields = Object.keys(fields) as Field[];

  export class Editor extends HTMLElement {
    private c = normalize({});
    private raw: Partial<Config> = {};
    private ha?: Hass;
    private registry = new EntityRegistryView();
    private previewStates = new Map<string, Status>();
    private previewActive = false;
    private previewGroup = '';
    private previewPanel = '';
    private previewBattery = '';
    private previewLifetime: LifetimeGrade = 'unknown';
    private pendingRegistryDraw = false;
    private previewAir: AirGrade = 'unknown';
    private previewRelay: RelayExample = 'disabled';
    private relayEditor = new RelayEditor(()=>({hass:this.source,config:this.c}));
    private notificationsEditor = new NotificationsEditor(()=>({hass:this.source,config:this.c}));
    private previewDialog?: HTMLDialogElement;
    private dialogPreview?: Card;
    private previewWindow?: Window;
    private windowPreview?: Card;
    private mobile = false;
    private advanced = new Set<string>();
    private open = new Map<string, boolean>([['devices', true]]);
    private root = this.attachShadow({mode: 'open'});
    private serial = 0;
    private restoringFocus = false;

    setConfig(raw: Partial<Config>) {
      this.raw = raw;
      const next = normalize(raw);
      if (JSON.stringify(next) === JSON.stringify(this.c)) return;
      this.c = next;
      this.draw();
    }

    set hass(value: Hass) {
      const previous = this.ha;
      this.ha = value;
      if (this.isConnected) { this.loadRegistry(); this.relayEditor.connect(); this.notificationsEditor.connect(); }
      if (!previous || previous.devices !== value.devices || previous.entities !== value.entities) {
        this.refreshRegistryEditor();
      }
    }

    connectedCallback() { this.loadRegistry(); this.relayEditor.connect(); this.notificationsEditor.connect(); this.draw(); }
    disconnectedCallback() {
      this.registry.reset();
      this.relayEditor.disconnect();
      this.notificationsEditor.disconnect();
      this.closeLargePreview();
      this.previewActive = false;
      this.pendingRegistryDraw = false;
      this.resetPreview();
    }

    private loadRegistry() {
      if (this.ha) this.registry.update(this.ha, () => this.refreshRegistryEditor(true));
    }

    private previewSelectFocused() {
      const active = this.root.activeElement;
      return active instanceof HTMLSelectElement && Boolean(active.closest('.visual-test'));
    }

    private refreshRegistryEditor(onlyWithoutFocus = false) {
      if (this.previewSelectFocused()) this.pendingRegistryDraw = true;
      else if (onlyWithoutFocus ? !this.root.activeElement : !(this.root.activeElement instanceof HTMLInputElement)) this.draw();
    }

    private get source() { return this.registry.source(this.ha); }

    private save() {
      this.c = normalize(this.c);
      const config = structuredClone({...this.raw, ...this.c});
      if (!this.c.alarm_panel) delete config.alarm_panel;
      this.raw = config;
      this.dispatchEvent(new CustomEvent('config-changed', {detail:{config}, bubbles:true, composed:true}));
      this.draw();
    }

    private newId() {
      return Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
    }

    private section(key: string, title: string, ...children: HTMLElement[]) {
      const node = el('details', 'group');
      node.dataset.section = key;
      node.open = this.open.get(key) ?? false;
      const body = el('div', 'section-body');
      body.append(...children);
      node.append(el('summary', '', title), body);
      node.addEventListener('toggle', () => { if (node.isConnected) this.open.set(key, node.open); });
      return node;
    }

    private action(key: string, label: string, fn: () => void, disabled = false) {
      const control = button(label, fn, '', disabled);
      control.dataset.action = key;
      return control;
    }

    private field(label: string, key: string, value: string, apply: (v:string) => void, range?: [number,number,number?] | 'date') {
      const wrap = el('label', 'field');
      wrap.append(el('span', '', label));
      const input = el('input');
      input.dataset.input = key;
      if (range === 'date') {
        input.type = 'date';
        input.min = '0001-01-01'; input.max = '9999-12-31';
      } else if (range) {
        input.type = 'number';
        input.min = String(range[0]); input.max = String(range[1]); input.step = String(range[2] ?? 1);
        input.required = true;
      }
      input.value = value;
      input.addEventListener('change', () => {
        if (!input.reportValidity()) return;
        apply(input.value);
      });
      wrap.append(input);
      return wrap;
    }

    private check(label: string, key: string, checked: boolean, apply: (v:boolean) => void) {
      const wrap = el('label', 'check');
      const input = el('input');
      input.type = 'checkbox'; input.checked = checked; input.dataset.action = key;
      input.addEventListener('change', () => apply(input.checked));
      wrap.append(input, document.createTextNode(label));
      return wrap;
    }

    // This combobox is available even before the HA frontend loads its selector components.
    private picker(label: string, key: string, current: string, selectedText: string,
                   choices: () => Choice[], apply: (value:string) => void, clear = true) {
      const wrap = el('div', 'field');
      const row = el('div', 'picker-row');
      const input = el('input');
      const id = 'search-' + ++this.serial;
      input.id = id; input.dataset.picker = key; input.value = selectedText;
      input.autocomplete = 'off'; input.placeholder = 'Suchen …';
      input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list');
      input.setAttribute('aria-controls', id + '-list'); input.setAttribute('aria-expanded', 'false');
      const caption = el('label', '', label); caption.htmlFor = id;
      const list = el('div', 'choices'); list.id = id + '-list';
      list.setAttribute('role','listbox'); list.setAttribute('aria-label',label); list.hidden = true;
      let active = -1;
      let matches: Choice[] = [];
      const close = () => {
        list.hidden = true; list.replaceChildren(); input.value = selectedText; active = -1;
        input.removeAttribute('aria-activedescendant'); input.setAttribute('aria-expanded', 'false');
      };
      const choose = (value:string) => {
        if (matches.some(choice => choice.key === value && choice.disabled)) return;
        close(); apply(value);
      };
      const search = (query: string) => {
        const terms = query.toLocaleLowerCase('de').trim().split(/\s+/);
        matches = choices().filter(choice => {
          const text = (choice.key + ' ' + choice.name + ' ' + (choice.search ?? '')).toLocaleLowerCase('de');
          return terms.every(term => text.includes(term));
        }).slice(0,60);
        active = -1; list.replaceChildren();
        input.removeAttribute('aria-activedescendant'); input.setAttribute('aria-expanded', 'true'); list.hidden = false;
        matches.forEach((choice,index) => {
          const option = el('div', '', choice.name === choice.key ? choice.key : choice.name + ' · ' + choice.key);
          option.id = id + '-o-' + index; option.dataset.value = choice.key;
          option.setAttribute('role','option'); option.setAttribute('aria-selected','false');
          if (choice.disabled) option.setAttribute('aria-disabled','true');
          option.addEventListener('mousedown', event => event.preventDefault());
          option.addEventListener('click', () => choose(choice.key));
          list.append(option);
        });
        if (!matches.length) list.append(el('div', 'empty', 'Keine passenden Einträge'));
      };
      input.addEventListener('focus', () => {
        if (this.restoringFocus) return;
        input.select(); search('');
      });
      input.addEventListener('click', () => { if (list.hidden) search(''); });
      input.addEventListener('input', () => search(input.value));
      input.addEventListener('blur', close);
      input.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
        if (event.key === 'Enter') {
          if (list.hidden) return;
          event.preventDefault();
          if (active >= 0 || matches.length === 1) choose(matches[Math.max(0,active)].key);
          return;
        }
        if (!['ArrowDown','ArrowUp'].includes(event.key)) return;
        event.preventDefault();
        if (list.hidden) search('');
        if (!matches.length) return;
        list.children[active]?.setAttribute('aria-selected','false');
        active = event.key === 'ArrowDown' ? Math.min(matches.length - 1,active + 1) :
          active < 0 ? matches.length - 1 : Math.max(0,active - 1);
        const option = list.children[active];
        option.setAttribute('aria-selected','true'); input.setAttribute('aria-activedescendant',option.id);
        option.scrollIntoView({block:'nearest'});
      });
      row.append(input);
      if (clear && current) {
        const remove = this.action('clear', '×', () => choose(''));
        remove.setAttribute('aria-label', label + ' – Zuordnung entfernen'); row.append(remove);
      }
      wrap.append(caption,row,list);
      return wrap;
    }

    private entityChoice(id: string): Choice {
      const friendly = this.ha?.states[id]?.attributes.friendly_name;
      return {key:id,name:typeof friendly === 'string' ? friendly : id};
    }

    private scope(device: Device, h = this.source): Scope {
      const smoke = device.entities.smoke;
      return {smoke, deviceId:device.registry_id || h?.entities?.[smoke || '']?.device_id || undefined};
    }

    private mergeDetected(device: Device, result: Device['entities']) {
      device.entities = {...result, ...device.entities};
    }

    private dateFirstAssignment(device: Device) {
      if (!device.installation_date && !device.registry_id && !device.availability && !Object.keys(device.entities).length) {
        device.installation_date = todayInstallationDate();
      }
    }

    private selectDevice(device: Device, key: string) {
      const h = this.source;
      const chosen = deviceChoices(h).find(choice => choice.key === key);
      if (!chosen || alreadyAssigned(h,this.c.devices,device,chosen)) return;
      const prior = this.scope(device);
      this.dateFirstAssignment(device);
      const same = (chosen.deviceId && prior.deviceId === chosen.deviceId) ||
        (chosen.smoke && chosen.smoke === prior.smoke);
      if (!same && (Object.keys(device.entities).length || device.availability || device.alarm_query_topic)) {
        if (!window.confirm('Gerät wechseln und die bisherigen Entitätszuordnungen dieses Melders ersetzen?')) return;
        if ((prior.deviceId || prior.smoke) && window.confirm('Wurde der physische Melder ausgetauscht? Installationsdatum auf heute setzen?')) {
          device.installation_date = todayInstallationDate();
        }
        device.entities = {};
        delete device.availability;
        delete device.alarm_query_topic;
      }
      device.registry_id = chosen.deviceId;
      if (!device.name || device.name === 'Rauchmelder') device.name = chosen.name;
      this.mergeDetected(device, discover(h,chosen).entities);
      this.save();
    }

    private addDevice() {
      const id = this.newId();
      this.c.devices.push({id, name:'Rauchmelder', x:50, y:50, entities:{}, group_enabled:true,
        installation_date:todayInstallationDate(),lifetime_years:defaultLifetimeYears});
      this.open.set('devices',true); this.open.set('mapping-' + id,true);
      this.save();
      const field = this.root.querySelector<HTMLElement>('[data-device-id="' + id + '"] [data-picker=device]');
      field?.focus();
    }

    private deviceForm(device: Device, index: number, h: Hass | undefined, groups?:ReadonlyMap<string,string[]>) {
      const node = el('fieldset', 'section-body device'); node.dataset.deviceId = device.id;
      const scope = this.scope(device,h);
      const currentKey = scope.deviceId || scope.smoke || '';
      const reportedName = scope.deviceId && h?.devices?.[scope.deviceId];
      const currentName = reportedName && (reportedName.name_by_user || reportedName.name);
      const devicePicker = this.picker('Gerät suchen', 'device', currentKey, currentName || currentKey,
        () => deviceChoices(this.source).map(choice => {
          const assigned = alreadyAssigned(this.source,this.c.devices,device,choice);
          return {...choice, name:choice.name + (assigned ? ' (bereits zugeordnet)' : ''), search:choice.smoke, disabled:assigned};
        }),
        value => this.selectDevice(device,value), false);
      const name = this.field('Anzeigename', 'name', device.name, v => {
        device.name = v.trim() || 'Rauchmelder'; this.save();
      });
      node.append(el('legend','',device.name),devicePicker,name);
      const maintenance = el('div','grid');
      maintenance.append(
        this.field('Installationsdatum','installation-date',device.installation_date ?? '',value=>{
          if (value && !validInstallationDate(value)) return;
          if (value) device.installation_date = value;
          else delete device.installation_date;
          this.save();
        },'date'),
        this.field('Nutzungsdauer in Jahren','lifetime-years',String(device.lifetime_years ?? defaultLifetimeYears),value=>{
          const years = Number(value);
          if (!validLifetimeYears(years)) return;
          device.lifetime_years = years;
          this.save();
        },[1,Number.MAX_SAFE_INTEGER]),
        el('output','hint','Ablaufdatum · '+lifetimeDisplay(device).text)
      );
      node.append(maintenance,this.action('reset-installation-date','Nach Gerätetausch Installationsdatum auf heute setzen',()=>{
        if (!window.confirm('Installationsdatum dieses Rauchmelders auf heute setzen?')) return;
        device.installation_date = todayInstallationDate();
        this.save();
      }));
      const topicNotice = el('p','hint','Das Topic wird aus der MQTT-Zuordnung ermittelt oder hier ausdrücklich hinterlegt.');
      const topic = this.field('MQTT-Topic für Alarmstatus-Abfrage','alarm_query_topic',device.alarm_query_topic ?? '', value=>{
        if (!value) {
          delete device.alarm_query_topic;
          this.save();
        } else if (!alarmQueryTopic(value)) {
          topicNotice.textContent = 'Ungültiges Topic. Erwartet wird ein einzelnes Geräte-Topic mit /get.';
        } else if (window.confirm('Ist dieses MQTT-Topic eindeutig diesem Rauchmelder zugeordnet?')) {
          device.alarm_query_topic = value;
          this.save();
        }
      });
      const discoverTopic = this.action('alarm-query-topic','Automatisches Topic prüfen',()=>{
        void resolveAlarmQuery(this.ha,device,this.source).then(result=>{
          topicNotice.textContent = [result.topic,result.reason].filter(Boolean).join(' · ');
        }).catch(()=>{topicNotice.textContent='Zuordnung konnte nicht geprüft werden.';});
      });
      node.append(topic,discoverTopic,topicNotice);
      if (alreadyAssigned(h,this.c.devices,device,scope)) {
        node.append(el('p','hint','Doppelte Zuordnung. Wähle für diesen Eintrag einen anderen Melder oder entferne den Eintrag.'));
      }
      const assigned = Object.keys(device.entities).length;
      const detected = discover(h,scope,groups);
      const actions = el('div','tools');
      const move = (offset:number) => {
        const devices = this.c.devices;
        [devices[index],devices[index+offset]] = [devices[index+offset],devices[index]];
        this.save();
      };
      actions.append(
        this.action('rediscover','Fehlende Entitäten erneut erkennen', () => {
          this.mergeDetected(device,discover(this.source,this.scope(device)).entities); this.save();
        }, !currentKey),
        this.action('move-up','Nach oben',()=>move(-1),index===0),
        this.action('move-down','Nach unten',()=>move(1),index===this.c.devices.length-1),
        this.action('remove-device','Melder entfernen',()=>{
          this.c.devices.splice(index,1);
          for (const room of this.c.rooms) if (room.device_id === device.id) delete room.device_id;
          this.advanced.delete(device.id);
          this.save();
        })
      );
      const details = el('details');
      const mapKey = 'mapping-' + device.id;
      details.dataset.mappings = '';
      details.open = this.open.get(mapKey) ?? (index === 0);
      details.addEventListener('toggle', () => { if (details.isConnected) this.open.set(mapKey,details.open); });
      const mappings = el('div','mapping');
      const count = el('p','status',Object.keys(detected.entities).length + '/15 Entitäten eindeutig erkannt');
      count.setAttribute('role','status');
      const all = this.check('Erweiterte Suche in anderen Geräten', 'advanced', this.advanced.has(device.id), enabled => {
        if (enabled) this.advanced.add(device.id); else this.advanced.delete(device.id);
        this.draw();
      });
      const grid = el('div','grid');
      for (const field of profileFields) {
        const id = device.entities[field] || '';
        const label = field === 'smoke' ? 'Rauchentität (Pflichtfeld)' : fields[field];
        const picker = this.picker(label,field,id,id,() => {
          const candidates = fieldCandidates(this.source,field,this.scope(device),this.advanced.has(device.id));
          return candidates.map(item => {
            const choice = this.entityChoice(item);
            const assigned = field === 'smoke' && alreadyAssigned(this.source,this.c.devices,device,{smoke:item});
            return assigned ? {...choice, name:choice.name + ' (bereits zugeordnet)', disabled:true} : choice;
          });
        }, value => {
          if (field === 'smoke' && value && alreadyAssigned(this.source,this.c.devices,device,{smoke:value})) return;
          if (field === 'smoke' && value) this.dateFirstAssignment(device);
          if (value) device.entities[field] = value; else delete device.entities[field];
          if (field === 'smoke' && value && !device.registry_id) {
            const regId = this.source?.entities?.[value]?.device_id;
            if (regId) device.registry_id = regId;
            this.mergeDetected(device, discover(this.source,this.scope(device)).entities);
          }
          this.save();
        });
        const status = id ? (h?.states[id] ? '' : 'Aktuell nicht verfügbar') :
          detected.ambiguous.includes(field) ? 'Mehrdeutig – bitte auswählen' :
          field === 'smoke' ? 'Pflichtzuordnung fehlt' : 'Nicht zugeordnet';
        if (status) picker.append(el('small','hint',status));
        grid.append(picker);
      }
      const availability = device.availability || '';
      grid.append(this.picker('Verfügbarkeit (optional, Ein = erreichbar)','availability',availability,availability,
        () => Object.keys(this.ha?.states || {}).filter(id => entityId(id,'binary_sensor') &&
          (!scope.deviceId || this.advanced.has(device.id) || this.source?.entities?.[id]?.device_id === scope.deviceId))
          .map(id => {
            const choice = this.entityChoice(id);
            return availabilityAssignment(this.source,{...device,availability:id}) === 'missing'
              ? {...choice,name:choice.name + ' (anderes Gerät)',disabled:true} : choice;
          }),
        value => {
          if (value && availabilityAssignment(this.source,{...device,availability:value}) === 'missing') return;
          device.availability = value || undefined;
          this.save();
        }));
      const availabilityCheck = availabilityAssignment(h,device);
      if (availabilityCheck !== 'ok') grid.append(el('small','hint', availabilityCheck === 'missing'
        ? 'Verfügbarkeitsentität gehört zu einem anderen Gerät.'
        : 'Verfügbarkeitsentität und Rauchmelder sind im Register noch nicht gemeinsam bestätigt.'));
      mappings.append(count,all,grid);
      details.append(el('summary','','Entitätszuordnungen (' + assigned + '/15)'),mappings);
      node.append(details,actions);
      return node;
    }

    private numeric(key: 'desktop_width'|'desktop_font'|'desktop_tile_width'|'mobile_font'|'battery_warning'|'max_age_minutes',
                    label:string,min:number,max:number) {
      return this.field(label,key,String(this.c[key]),v=>{ this.c[key] = Number(v); this.save(); },[min,max]);
    }

    private select(label: string, key: string, current: string, options: Choice[], apply: (v:string)=>void) {
      const wrap = el('label','field');
      const dropdown = el('select');
      dropdown.dataset.input=key;
      for (const choice of options) {
        const option = el('option','',choice.name); option.value = choice.key; dropdown.append(option);
      }
      dropdown.value = current;
      dropdown.addEventListener('change',()=>apply(dropdown.value));
      wrap.append(el('span','',label),dropdown);
      return wrap;
    }

    private positions() {
      const preview = el('div','position-preview');
      const img = el('img'); img.alt = 'Positionsvorschau'; img.src = this.c.house_image || assets.house;
      img.referrerPolicy = 'no-referrer';
      img.draggable = false;
      if (!this.c.house_image) { img.width = 1672; img.height = 941; }
      img.addEventListener('error', () => {
        if (this.c.house_image && img.getAttribute('src') === this.c.house_image) {
          img.src = assets.house;
          preview.after(el('p','hint','Eigenes Bild nicht verfügbar. Die Vorschau zeigt das Standardhaus.'));
        }
      });
      preview.append(img);
      const switcher = el('div','tools');
      for (const [mode,label] of [['desktop','Desktop'],['mobile','Handy']]) {
        const control = this.action('position-mode',label,()=>{ this.mobile = mode==='mobile'; this.draw(); });
        control.dataset.positionMode = mode;
        control.setAttribute('aria-pressed',String(this.mobile === (mode==='mobile'))); switcher.append(control);
      }
      const controls = el('div','grid');
      const all = [
        ...this.c.rooms.map(item=>({item,kind:'room'})),
        ...this.c.devices.map(item=>({item,kind:'device'}))
      ];
      let drag: { id: number; pin: HTMLElement; dx: number; dy: number; finish: (commit: boolean) => void } | undefined;
      preview.addEventListener('pointermove', event => {
        if (drag?.id !== event.pointerId) return;
        const rect = preview.getBoundingClientRect();
        const clamp = (percent: number) => Math.min(100, Math.max(0, percent));
        drag.pin.style.left = clamp((event.clientX - rect.left - drag.dx) / rect.width * 100) + '%';
        drag.pin.style.top = clamp((event.clientY - rect.top - drag.dy) / rect.height * 100) + '%';
      });
      const endDrag = (event: PointerEvent, commit: boolean) => {
        if (drag?.id !== event.pointerId) return;
        const { finish } = drag;
        drag = undefined;
        if (preview.hasPointerCapture(event.pointerId)) preview.releasePointerCapture(event.pointerId);
        finish(commit);
      };
      preview.addEventListener('pointerup', event => endDrag(event, true));
      preview.addEventListener('pointercancel', event => endDrag(event, false));
      preview.addEventListener('lostpointercapture', event => {
        if (!event.buttons) endDrag(event, false);
      });
      for (const {item,kind} of all) {
        const keyX = this.mobile ? 'mobile_x' : 'x';
        const keyY = this.mobile ? 'mobile_y' : 'y';
        const x = item[keyX] ?? item.x, y = item[keyY] ?? item.y;
        const pin = this.action('position-pin',item.name,()=>{});
        pin.className = 'pin'; pin.dataset.pinId=item.id; pin.dataset.kind=kind;
        pin.setAttribute('aria-label', (kind === 'room' ? 'Raum ' : 'Melder ') + item.name + ' positionieren');
        pin.style.left = x + '%'; pin.style.top = y + '%';
        if (kind === 'device') {
          const thumbnail = el('img');
          thumbnail.src = assets.ceiling; thumbnail.alt = ''; thumbnail.draggable = false;
          pin.prepend(thumbnail);
        }
        pin.addEventListener('pointerdown', event => {
          if (drag || !event.isPrimary || event.button !== 0) return;
          // Changing focus can commit a form edit and redraw the preview.
          event.preventDefault();
          const rect = preview.getBoundingClientRect();
          drag = {
            id: event.pointerId, pin,
            dx: event.clientX - rect.left - x / 100 * rect.width,
            dy: event.clientY - rect.top - y / 100 * rect.height,
            finish: commit => {
              const nextX = Math.round(parseFloat(pin.style.left) * 10) / 10;
              const nextY = Math.round(parseFloat(pin.style.top) * 10) / 10;
              if (!commit) {
                pin.style.left = x + '%';
                pin.style.top = y + '%';
                return;
              }
              if (nextX === x && nextY === y) return;
              item[keyX] = nextX;
              item[keyY] = nextY;
              this.save();
            }
          };
          preview.setPointerCapture(event.pointerId);
        });
        const row = el('div','coordinates'); row.dataset.positionFor = item.id;
        row.append(el('h4','',(kind==='room'?'Raum · ':'Melder · ') + item.name));
        for (const axis of ['x','y'] as const) {
          const key = axis==='x' ? keyX : keyY;
          const field = this.field(axis.toUpperCase() + ' (%)',key,String(item[key] ?? item[axis]),v=>{
            item[key] = Number(v); this.save();
          },[0,100,0.1]);
          field.querySelector('input')!.dataset.axis=axis; row.append(field);
        }
        pin.addEventListener('click',()=>row.querySelector('input')?.focus());
        preview.append(pin); controls.append(row);
      }
      const rooms = el('div','section-body');
      for (const room of this.c.rooms) {
        const row = el('div','room'); row.dataset.roomId = room.id;
        row.append(this.field('Raumname','room-name',room.name,v=>{room.name=v.trim() || 'Raum';this.save();}),
          this.select('Verknüpfter Melder','room-device',room.device_id || '',[
            {key:'',name:'Raum ohne Melder'}, ...this.c.devices.map(d=>({key:d.id,name:d.name}))
          ],v=>{room.device_id = v || undefined;this.save();}),
          this.action('remove-room','Raum entfernen',()=>{this.c.rooms=this.c.rooms.filter(item=>item.id!==room.id);this.save();}));
        rooms.append(row);
      }
      const standard = standardRooms().filter(room => !this.c.rooms.some(existing =>
        existing.id === room.id || existing.name.trim().toLocaleLowerCase('de') === room.name.toLocaleLowerCase('de')));
      const addStandard = this.action('add-standard-rooms','Standardräume übernehmen',() => {
        this.c.rooms.push(...standard);
        this.save();
      }, !standard.length);
      if (!this.c.house_image) rooms.prepend(addStandard);
      return this.section('positions','Haus und Raumpositionen',
        this.field('Eigenes lokales Hausbild (optional)','house_image',this.c.house_image,v=>{
          if (v.trim() && !localImage(v.trim())) {
            const input=this.root.querySelector<HTMLInputElement>('[data-input=house_image]');
            input?.setCustomValidity('Lokalen Bildpfad unter /local/ oder /api/image/serve/ eingeben.');
            input?.reportValidity();
            input?.addEventListener('input',()=>input.setCustomValidity(''),{once:true});
            return;
          }
          this.c.house_image = localImage(v.trim());this.save();
        }),el('p','hint','Bildpfade unter /local/ können ohne Anmeldung erreichbar sein.'),
        switcher,preview,controls,rooms,this.action('add-room','Raum hinzufügen',()=>{
          this.c.rooms.push({id:this.newId(),name:'Raum',x:50,y:50}); this.save();
        }));
    }

    private makePreview() {
      const preview = document.createElement('rauchmelder-card') as Card;
      this.configurePreview(preview);
      return preview;
    }

    private configurePreview(preview: Card) {
      preview.setConfig({...this.c,controls:false,panel_controls:false,show_alarm_panel:false,alarm_panel:undefined});
      this.applyPreview(preview);
    }

    private applyPreview(preview: Card) {
      preview.setVisualPreview(new Map(this.c.devices.map(device => [device.id,this.previewStates.get(device.id) ?? 'ok'])),
        this.previewPanel || undefined,this.previewAir,this.previewBattery === '' ? undefined : Number(this.previewBattery),
        this.previewRelay,this.previewLifetime);
    }

    private updatePreviews(area: HTMLElement) {
      const preview = area.querySelector<Card>('rauchmelder-card');
      if (preview) this.applyPreview(preview);
      if (this.dialogPreview) this.applyPreview(this.dialogPreview);
      if (this.windowPreview && this.previewWindow && !this.previewWindow.closed) this.applyPreview(this.windowPreview);
    }

    private resetPreview() {
      this.previewStates.clear();
      this.previewGroup = '';
      this.previewPanel = '';
      this.previewBattery = '';
      this.previewLifetime = 'unknown';
      this.previewAir = 'unknown';
      this.previewRelay = 'disabled';
    }

    private closePreviewWindow() {
      const target = this.previewWindow;
      this.previewWindow = undefined;
      this.windowPreview = undefined;
      try {
        target?.close();
      } catch {
        // The browsing context may no longer be accessible to the editor.
      }
    }

    private closeLargePreview() {
      this.closePreviewWindow();
      const dialog = this.previewDialog;
      this.previewDialog = undefined;
      this.dialogPreview = undefined;
      dialog?.close();
      dialog?.remove();
    }

    private renderPreviewWindow() {
      const target = this.previewWindow;
      if (!target || target.closed || target.location.href !== 'about:blank') return false;
      // The separate view is created locally so the live dashboard stays in its own window.
      const doc = target.document;
      if (!doc?.body || !doc.head) return false;
      doc.title = 'Visueller Statustest';
      doc.documentElement.lang = 'de';
      doc.body.style.cssText = 'margin:0;padding:8px;background:#030d14;color:#f1f7fa;color-scheme:dark';
      if (!doc.querySelector('meta[name=viewport]')) {
        const viewport = doc.createElement('meta');
        viewport.name = 'viewport';
        viewport.content = 'width=device-width, initial-scale=1';
        doc.head.append(viewport);
      }
      const preview = this.makePreview();
      const close = doc.createElement('button');
      close.textContent = 'Vorschaufenster schließen';
      close.style.marginBlockEnd = '8px';
      close.addEventListener('click',() => this.closePreviewWindow());
      doc.body.replaceChildren(close,preview);
      this.windowPreview = preview;
      return !target.closed && preview.isConnected;
    }

    private openLargePreview() {
      if (this.previewDialog?.open) return;
      if (!window.matchMedia(mobilePreviewQuery).matches) {
        try {
          if (this.previewWindow && !this.previewWindow.closed && this.windowPreview?.isConnected &&
              this.previewWindow.location.href === 'about:blank') {
            this.previewWindow.focus();
            return;
          }
          this.closePreviewWindow();
          this.previewWindow = window.open('about:blank','_blank','popup,width=1280,height=900') ?? undefined;
          if (this.previewWindow) {
            this.previewWindow.opener = null;
            if (this.renderPreviewWindow()) return;
          }
        } catch {
          // A blocked or inaccessible browsing context falls back to the editor dialog.
        }
      }
      this.closePreviewWindow();

      const dialog = el('dialog','large-preview');
      const toolbar = el('div','preview-toolbar');
      const close = button('×',() => dialog.close());
      close.autofocus = true;
      close.setAttribute('aria-label','Große Vorschau schließen');
      dialog.setAttribute('aria-label','Große Vorschau des visuellen Statustests');
      toolbar.append(el('strong','','VISUELLER TEST – KEIN ECHTER ALARM'),close);
      const content = el('div','preview-scroll');
      const preview = this.makePreview();
      content.append(preview);
      dialog.append(toolbar,content);
      this.previewDialog = dialog;
      this.dialogPreview = preview;
      const expand = () => this.root.querySelector<HTMLButtonElement>('[data-action=expand-preview]');
      const opener = expand();
      const scrollable = new Set<Element>();
      const viewport = this.ownerDocument.scrollingElement;
      if (viewport) scrollable.add(viewport);
      for (let node: Node | null = opener; node; node = node instanceof ShadowRoot ? node.host : node.parentNode) {
        if (node instanceof Element && (node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth)) {
          scrollable.add(node);
        }
      }
      const scroll = [...scrollable].map(node => ({node,top:node.scrollTop,left:node.scrollLeft}));
      dialog.addEventListener('close',() => {
        if (this.previewDialog !== dialog) return;
        this.closeLargePreview();
        expand()?.focus({preventScroll:true});
        for (const {node,top,left} of scroll) node.scrollTo({top,left,behavior:'instant'});
      });
      opener?.focus({preventScroll:true});
      this.root.append(dialog);
      dialog.showModal();
    }

    private visualTest() {
      const area = el('div','section-body visual-test');
      if (!this.previewActive) {
        area.append(el('p','hint','Die Vorschau zeigt simulierte Zustände in einer separaten Kopie der Karte.'),
          this.action('start-preview','Visuellen Test starten', () => {
            this.previewActive = true;
            this.draw();
            this.root.querySelector<HTMLElement>('[data-action=stop-preview]')?.focus();
          }, !this.c.devices.length));
        return area;
      }

      const banner = el('strong','preview-warning','VISUELLER TEST – KEIN ECHTER ALARM');
      const options: Status[] = ['ok','pre','smoke','fire','burglar','test','battery','silenced','offline','unknown'];
      area.addEventListener('focusout',() => {
        if (!this.pendingRegistryDraw) return;
        // Let the browser finish moving focus before a deferred registry redraw.
        setTimeout(() => {
          if (area.isConnected && this.pendingRegistryDraw && !this.previewSelectFocused()) this.refreshRegistryEditor();
        },0);
      });
      const deviceSelectors = new Map<string,HTMLSelectElement>();
      const group = this.select('Zustand auf alle anwenden','preview-all',this.previewGroup,[
        {key:'',name:'Zustand auswählen'}, ...options.map(state=>({key:state,name:previewLabel(state)}))
      ], value => {
        if (!options.includes(value as Status)) return;
        this.previewGroup = value;
        for (const [id, dropdown] of deviceSelectors) {
          this.previewStates.set(id,value as Status);
          dropdown.value = value;
        }
        this.updatePreviews(area);
      });
      const selectors = el('div','grid');
      for (const device of this.c.devices) {
        const field = this.select(device.name,'preview-' + device.id,this.previewStates.get(device.id) ?? 'ok',
          options.map(state=>({key:state,name:previewLabel(state)})), value => {
            this.previewStates.set(device.id,value as Status);
            if (this.previewGroup && this.previewGroup !== value) {
              this.previewGroup = '';
              group.querySelector('select')!.value = '';
            }
            this.updatePreviews(area);
          });
        deviceSelectors.set(device.id,field.querySelector('select')!);
        selectors.append(field);
      }
      const panel = this.select('Alarmanlage simulieren','preview-panel',this.previewPanel,[
        {key:'',name:'Ausgeblendet'},
        ...['disarmed','armed_away','armed_home','armed_night','pending','arming','triggered','unavailable','unknown']
          .map(state=>({key:state,name:panelNames[state]}))
      ], state => { this.previewPanel = state; this.updatePreviews(area); });
      const air = this.select('Luftreinheit simulieren','preview-air',this.previewAir,
        Object.entries(airGrades).map(([key,name])=>({key,name})), value => {
          if (!Object.hasOwn(airGrades,value)) return;
          this.previewAir = value as AirGrade;
          this.updatePreviews(area);
        });
      const battery = this.select('Batteriestand simulieren','preview-battery',this.previewBattery,
        [{key:'',name:'Unbekannt'},...previewBatteries.map(key=>({key,name:key+' %'}))], value => {
          this.previewBattery = value;
          this.updatePreviews(area);
        });
      const lifetime = this.select('Nutzungsdauer simulieren','preview-lifetime',this.previewLifetime,
        Object.entries(lifetimeLabels).map(([key,name])=>({key,name})),value=>{
          if (!Object.hasOwn(lifetimeLabels,value)) return;
          this.previewLifetime = value as LifetimeGrade;
          this.updatePreviews(area);
        });
      const relay = this.select('Alarmvernetzung simulieren','preview-relay',this.previewRelay,
        relayExamples.map(key=>({key,name:relayExampleLabel(key)})), value=>{
          this.previewRelay = value as RelayExample;
          this.updatePreviews(area);
        });
      const tools = el('div','tools');
      tools.append(
        this.action('expand-preview','Große Vorschau öffnen', () => this.openLargePreview()),
        this.action('reset-preview','Testzustände zurücksetzen', () => {
          this.resetPreview();
          this.draw();
        }),
        this.action('stop-preview','Visuellen Test beenden', () => {
          this.resetPreview();
          this.previewActive = false;
          this.closeLargePreview();
          this.draw();
          this.root.querySelector<HTMLElement>('[data-action=start-preview]')?.focus();
        })
      );
      const frame = el('div','preview-frame');
      const preview = this.makePreview();
      frame.append(preview);
      area.append(banner,group,selectors,panel,air,battery,lifetime,relay,tools,frame);
      return area;
    }

    private draw() {
      if (!this.isConnected) return;
      this.pendingRegistryDraw = false;
      const active = this.root.activeElement as HTMLElement | null;
      const focusControls = 'input,button,select,summary';
      const focusIndex = active ? Array.from(this.root.querySelectorAll(focusControls)).indexOf(active) : -1;
      const form = el('div','form');
      const h = this.source;
      const groups = this.c.devices.length > 1 ? stateEntitiesByDevice(h) : undefined;
      const devices = this.section('devices','Rauchmelder',
        this.action('add-device','Rauchmelder hinzufügen',()=>this.addDevice()),
        ...this.c.devices.map((device,index)=>this.deviceForm(device,index,h,groups)));
      const general = this.section('general','Allgemein',
        this.field('Titel','title',this.c.title,v=>{this.c.title=v;this.save();}),
        this.check('Statusanimationen anzeigen','animations',this.c.animations,v=>{this.c.animations=v;this.save();}),
        this.check('Luftqualitätsbewertung','air_quality_rating',this.c.air_quality_rating,v=>{
          this.c.air_quality_rating=v;this.save();
        }));
      const desktop = this.section('desktop','Darstellung Desktop',
        this.numeric('desktop_width','Maximale Breite (px)',900,3200),
        this.numeric('desktop_font','Schriftgröße (%)',80,150),
        this.numeric('desktop_tile_width','Kachelbreite (px)',160,320));
      const mobile = this.section('mobile','Darstellung Handy',
        this.numeric('mobile_font','Schriftgröße (%)',80,150),
        this.select('Kachelspalten','mobile_columns',String(this.c.mobile_columns),
          [{key:'1',name:'Eine Spalte'},{key:'2',name:'Zwei Spalten'}],v=>{
            this.c.mobile_columns=v==='2'?2:1; this.save();
          }),
        this.check('Kompakte Gerätekacheln','mobile_compact',this.c.mobile_compact,v=>{this.c.mobile_compact=v;this.save();}));
      const thresholds = this.section('warnings','Warnschwellen und Erreichbarkeit',
        this.numeric('battery_warning','Batteriewarnung bis (%)',0,100),
        this.numeric('max_age_minutes','Maximalalter der letzten Meldung in Minuten (0 = aus)',0,10080));
      const visual = this.section('visual-test','Visueller Statustest',this.visualTest());
      const panel = this.c.alarm_panel || '';
      const alarm = this.section('alarm','Alarm und Sirene',
        this.check('Manuelle Sirenenbefehle erlauben','controls',this.c.controls,v=>{this.c.controls=v;this.save();}),
        this.picker('Alarmzentrale (optional)','alarm_panel',panel,panel,()=>
          Object.keys(this.ha?.states || {}).filter(id=>entityId(id,'alarm_control_panel')).map(id=>this.entityChoice(id)),
          v=>{this.c.alarm_panel=v || undefined;this.save();}),
        this.check('Alarmanlagenbereich anzeigen','show_alarm_panel',this.c.show_alarm_panel,
          v=>{this.c.show_alarm_panel=v;this.save();}),
        this.check('Bedienung der Alarmzentrale über Home Assistant erlauben','panel_controls',this.c.panel_controls,
          v=>{this.c.panel_controls=v;this.save();}),
        ...this.c.devices.map(device=>this.check(device.name + ' in Sammelbefehle einbeziehen','group-enabled',
          device.group_enabled !== false,v=>{device.group_enabled=v;this.save();})));
      const notifications = this.section('notifications','HA-Benachrichtigungen',
        this.check('Benachrichtigungsstatus auf dieser Karte anzeigen','show_notifications',this.c.show_notifications,
          value=>{this.c.show_notifications=value;this.save();}),this.notificationsEditor.mount());
      const relay = this.section('relay','Automatische Alarmvernetzung',
        this.check('Vernetzungsstatus auf dieser Karte anzeigen','show_relay',this.c.show_relay,
          value=>{this.c.show_relay=value;this.save();}),this.relayEditor.mount());
      form.append(devices,general,desktop,mobile,this.positions(),thresholds,alarm,notifications,relay,visual);
      const previousForm = this.root.querySelector('.form');
      if (previousForm) previousForm.replaceWith(form);
      else {
        const style = el('style');
        style.textContent = editorCss;
        this.root.prepend(style,form);
      }
      if (this.dialogPreview) this.configurePreview(this.dialogPreview);
      if (this.windowPreview && this.previewWindow && !this.previewWindow.closed) this.configurePreview(this.windowPreview);
      const next = this.root.querySelectorAll<HTMLElement>(focusControls)[focusIndex];
      if (active && !active.isConnected && next && next.tagName === active.tagName &&
          next.dataset.input === active.dataset.input && next.dataset.picker === active.dataset.picker &&
          next.dataset.action === active.dataset.action) {
        this.restoringFocus=true;
        next.focus({preventScroll:true});
        this.restoringFocus=false;
      }
    }
  }
}
