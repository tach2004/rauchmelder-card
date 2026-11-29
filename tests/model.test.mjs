import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const context=vm.createContext({HTMLElement:class {},window:{},customElements:{get(){return false;},define(){}},Date,console});
vm.runInContext(readFileSync(new URL('../dist/rauchmelder-card.js',import.meta.url),'utf8'),context);
const M=context.Rauchmelder;
const state=(state,attributes={},last_updated=new Date().toISOString())=>({state,attributes,last_updated});
function sample(){const entities={smoke:'binary_sensor.demo_smoke',siren_state:'sensor.demo_siren_state',battery:'sensor.demo_battery',last_seen:'sensor.demo_last_seen',alarm:'select.demo_alarm',self_test:'switch.demo_self_test',pre_alarm:'switch.demo_pre_alarm',heartbeat:'switch.demo_heartbeat'};const c=M.normalize({devices:[{id:'demo',name:'Beispiel',x:50,y:50,entities}],controls:true});const h={entities:Object.fromEntries(Object.values(entities).map(id=>[id,{device_id:'demo-detector'}])),states:{[entities.smoke]:state('off'),[entities.siren_state]:state('clear'),[entities.battery]:state('100'),[entities.last_seen]:state(new Date().toISOString()),[entities.alarm]:state('stop',{options:['stop','pre_alarm','fire','burglar']}),[entities.self_test]:state('off'),[entities.pre_alarm]:state('on'),[entities.heartbeat]:state('on')}};return {c,h,d:c.devices[0],entities};}
test('empty card and missing sensors never claim normal status',()=>{assert.equal(M.summary(undefined,M.normalize({})).worst,'unknown');const {c,d}=sample();assert.equal(M.status(undefined,d,c),'unknown');});
test('normal and switches are independent of live alarm',()=>{const {c,h,d}=sample();assert.equal(M.status(h,d,c),'ok');});
test('smoke outranks prealarm, burglary and offline',()=>{const {c,h,d,entities}=sample();h.states[entities.smoke]=state('on');h.states[entities.siren_state]=state('burglar');assert.equal(M.status(h,d,c),'smoke');h.states[entities.siren_state]=state('unavailable');assert.equal(M.status(h,d,c),'smoke');});
test('prealarm and test come from reported siren',()=>{const {c,h,d,entities}=sample();for(const [v,w] of [['pre_alarm','pre'],['self_test','test'],['burglar','burglar'],['fire','fire']]){h.states[entities.siren_state]=state(v);assert.equal(M.status(h,d,c),w);}});
test('battery, unknown, stale and offline states',()=>{const {c,h,d,entities}=sample();h.states[entities.battery]=state('19');assert.equal(M.status(h,d,c),'battery');h.states[entities.battery]=state('unknown');assert.equal(M.status(h,d,c),'unknown');h.states[entities.battery]=state('95');h.states[entities.last_seen]=state('2000-01-01T00:00:00Z');assert.equal(M.status(h,d,c),'offline');h.states[entities.last_seen]=state('bad');assert.equal(M.status(h,d,c),'unknown');h.states[entities.smoke]=state('unavailable');assert.equal(M.status(h,d,c),'offline');});
test('reject unknown siren enum and aggregate mixed states',()=>{const {c,h,d,entities}=sample();h.states[entities.siren_state]=state('unrecognized');assert.equal(M.status(h,d,c),'unknown');assert.equal(M.summary(h,c).offline,1);});
test('only safe supported services, disabled by default, no stop for fire',()=>{const {c,h,d,entities}=sample();assert.equal(M.command(h,d,{...c,controls:false},'burglar'),undefined);assert.equal(M.command(h,d,c,'stop'),undefined);assert.equal(M.command(h,d,c,'burglar').data.option,'burglar');assert.equal(M.command(h,d,c,'self_test').service,'turn_on');h.states[entities.siren_state]=state('burglar');assert.equal(M.command(h,d,c,'stop').data.option,'stop');h.states[entities.smoke]=state('on');assert.equal(M.command(h,d,c,'stop'),undefined);assert.equal(M.command(h,d,c,'burglar'),undefined);assert.equal(M.command(h,d,c,'self_test'),undefined);});
test('burglary stop not offered on stale data or unsupported select',()=>{const {c,h,d,entities}=sample();h.states[entities.siren_state]=state('burglar');h.states[entities.last_seen]=state(new Date(Date.now()-((c.max_age_minutes+1)*60000)).toISOString());assert.equal(M.command(h,d,c,'stop'),undefined);h.states[entities.siren_state]=state('clear');h.states[entities.alarm]=state('stop',{options:['stop']});assert.equal(M.command(h,d,c,'burglar'),undefined);});
test('configuration rejects external images and wrong entity domains',()=>{for(const path of ['https://example.org/a.webp','//example.org/a','/local/../a','/local/a?b=x','data:image/png,abc','/local/%2e%2e/a'])assert.equal(M.localImage(path),'');assert.equal(M.localImage('/local/demo.webp'),'/local/demo.webp');const c=M.normalize({devices:[{id:'demo',x:999,y:-8,entities:{smoke:'switch.demo_smoke'}}]});assert.equal(c.devices[0].x,100);assert.equal(c.devices[0].y,0);assert.equal(c.devices[0].entities.smoke,undefined);});
test('suggestions never select entities from another registry device',()=>{const {h,entities}=sample();h.states['sensor.demo_other_battery']=state('99');h.entities={[entities.smoke]:{device_id:'demo-a'},[entities.battery]:{device_id:'demo-a'},'sensor.demo_other_battery':{device_id:'demo-b'}};assert.equal(M.suggest(h,entities.smoke).battery,entities.battery);});
test('unavailable data is not zero',()=>{assert.equal(M.display(state('unavailable'),'battery'),'—');assert.equal(M.display(state('0',{unit_of_measurement:'lx'}),'illuminance'),'0 lx');});

