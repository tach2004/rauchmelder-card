// Synthetic Home Assistant data shared by Chromium acceptance tests and the README preview.
const host = document.querySelector('#fixture');
const positions = [
  ['Wohnbereich', 26, 48, 26, 63],
  ['Küche', 74, 48, 74, 63],
  ['Werkstatt', 26, 76, 26, 88],
  ['Lager', 76, 23, 76, 36],
  ['Atelier', 26, 23, 26, 36],
  ['Flur', 51, 48, 51, 63],
  ['Hauswirtschaft', 75, 76, 75, 88],
];

function fixture(count = 4) {
  const hass = {
    states: {}, devices: {}, entities: {}, calls: [],
    async callService(domain, service, data) { this.calls.push({domain, service, data}); },
  };
  const devices = [];
  const rooms = [];
  for (let index = 0; index < count; index++) {
    const [name, x, y, labelX, labelY] = positions[index % positions.length];
    const id = 'demo_' + (index + 1);
    const deviceId = 'demo-device-' + (index + 1);
    const reported = new Date(Date.now() - 60000 * (8 + index)).toISOString();
    const airIndex = [24,75,180,38][index % 4];
    const profile = {
      smoke: ['binary_sensor', 'off', {device_class: 'smoke'}],
      alarm: ['select', 'unknown', {options: ['stop', 'pre_alarm', 'fire', 'burglar']}],
      sensitivity: ['select', 'medium', {options: ['low', 'medium', 'high']}],
      aqi: ['sensor', String(airIndex), {device_class: 'aqi'}],
      battery: ['sensor', String(97 - index * 3), {unit_of_measurement: '%', device_class: 'battery'}],
      eco2: ['sensor', String(airIndex * 10 + 500), {unit_of_measurement: 'ppm'}],
      humidity: ['sensor', String(45 + index), {unit_of_measurement: '%', device_class: 'humidity'}],
      illuminance: ['sensor', String(70 + index * 12), {unit_of_measurement: 'lx', device_class: 'illuminance'}],
      last_seen: ['sensor', reported, {device_class: 'timestamp'}],
      linkquality: ['sensor', String(132 - index * 5), {unit_of_measurement: 'LQI'}],
      siren_state: ['sensor', 'clear', {}],
      temperature: ['sensor', (21.6 - index * 0.4).toFixed(1), {unit_of_measurement: '°C', device_class: 'temperature'}],
      heartbeat: ['switch', 'on', {}],
      pre_alarm: ['switch', 'on', {}],
      self_test: ['switch', 'off', {}]
    };
    const entities = {};
    hass.devices[deviceId] = {id: deviceId, name: 'Demomelder ' + (index + 1), name_by_user: name, model_id:'8750001213', manufacturer:'Bosch'};
    for (const [field, [domain, state, attributes]] of Object.entries(profile)) {
      const entity = domain + '.' + id + '_' + field;
      entities[field] = entity;
      hass.entities[entity] = {entity_id: entity, device_id: deviceId, unique_id: id + '_' + field, platform: 'mqtt'};
      hass.states[entity] = {entity_id: entity, state, attributes: {...attributes, friendly_name: name + ' ' + field}, last_updated: reported};
    }
    devices.push({id, registry_id: deviceId, name, x, y, entities, mobile_x: x + 1, mobile_y: y});
    rooms.push({id: 'room-' + id, name, x: labelX, y: labelY, mobile_x: labelX, mobile_y: labelY, device_id: id});
  }
  if (count === 4) {
    for (const [name,x,y] of [['Ruheraum',26,36],['Technik',51,36],['Diele',51,63],['Treppe',51,88],['Wäsche',75,88]]) {
      rooms.push({id:'room-' + rooms.length, name, x, y});
    }
  }
  return {config: {type: 'custom:rauchmelder-card', devices, rooms}, hass};
}

function mountCard(count = 4, overrides = {}) {
  const {hass, config} = fixture(count);
  Object.assign(config, overrides);
  const card = document.createElement('rauchmelder-card');
  card.setConfig(config);
  card.hass = hass;
  host.replaceChildren(card);
  const mounted = {card, hass, config};
  window.demo.current = mounted;
  return mounted;
}

window.demo = {host, fixture, mountCard};
