import assert from 'node:assert/strict';

// A standalone HA-shaped fixture. All device membership and states are synthetic.
function mountEditor() {
  const host = document.querySelector('#fixture');
  host.replaceChildren();
  host.style.width = '100%';
  const editor = document.createElement('rauchmelder-card-editor');
  const root = editor.shadowRoot;
  const builtIn = {
    binary_sensor: ['smoke'],
    select: ['alarm', 'sensitivity'],
    sensor: ['aqi', 'battery', 'eco2', 'humidity', 'illuminance', 'last_seen', 'linkquality', 'siren_state', 'temperature'],
    switch: ['heartbeat', 'pre_alarm', 'self_test']
  };
  const hass = {
    states: {}, entities: {}, devices: {},
    callService() { throw new Error('The editor must not send service commands'); }
  };
  const device = (id, name) => {
    hass.devices[id] = { id, name, name_by_user: name };
  };
  const entity = (deviceId, id, field, attributes = {}) => {
    hass.entities[id] = {
      device_id: deviceId, entity_id: id, platform: 'mqtt',
      unique_id: deviceId + '_' + field, translation_key: field,
      original_name: field
    };
    hass.states[id] = { entity_id: id, state: field === 'alarm' ? 'unknown' : 'off', attributes: { friendly_name: id, ...attributes } };
  };
  device('demo-reg-full', 'Demo vollständiges Gerät');
  device('demo-reg-partial', 'Demo Teilprofil');
  for (const [domain, fields] of Object.entries(builtIn)) {
    for (const field of fields) {
      const attrs = field === 'smoke' ? { device_class: 'smoke' }
        : field === 'alarm' ? { options: ['stop', 'fire', 'pre_alarm', 'burglar'] } : {};
      const full = field === 'temperature' ? 'sensor.demo_renamed_reading' : domain + '.demo_full_' + field;
      entity('demo-reg-full', full, field, attrs);
      if (field !== 'eco2') entity('demo-reg-partial', domain + '.demo_partial_' + field, field, attrs);
    }
  }
  entity('demo-reg-partial', 'sensor.demo_partial_second_temperature', 'temperature');
  entity('demo-reg-full', 'sensor.demo_manual_value', 'other', { friendly_name: 'Demo Ersatzmessung' });
  for (let i = 0; i < 640; i++) {
    const id = 'demo-unrelated-' + i;
    device(id, 'Demo Fremdgerät ' + i);
    entity(id, 'sensor.demo_unrelated_' + i + '_temperature', 'temperature');
  }
  let config = {
    type: 'custom:rauchmelder-card',
    devices: [{
      id: 'demo-existing', name: 'Demo Bestand', x: 24, y: 38,
      entities: { smoke: 'binary_sensor.demo_existing_smoke' }
    }]
  };
  let edits = 0;
  host.addEventListener('config-changed', event => {
    if (!event.bubbles || !event.composed) throw new Error('config-changed must bubble and cross shadow roots');
    config = structuredClone(event.detail.config);
    edits++;
  });
  editor.setConfig(config);
  editor.hass = hass;
  host.append(editor);

  function get(selector, parent = root) {
    const node = parent.querySelector(selector);
    if (!node) throw new Error('Editor control missing: ' + selector);
    const parents = [];
    for (let p = node.parentElement; p; p = p.parentElement) {
      if (p.tagName === 'DETAILS' && !p.open) parents.unshift(p);
    }
    for (const p of parents) p.querySelector('summary')?.click();
    return node;
  }
  const item = id => get('[data-device-id="' + CSS.escape(id) + '"]');
  const action = (name, parent) => get('[data-action="' + name + '"]', parent).click();
  const fill = (input, value) => {
    input.focus();
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  function search(parent, name, text) {
    const input = get('input[role=combobox][data-picker="' + name + '"]', parent);
    input.focus();
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const list = root.getElementById(input.getAttribute('aria-controls'));
    if (!list) throw new Error('Missing associated combobox results');
    const options = [...list.querySelectorAll('[role=option]')];
    return { input, options };
  }
  function choose(parent, name, text) {
    const { input, options } = search(parent, name, text);
    if (options.length !== 1) throw new Error('Expected one picker result for ' + name + ', found ' + options.length);
    for (const key of ['ArrowDown', 'Enter']) {
      input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    }
  }

  window.editorTest = {
    editor, root, hass, get, item, action, fill, search, choose,
    get config() { return config; },
    get edits() { return edits; }
  };
}

export async function testEditor(page) {
  await page.viewport(1024, 800);
  await page.evaluate(mountEditor);
  const setup = await page.evaluate(() => {
    const t = window.editorTest;
    const clock=Date.now;
    try {
      Date.now=()=>new Date(2026,11,4,0,1).getTime();
      t.action('add-device');
    } finally { Date.now=clock; }
    const added = t.config.devices.at(-1);
    t.fullId = added.id;
    const existing = t.config.devices[0];
    const { options } = t.search(t.item(added.id), 'device', 'demo-reg-full');
    const canFindById = options.length === 1;
    t.choose(t.item(added.id), 'device', 'vollständiges Gerät');
    const selected = t.config.devices.find(d => d.id === added.id);
    return {
      canFindById, id: existing.id, name: existing.name, position: [existing.x, existing.y],
      smoke: existing.entities.smoke, stable: selected.id === added.id,
      total: Object.keys(selected.entities).length, registry: selected.registry_id,
      renamed: selected.entities.temperature, reports: t.item(added.id).textContent,
      installation:selected.installation_date,lifetime:selected.lifetime_years,
      legacyDate:existing.installation_date,legacyLifetime:existing.lifetime_years
    };
  });
  assert.ok(setup.canFindById && setup.stable, 'Device ID search and stable configured ID');
  assert.equal(setup.id, 'demo-existing');
  assert.equal(setup.name, 'Demo Bestand');
  assert.equal(setup.smoke, 'binary_sensor.demo_existing_smoke');
  assert.deepEqual(setup.position, [24, 38]);
  assert.equal(setup.total, 15);
  assert.equal(setup.registry, 'demo-reg-full');
  assert.equal(setup.renamed, 'sensor.demo_renamed_reading');
  assert.match(setup.reports, /15\s*\/\s*15/);
  assert.equal(setup.installation,'2026-12-04');
  assert.equal(setup.lifetime,10);
  assert.equal(setup.legacyDate,undefined);
  assert.equal(setup.legacyLifetime,10);

  const corrected = await page.evaluate(() => {
    const t = window.editorTest;
    const item = () => t.item(t.fullId);
    const unrelated = t.search(item(), 'temperature', 'demo_unrelated_500').options.length;
    t.choose(item(), 'temperature', 'Ersatzmessung');
    t.action('rediscover', item());
    t.fill(t.get('[data-input=name]', item()), 'Demo Testmelder');
    t.editor.setConfig(structuredClone(t.config));
    const saved = t.config.devices.find(d => d.id === t.fullId);
    const advanced = t.get('[data-action=advanced]', item());
    advanced.click();
    const broad = t.search(item(), 'temperature', 'demo_unrelated_500').options.length;
    return { unrelated, broad, name: saved.name, entity: saved.entities.temperature };
  });
  assert.equal(corrected.unrelated, 0, 'Default scope excludes foreign devices');
  assert.equal(corrected.broad, 1, 'Explicitly expanded search can find a foreign sensor');
  assert.equal(corrected.entity, 'sensor.demo_manual_value', 'Manual mapping survives rediscovery');
  assert.equal(corrected.name, 'Demo Testmelder');

  const partial = await page.evaluate(() => {
    const t = window.editorTest;
    t.action('add-device');
    const id = t.config.devices.at(-1).id;
    t.choose(t.item(id), 'device', 'Teilprofil');
    const mapped = t.config.devices.find(d => d.id === id);
    const warnings = t.item(id).textContent;
    t.action('move-up', t.item(id));
    const order = t.config.devices.map(d => d.id);
    t.action('remove-device', t.item(id));
    return { id, full: t.fullId, warnings, temperature: mapped.entities.temperature ?? null,
      eco2: mapped.entities.eco2 ?? null, order, kept: t.config.devices.map(d => d.id) };
  });
  assert.equal(partial.temperature, null, 'Ambiguous temperature is left for selection');
  assert.equal(partial.eco2, null, 'Missing field remains unset');
  assert.match(partial.warnings, /mehrdeutig/i);
  assert.deepEqual(partial.order, ['demo-existing', partial.id, partial.full]);
  assert.deepEqual(partial.kept, ['demo-existing', partial.full]);

  const drag = await page.evaluate(async () => {
    const t = window.editorTest;
    t.action('add-room');
    t.roomId = t.config.rooms.at(-1).id;
    const roomField = t.get('[data-position-for="' + t.roomId + '"]');
    t.fill(t.get('[data-axis=x]', roomField), '35');
    t.fill(t.get('[data-axis=y]', t.get('[data-position-for="' + t.roomId + '"]')), '30');
    const room = t.config.rooms.find(r => r.id === t.roomId);
    const pin = t.get('[data-pin-id="' + t.roomId + '"]');
    pin.scrollIntoView({ block: 'center' });
    await new Promise(resolve => requestAnimationFrame(resolve));
    const rect = pin.getBoundingClientRect();
    const img = t.get('.position-preview > img');
    await img.decode();
    return { start: [rect.left + rect.width / 2, rect.top + rect.height / 2], room: [room.x, room.y],
      natural: [img.naturalWidth, img.naturalHeight] };
  });
  assert.deepEqual(drag.room, [35, 30]);
  assert.deepEqual(drag.natural, [1672, 941], 'Built-in preview is the full house cutaway');
  const [x, y] = drag.start;
  await page.mouse('mousePressed', { x, y, button: 'left', buttons: 1, clickCount: 1 });
  await page.mouse('mouseMoved', { x: x + 45, y: y + 25, buttons: 1 });
  await page.mouse('mouseReleased', { x: x + 45, y: y + 25, button: 'left', clickCount: 1 });
  await page.idle();

  const placement = await page.evaluate(() => {
    const t = window.editorTest;
    const room = () => t.config.rooms.find(r => r.id === t.roomId);
    const desktop = [room().x, room().y];
    t.get('[data-position-mode=mobile]').click();
    const form = t.get('[data-position-for="' + t.roomId + '"]');
    t.fill(t.get('[data-axis=x]', form), '73');
    t.editor.setConfig(structuredClone(t.config));
    return { desktop, retained: [room().x, room().y], mobile: room().mobile_x,
      devices: t.config.devices.length, mapped: t.config.devices.find(d => d.id === t.fullId).entities.temperature,
      roomHasNoDetector: !room().device_id, edits: t.edits };
  });
  assert.ok(placement.desktop[0] > 35 && placement.desktop[1] > 30, 'Actual pointer drag moves the room overlay');
  assert.deepEqual(placement.retained, placement.desktop);
  assert.equal(placement.mobile, 73);
  assert.equal(placement.devices, 2);
  assert.ok(placement.roomHasNoDetector);
  assert.equal(placement.mapped, 'sensor.demo_manual_value');
  assert.ok(placement.edits > 8);
  await page.viewport(390, 844);
  await page.idle();
  const narrow = await page.evaluate(() => {
    const t = window.editorTest;
    const { input, options } = t.search(t.item(t.fullId), 'temperature', 'Ersatzmessung');
    t.editor.setConfig(structuredClone(t.config));
    const focused = t.root.activeElement === input;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return {
      focused, found: options.length, closed: input.getAttribute('aria-expanded') === 'false',
      width: t.editor.clientWidth, content: t.editor.scrollWidth
    };
  });
  assert.ok(narrow.focused && narrow.closed, 'Parent configuration echo keeps keyboard focus and Escape dismisses search');
  assert.equal(narrow.found, 1);
  assert.ok(narrow.width <= 390 && narrow.content <= narrow.width + 1, 'Editor fits a narrow dashboard');
  const standard = await page.evaluate(() => {
    const t = window.editorTest;
    const editWith = config => {
      t.editor.setConfig(config);
      t.fill(t.get('[data-input=title]'), 'Demokarte');
    };
    const defaults = customElements.get('rauchmelder-card').getStubConfig();
    const existing = {id:'demo-custom-room',name:'Schlafzimmer',x:31,y:32,mobile_x:43,mobile_y:44};
    editWith({...t.config,rooms:[existing]});
    const before = structuredClone(t.config.rooms);
    t.action('add-standard-rooms');
    const imported = structuredClone(t.config.rooms);
    const finished = t.get('[data-action=add-standard-rooms]').disabled;
    editWith({...t.config,rooms:[]});
    const emptied = t.config.rooms.length;
    editWith({...t.config,house_image:'/local/demo.webp'});
    const custom = !t.root.querySelector('[data-action=add-standard-rooms]');
    return {defaults,before,imported,finished,emptied,custom};
  });
  assert.equal(standard.defaults.devices.length,0);
  assert.equal(standard.defaults.rooms.length,9);
  assert.equal(standard.before.length,1);
  assert.equal(standard.imported.length,9);
  assert.deepEqual(standard.imported[0],standard.before[0],'existing room and positions stay intact');
  assert.ok(standard.finished && standard.emptied===0 && standard.custom,'explicit template for the built-in house only');
  const airPreference = await page.evaluate(() => {
    const t = window.editorTest;
    const check = () => t.get('[data-action=air_quality_rating]');
    const defaultOn = check().checked;
    check().click();
    const saved = structuredClone(t.config);
    t.editor.setConfig({...saved,air_quality_rating:true});
    t.editor.setConfig(saved);
    const restoredOff = !check().checked;
    check().click();
    return {defaultOn,saved:saved.air_quality_rating,restoredOff,reEnabled:t.config.air_quality_rating};
  });
  assert.deepEqual(airPreference,{defaultOn:true,saved:false,restoredOff:true,reEnabled:true});
  const maintenance=await page.evaluate(()=>{
    const t=window.editorTest;
    const id=t.config.devices[0].id;
    const field=key=>t.get('[data-input='+key+']',t.item(id));
    const dateType=field('installation-date').type;
    t.fill(field('installation-date'),'2024-02-29');
    t.fill(field('lifetime-years'),'4');
    const expiry=t.item(id).querySelector('output').textContent;
    const edits=t.edits;
    field('lifetime-years').value='2.5';
    field('lifetime-years').dispatchEvent(new Event('change'));
    const rejected=t.edits===edits;
    t.editor.setConfig(structuredClone(t.config));
    t.fill(field('name'),'Demomelder Wartung');
    const after=t.config.devices.find(device=>device.id===id);
    const confirm=window.confirm, clock=Date.now;
    try {
      window.confirm=()=>true;
      Date.now=()=>new Date(2026,11,5,0,1).getTime();
      t.action('reset-installation-date',t.item(id));
    } finally {window.confirm=confirm;Date.now=clock;}
    const reset=t.config.devices.find(device=>device.id===id);
    return {dateType,expiry,rejected,edited:after.installation_date,years:after.lifetime_years,
      reset:reset.installation_date,resetYears:reset.lifetime_years};
  });
  assert.deepEqual(maintenance,{dateType:'date',expiry:'Ablaufdatum · 29.02.2028',rejected:true,
    edited:'2024-02-29',years:4,reset:'2026-12-05',resetYears:4});
  const notifications = await page.evaluate(async () => {
    const t=window.editorTest, hass=t.hass;
    const addDevice=(device,name,index)=>{
      hass.devices[device]={id:device,name,name_by_user:name};
      const entities={};
      for(const [field,domain] of [['smoke','binary_sensor'],['siren_state','sensor'],['alarm','select']]) {
        const id=domain+'.'+device.replaceAll('-','_')+'_'+field;
        hass.entities[id]={device_id:device,entity_id:id,platform:'mqtt',unique_id:device+'_'+field,
          translation_key:field,original_name:field};
        hass.states[id]={entity_id:id,state:field==='alarm'?'unknown':'off',attributes:{friendly_name:name}};
        entities[field]=id;
      }
      return {id:'notification-device-'+index,name,x:20+index*20,y:30,entities};
    };
    t.config.devices=[addDevice('demo-notify-a','Demo Melder A',0),addDevice('demo-notify-b','Demo Melder B',1)];
    t.config.alarm_panel='alarm_control_panel.demo_panel';
    const source=t.config.devices[1].entities;
    let snapshot={revision:'notify-r1',status:'active',config:{enabled:true,rules:[
      {id:'notify-rule-b',event:'pre_alarm',source:{device:'demo-notify-b',smoke:source.smoke,
        siren:source.siren_state,alarm:source.alarm},enabled:true}
    ]}};
    const receivers=[];
    let subscriptions=0;
    const requests=[];
    hass.user={is_admin:true};
    hass.connected=true;
    hass.connection={
      connected:true,
      async subscribeMessage(receive,message) {
        if(message.type!=='rauchmelder_backend/notifications/subscribe') throw new Error('Unexpected subscription');
        subscriptions++;
        receivers.push(receive);
        receive(structuredClone(snapshot));
        return ()=>{};
      }
    };
    hass.callWS=async request=>{
      requests.push(structuredClone(request));
      return {revision:'notify-r2',status:'active',config:structuredClone(request.config)};
    };
    t.editor.setConfig(structuredClone(t.config));
    t.editor.hass=hass;
    await new Promise(resolve=>setTimeout(resolve,0));
    const section=t.root.querySelector('[data-section=notifications]');
    section.querySelector('summary').click();
    const groupForEvent=event=>[...section.querySelectorAll('fieldset')]
      .find(fieldset=>fieldset.querySelector('select')?.value===event);
    const sourceCheckbox=(fieldset,name)=>[...fieldset.querySelectorAll('label.check')]
      .find(label=>label.textContent.trim()===name)?.querySelector('input[type=checkbox]');
    const preAlarmGroup=groupForEvent('pre_alarm');
    const preAlarmBefore=sourceCheckbox(preAlarmGroup,'Demo Melder B').checked;
    const addRule=[...section.querySelectorAll('button')]
      .find(button=>button.textContent==='Neue Benachrichtigungsregel');
    addRule.click();
    let smokeGroup=groupForEvent('smoke');
    const smokeASelected=sourceCheckbox(smokeGroup,'Demo Melder A').checked;
    const smokeBCheckbox=sourceCheckbox(smokeGroup,'Demo Melder B');
    const smokeBInitiallySelected=smokeBCheckbox.checked;
    smokeBCheckbox.click();
    smokeGroup=groupForEvent('smoke');
    const enableRule=[...smokeGroup.querySelectorAll('label.check')]
      .find(label=>label.textContent.trim()==='Regel aktivieren')?.querySelector('input');
    enableRule.click();
    const selectedSmokeSources=[...groupForEvent('smoke').querySelectorAll('label.check')]
      .filter(label=>label.textContent.trim()!=='Regel aktivieren'&&label.querySelector('input[type=checkbox]')?.checked)
      .map(label=>label.textContent.trim()).sort();
    const save=[...section.querySelectorAll('button')].find(button=>button.textContent==='Benachrichtigungen speichern');
    save.click();
    await new Promise(resolve=>setTimeout(resolve,0));
    const request=requests.find(item=>item.type==='rauchmelder_backend/notifications/save');
    const activeSourceRules=(request?.config?.rules||[]).filter(rule=>
      rule.source?.device==='demo-notify-b'&&rule.enabled);
    const activeSmokeSources=(request?.config?.rules||[]).filter(rule=>
      rule.event==='smoke'&&rule.enabled).map(rule=>rule.source?.device).sort();
    const submitted={revision:request?.revision,events:activeSourceRules.map(rule=>rule.event).sort(),
      sources:[...new Set(activeSourceRules.map(rule=>rule.source?.device))].sort(),
      preAlarmBefore,smokeASelected,smokeBInitiallySelected,selectedSmokeSources,activeSmokeSources}; 
    const notificationSaveCount=requests.filter(item=>item.type==='rauchmelder_backend/notifications/save').length;
    snapshot={revision:'notify-r3',status:'active',config:{enabled:true,rules:[
      {id:'notify-rule-b',event:'pre_alarm',source:{device:'demo-notify-b',...source},enabled:true}
    ]}};
    receivers.at(-1)(structuredClone(snapshot));
    const staleSave=[...section.querySelectorAll('button')].find(button=>button.textContent==='Benachrichtigungen speichern');
    const staleDisabled=staleSave.disabled;
    const reload=[...section.querySelectorAll('button')].find(button=>button.textContent==='Konfiguration neu laden');
    reload.click();
    hass.connection.connected=false;
    t.editor.hass=hass;
    hass.connection.connected=true;
    t.editor.hass=hass;
    await new Promise(resolve=>setTimeout(resolve,0));
    return {submitted,staleDisabled,subscriptions,notificationSaveCount};
  });
  assert.equal(notifications.submitted.preAlarmBefore,true,
    'The existing pre-alarm source must remain selected');
  assert.equal(notifications.submitted.smokeASelected,true,
    'A newly created smoke rule must retain its initially selected source');
  assert.equal(notifications.submitted.smokeBInitiallySelected,false,
    'An additional source must start unchecked');
  assert.deepEqual(notifications.submitted.selectedSmokeSources,['Demo Melder A','Demo Melder B'],
    'Multiple source detectors must be selectable with checkboxes inside one event rule');
  assert.deepEqual(notifications.submitted.activeSmokeSources,['demo-notify-a','demo-notify-b'],
    'Enabling one event rule must enable all selected sources for that event');
  assert.deepEqual(notifications.submitted,{revision:'notify-r1',
    events:['pre_alarm','smoke'],sources:['demo-notify-b'],
    preAlarmBefore:true,smokeASelected:true,smokeBInitiallySelected:false,
    selectedSmokeSources:['Demo Melder A','Demo Melder B'],activeSmokeSources:['demo-notify-a','demo-notify-b']},
    'Creating a smoke rule with two source checkboxes must leave the pre-alarm rule independent');
  assert.equal(notifications.staleDisabled,true,
    'A newer server revision must disable saving an older notification draft');
  assert.equal(notifications.notificationSaveCount,1,'Exactly one notification save request must be sent');
  assert.equal(notifications.subscriptions,2,
    'The notification editor must reconnect when the same HA connection object reconnects');

  await page.evaluate(() => {
    window.editorTest.editor.remove();
    delete window.editorTest;
  });
  console.log('Editor: device search, registry recognition, ambiguous and missing fields, manual corrections, order, positions and drag-and-drop passed.');
}