test('controls require verified registry matches for the device, target and reports', () => {
  const { c, h, d, entities } = sample();
  assert.equal(M.command(h, d, c, 'self_test').service, 'turn_on');
  for (const field of ['smoke', 'siren_state', 'last_seen', 'self_test']) {
    const id = entities[field];
    const registryEntry = h.entities[id];
    delete h.entities[id];
    assert.equal(M.command(h, d, c, 'self_test'), undefined);
    h.entities[id] = { device_id: 'demo-other-detector' };
    assert.equal(M.command(h, d, c, 'self_test'), undefined);
    h.entities[id] = registryEntry;
  }
});

test('burglary stop needs a recent siren update in addition to a recent device report', () => {
  const { c, h, d, entities } = sample();
  h.states[entities.siren_state] = state('burglar', {}, new Date(Date.now() - (c.max_age_minutes + 1) * 60000).toISOString());
  assert.equal(M.command(h, d, c, 'stop'), undefined);
  h.states[entities.siren_state] = { state: 'burglar', attributes: {} };
  assert.equal(M.command(h, d, c, 'stop'), undefined);
  h.states[entities.siren_state] = state('burglar');
  assert.equal(M.command(h, d, c, 'stop').data.option, 'stop');
});

test('invalid battery readings are not counted as battery warnings', () => {
  const { c, h, d, entities } = sample();
  for (const reading of ['-1', '101', ' ']) {
    h.states[entities.battery] = state(reading);
    assert.equal(M.status(h, d, c), 'unknown');
    assert.equal(M.summary(h, c).batteries, 0);
  }
});

test('legacy configuration round-trips positions and mappings, new dimensions are bounded', () => {
  const {d} = sample();
  const legacy = {...d, x: 17, y: 28, mobile_x: 83, mobile_y: 74};
  const config = M.normalize({
    devices: [legacy, {id:'demo-b'}], desktop_width: 8000, mobile_font: 25, mobile_columns: 2,
    rooms: [{id:'demo-room',name:'Raum',x:12,y:45,device_id:d.id}, {id:'demo-empty', name:'Leer'}]
  });
  assert.equal(config.desktop_width, 3200);
  assert.equal(config.mobile_font, 80);
  assert.equal(config.mobile_columns, 2);
  assert.deepEqual(config.devices[0].entities, d.entities);
  assert.deepEqual([config.devices[0].id,config.devices[0].x,config.devices[0].mobile_y], [d.id,17,74]);
  assert.equal(config.rooms[0].mobile_x, 12);
  assert.equal(config.rooms[0].device_id, d.id);
  assert.equal(config.rooms[1].device_id, undefined);
  assert.equal(config.devices[0].group_enabled, true);
  assert.equal(config.panel_controls, false);
  assert.deepEqual(M.normalize(config), config);
});

test('online count includes warning and test, active fire can also be offline and have a low battery', () => {
  const {d,h,c,entities} = sample();
  h.states[entities.battery]=state('2');
  for (const siren of ['clear','self_test','pre_alarm','burglar']) {
    h.states[entities.siren_state]=state(siren);
    const result = M.summary(h,c);
    assert.equal(result.online,1);
    assert.equal(result.normal,0);
    assert.equal(result.batteries,1);
  }
  h.states[entities.smoke]=state('on');
  h.states[entities.last_seen]=state('2000-01-01T00:00:00Z');
  assert.equal(M.status(h,d,c),'smoke');
  const result = M.summary(h,c);
  assert.equal(result.worst,'smoke');
  assert.equal(result.alarms,1);
  assert.equal(result.online,0);
  assert.equal(result.batteries,1);
});

test('missing and stale HA reports cannot claim current normal status when no availability or last-seen is mapped', () => {
  const {d,h,c,entities} = sample();
  delete d.entities.last_seen;
  h.states[entities.smoke] = {state:'off',attributes:{}};
  assert.equal(M.status(h,d,c),'unknown');
  h.states[entities.smoke] = state('off',{},'2000-01-01T00:00:00Z');
  assert.equal(M.status(h,d,c),'offline');
  h.states[entities.smoke].last_reported = new Date(Date.now()+600000).toISOString();
  assert.equal(M.status(h,d,c),'unknown');
  h.states[entities.smoke].last_reported = new Date().toISOString();
  assert.equal(M.status(h,d,c),'ok');
  h.connected=false;
  assert.equal(M.status(h,d,c),'offline');
  assert.equal(M.command(h,d,c,'self_test'),undefined);
});

function registryFixture() {
  const h = {states:{},entities:{},devices:{'demo-owner':{name:'Beispielgerät',name_by_user:'Beispielraum'}}};
  const ids={};
  let index=0;
  for(const field of Object.keys(M.fields)){
    const id=M.domain(field)+'.demo_renamed_'+index++;
    ids[field]=id;
    h.states[id]=state(field==='smoke'?'off':'unknown',field==='smoke'?{device_class:'smoke'}:{});
    h.entities[id]={device_id:'demo-owner',unique_id:'demo_identifier_'+field+'_zigbee2mqtt'};
  }
  h.states['sensor.demo_other_temperature']=state('20',{device_class:'temperature'});
  h.entities['sensor.demo_other_temperature']={device_id:'demo-other'};
  return {h,ids};
}

test('recognition covers all renamed sensor, selector and switch entities on the chosen device', () => {
  const {h,ids}=registryFixture();
  const [choice]=M.deviceChoices(h);
  assert.equal(choice.deviceId,'demo-owner');
  assert.equal(choice.name,'Beispielraum');
  const result=M.discover(h,choice);
  assert.deepEqual({...result.entities},ids);
  assert.equal(result.ambiguous.length,0);
  assert.ok(!M.fieldCandidates(h,'temperature',choice).includes('sensor.demo_other_temperature'));
  assert.ok(M.fieldCandidates(h,'temperature',choice,true).includes('sensor.demo_other_temperature'));
  assert.ok(!M.fieldCandidates(h,'temperature',choice,true).includes(ids.smoke));
});

test('recognition distinguishes incomplete and ambiguous profiles and rejects conflicting device classes', () => {
  const {h,ids}=registryFixture();
  delete h.states[ids.linkquality];
  h.states['sensor.demo_second_temperature']=state('21',{device_class:'temperature'});
  h.entities['sensor.demo_second_temperature']={device_id:'demo-owner'};
  h.states[ids.battery].attributes.device_class='voltage';
  const result=M.discover(h,{deviceId:'demo-owner'});
  assert.equal(result.entities.linkquality,undefined);
  assert.equal(result.entities.temperature,undefined);
  assert.equal(result.entities.battery,undefined);
  assert.ok(result.ambiguous.includes('temperature'));
  assert.equal(result.entities.smoke,ids.smoke);
});

test('prefix fallback accepts only exact pairs and never takes registered entities from another device', () => {
  const {h,d,entities}=sample();
  h.entities={};
  h.states['sensor.demo_extra_battery']=state('87');
  const matched=M.discover(h,{smoke:d.entities.smoke});
  assert.equal(matched.entities.battery,entities.battery);
  assert.equal(M.discover(h,{smoke:d.entities.smoke,deviceId:'demo-owner'}).entities.battery,entities.battery);
  h.entities[entities.battery]={device_id:'demo-other'};
  assert.equal(M.discover(h,{smoke:d.entities.smoke}).entities.battery,undefined);
  h.states['binary_sensor.demo_renamed']=state('off',{device_class:'smoke'});
  h.states['sensor.demo_renamed_battery']=state('11');
  assert.deepEqual({...M.discover(h,{smoke:'binary_sensor.demo_renamed'}).entities},{smoke:'binary_sensor.demo_renamed'});
});

test('commands require the intended registered detector and command role; unsupported actions are rejected', () => {
  const {h,d,c,entities}=sample();
  for(const action of ['silence','other']) assert.equal(M.command(h,d,c,action),undefined);
  d.registry_id='demo-other';
  assert.equal(M.command(h,d,c,'self_test'),undefined);
  d.registry_id='demo-detector';
  d.entities.self_test=entities.heartbeat;
  h.states[entities.heartbeat]=state('off');
  assert.equal(M.command(h,d,c,'self_test'),undefined);
  d.entities.self_test=entities.self_test;
  d.entities.smoke='binary_sensor.demo_contact';
  h.states[d.entities.smoke]=state('off',{device_class:'door'});
  h.entities[d.entities.smoke]={device_id:'demo-detector'};
  assert.equal(M.command(h,d,c,'burglar'),undefined);
});

test('all supported audible commands use the configured option or self-test switch', () => {
  const {h,d,c,entities}=sample();
  for (const action of ['fire','pre_alarm','burglar']) {
    const cmd=M.command(h,d,c,action);
    assert.equal(cmd.domain,'select');
    assert.equal(cmd.service,'select_option');
    assert.equal(cmd.data.entity_id,entities.alarm);
    assert.equal(cmd.data.option,action);
  }
  assert.equal(M.command(h,d,c,'self_test').data.entity_id,entities.self_test);
  h.states[entities.siren_state]=state('burglar');
  assert.equal(M.command(h,d,c,'stop').data.option,'stop');
});

test('disabled, unavailable, unsupported and incorrectly associated commands explain the block', () => {
  const {h,d,c,entities}=sample();
  const why = (action, config=c) => M.assessCommand(h,d,config,action).reason;
  assert.equal(why('fire',{...c,controls:false}),'disabled');
  assert.equal(why('stop'),'resting');
  delete h.entities[entities.alarm];
  assert.equal(why('fire'),'unverified');
  h.entities[entities.alarm]={device_id:'demo-foreign'};
  assert.equal(why('fire'),'missing');
  h.entities[entities.alarm]={device_id:'demo-detector'};
  h.states[entities.alarm]=state('stop',{options:['stop','burglar']});
  assert.equal(why('fire'),'unsupported');
  h.states[entities.smoke]=state('unavailable');
  assert.equal(why('burglar'),'offline');
  h.states[entities.smoke]=state('unknown');
  assert.equal(why('burglar'),'unknown');
  h.states[entities.smoke]=state('on');
  assert.equal(why('burglar'),'smoke');
});

test('a fire or pre-alarm report cannot be safely silenced using a selector value', () => {
  const {h,d,c,entities}=sample();
  for (const mode of ['fire','pre_alarm']) {
    h.states[entities.alarm]=state(mode,{options:['stop','pre_alarm','fire','burglar']});
    h.states[entities.siren_state]=state(mode);
    assert.equal(M.assessCommand(h,d,c,'stop').reason,'origin');
  }
  h.states[entities.smoke]=state('on');
  assert.equal(M.status(h,d,c),'smoke');
  assert.equal(M.assessCommand(h,d,c,'stop').reason,'smoke');
  h.states[entities.siren_state]=state('burglar');
  h.states[entities.smoke]=state('off',{},new Date(Date.now()-3*3600000).toISOString());
  assert.equal(M.command(h,d,c,'stop').data.option,'stop');
  h.states[entities.last_seen]=state('2000-01-01T00:00:00Z');
  assert.equal(M.assessCommand(h,d,c,'stop').reason,'unknown');
});

test('duplicates count once and conflicting mappings cannot receive repeated commands', () => {
  const {h,d,c,entities}=sample();
  const redundant={...d,id:'demo-duplicate',entities:{...d.entities}};
  c.devices.push(redundant);
  assert.equal(M.summary(h,c).total,1);
  assert.equal(M.summary(h,c).online,1);
  assert.equal(M.summary(h,c).duplicates,1);
  assert.equal(M.assessCommand(h,d,c,'fire').reason,'duplicate');
  redundant.entities.smoke='binary_sensor.demo_second_smoke';
  h.entities[redundant.entities.smoke]={device_id:'demo-detector'};
  assert.equal(M.summary(h,c).total,1);
  h.states[entities.smoke]=state('on');
  assert.equal(M.summary(h,c).alarms,1);
  assert.equal(M.summary(h,c).worst,'smoke');
});

test('shared registry combines full metadata with authoritative display membership', async () => {
  const {h,d,c,entities}=sample();
  const oldTarget=entities.self_test;
  const newTarget='switch.demo_renamed_switch';
  d.entities.self_test=newTarget;
  h.states[newTarget]=h.states[oldTarget];
  h.entities[newTarget]={device_id:'demo-detector'};
  const full=Object.entries(h.entities).map(([entity_id,entry])=>({entity_id,...entry}));
  full.find(entry=>entry.entity_id===newTarget).original_name='self_test';
  h.callWS=async request=>{
    assert.equal(request.type,'config/entity_registry/list');
    return full;
  };
  const registry=new M.EntityRegistryView();
  assert.equal(M.assessCommand(h,d,c,'self_test').reason,'missing');
  await new Promise(resolve=>registry.update(h,resolve));
  assert.equal(M.command(registry.source(h),d,c,'self_test').data.entity_id,newTarget);
  h.entities={...h.entities,[newTarget]:{device_id:'demo-foreign'}};
  assert.equal(M.assessCommand(registry.source(h),d,c,'self_test').reason,'missing');
  h.entities={...h.entities};
  delete h.entities[newTarget];
  assert.equal(M.command(registry.source(h),d,c,'self_test'),undefined);
});

test('alarm panel mode labels depend on HA feature flags', () => {
  assert.deepEqual([...M.supportedArmingOptions(state('disarmed',{supported_features:5})).map(mode=>mode.key)],['arm_home','arm_night']);
  assert.deepEqual([...M.supportedArmingOptions(state('disarmed'))],[]);
});

test('native stop permits the matching manual siren event and protects new or local alarms', () => {
  const {h,d,c,entities}=sample();
  for (const action of ['pre_alarm','fire']) {
    const smoke = h.states[entities.smoke] = state('off',{},new Date(Date.now()-3*3600000).toISOString());
    const siren = h.states[entities.siren_state] = state(action);
    const manual = {action,report:siren.last_updated,smokeReport:smoke.last_updated,deviceId:'demo-detector'};
    assert.equal(M.assessCommand(h,d,c,'stop',Date.now(),manual).command.data.option,'stop');
    assert.equal(M.assessCommand(h,d,c,'stop',Date.now(),{...manual,report:'2000-01-01T00:00:00Z'}).reason,'origin');
    assert.equal(M.assessCommand(h,d,c,'stop',Date.now()).reason,'origin');
    assert.equal(M.assessCommand(h,d,c,'stop',Date.now(),{...manual,deviceId:'demo-foreign'}).reason,'origin');
    smoke.state='on';
    assert.equal(M.assessCommand(h,d,c,'stop',Date.now(),manual).reason,'smoke');
    smoke.state='unknown';
    assert.equal(M.assessCommand(h,d,c,'stop',Date.now(),manual).reason,'unknown');
  }
});

test('native stop skips muted and quiet devices and does not invent a self-test cancel', () => {
  const {h,d,c,entities}=sample();
  for (const mode of ['clear','silenced']) {
    h.states[entities.siren_state]=state(mode);
    assert.equal(M.assessCommand(h,d,c,'stop').reason,'resting');
  }
  h.states[entities.siren_state]=state('self_test');
  assert.equal(M.assessCommand(h,d,c,'stop').reason,'test_stop');
});

test('availability must be assigned to the same physical detector', () => {
  const {h,d,c}=sample();
  d.availability='binary_sensor.demo_available';
  h.states[d.availability]=state('on');
  assert.equal(M.assessCommand(h,d,c,'fire').reason,'unverified');
  h.entities[d.availability]={device_id:'demo-foreign'};
  assert.equal(M.assessCommand(h,d,c,'fire').reason,'missing');
  assert.equal(M.reachability(h,d,c),'unknown');
  h.entities[d.availability]={device_id:'demo-detector'};
  assert.equal(M.reachability(h,d,c),'online');
  h.states[d.availability]=state('off');
  assert.equal(M.assessCommand(h,d,c,'fire').reason,'offline');
});
