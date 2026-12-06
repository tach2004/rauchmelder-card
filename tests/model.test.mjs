import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const context=vm.createContext({HTMLElement:class {},window:{},customElements:{get(){return false;},define(){}},Date,console});
vm.runInContext(readFileSync(new URL('../dist/rauchmelder-card.js',import.meta.url),'utf8'),context);
const M=context.Rauchmelder;
test('registry requests coalesce only while pending for the same connection and user', async () => {
  const entity='sensor.demo_registry';
  const connection={connected:true}, queue=[];
  const provider=()=>new Promise(resolve=>queue.push(resolve));
  const first={states:{},connection,user:{id:'demo-a',is_admin:true},callWS:provider};
  const second={...first,user:{id:'demo-b',is_admin:false}};
  const separate={...first,connection:{connected:true}};
  const a=new M.EntityRegistryView(), b=new M.EntityRegistryView(), c=new M.EntityRegistryView(), d=new M.EntityRegistryView();
  const updates=[];
  a.update(first,()=>updates.push('a'));
  b.update(first,()=>updates.push('b'));
  c.update(second,()=>updates.push('c'));
  d.update(separate,()=>updates.push('d'));
  assert.equal(queue.length,3);
  b.reset();
  queue[0]([{entity_id:entity,device_id:'demo-a',translation_key:'eco2'}]);
  queue[1]([{entity_id:entity,device_id:'demo-b'}]);
  queue[2]([]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(updates.toSorted(),['a','c','d']);
  assert.equal(c.source(second).entities[entity].device_id,'demo-b');
  assert.equal(a.source({...first,entities:{[entity]:{device_id:'demo-new'}}}).entities[entity].device_id,'demo-new');
  assert.equal(a.source({...first,entities:{}}).entities[entity],undefined);
  b.update(first,()=>updates.push('b'));
  assert.equal(queue.length,4,'a finished response is not a global cache');
  queue[3]([]);
  await new Promise(resolve=>setImmediate(resolve));
});
test('maintenance dates use local calendar days, leap years and exact two-year boundaries', () => {
  const local=(y,m,d,h=12)=>new Date(y,m-1,d,h).getTime();
  const record={installation_date:'2026-12-04'};
  for (const [at,grade] of [[local(2034,12,3,23),'good'],[local(2034,12,4,0),'soon'],
    [local(2036,12,3,23),'soon'],[local(2036,12,4,0),'expired']]) {
    assert.equal(M.lifetimeDisplay(record,at).grade,grade);
    assert.equal(M.lifetimeDisplay(record,at).text,'04.12.2036');
  }
  assert.equal(M.todayInstallationDate(local(2026,12,4,0)),'2026-12-04');
  assert.equal(M.lifetimeDisplay({installation_date:'2024-02-29',lifetime_years:4}).text,'29.02.2028');
  assert.equal(M.lifetimeDisplay({installation_date:'2024-02-29',lifetime_years:9}).text,'28.02.2033');
  assert.equal(M.lifetimeDisplay({installation_date:'2096-02-29',lifetime_years:4}).text,'28.02.2100');
  assert.equal(M.lifetimeDisplay({installation_date:'2024-02-29',lifetime_years:4},local(2026,2,28)).grade,'soon');
  for (const grade of ['good','soon','expired','unknown']) assert.equal(M.previewLifetime(grade,local(2028,2,29)).grade,grade);
});

test('maintenance config validates values and leaves legacy installation dates unset', () => {
  for (const invalid of [undefined,'2025-02-29','2026-04-31','2026-00-01','2026-12-00','0000-01-01','2026-1-02','2026-03-20\n']) {
    const config=M.normalize({devices:[{installation_date:invalid}]});
    assert.equal(config.devices[0].installation_date,undefined);
    assert.equal(config.devices[0].lifetime_years,10);
    assert.equal(M.lifetimeDisplay(config.devices[0]).text,'Nicht hinterlegt');
  }
  for (const invalid of [0,-5,2.1,'12',Infinity,NaN]) {
    assert.equal(M.normalize({devices:[{lifetime_years:invalid}]}).devices[0].lifetime_years,10);
  }
  const edited=M.normalize({devices:[{name:'Demomelder',installation_date:'2026-01-15',lifetime_years:12}]});
  const device=M.normalize({...edited,devices:[{...edited.devices[0],name:'Demoraum',x:15}]}).devices[0];
  assert.equal(device.installation_date,'2026-01-15');
  assert.equal(device.lifetime_years,12);
  assert.equal(M.lifetimeDisplay(device).text,'15.01.2038');
});
const state=(state,attributes={},last_updated=new Date().toISOString())=>({state,attributes,last_updated});
function sample(){const entities={smoke:'binary_sensor.demo_smoke',siren_state:'sensor.demo_siren_state',battery:'sensor.demo_battery',last_seen:'sensor.demo_last_seen',alarm:'select.demo_alarm',self_test:'switch.demo_self_test',pre_alarm:'switch.demo_pre_alarm',heartbeat:'switch.demo_heartbeat'};const c=M.normalize({devices:[{id:'demo',name:'Beispiel',x:50,y:50,entities}],controls:true});const h={entities:Object.fromEntries(Object.values(entities).map(id=>[id,{device_id:'demo-detector'}])),states:{[entities.smoke]:state('off'),[entities.siren_state]:state('clear'),[entities.battery]:state('100'),[entities.last_seen]:state(new Date().toISOString()),[entities.alarm]:state('unknown',{options:['stop','pre_alarm','fire','burglar']}),[entities.self_test]:state('off'),[entities.pre_alarm]:state('on'),[entities.heartbeat]:state('on')}};return {c,h,d:c.devices[0],entities};}
test('empty card and missing sensors never claim normal status',()=>{assert.equal(M.summary(undefined,M.normalize({})).worst,'unknown');const {c,d}=sample();assert.equal(M.status(undefined,d,c),'unknown');});
test('normal and switches are independent of live alarm',()=>{const {c,h,d}=sample();assert.equal(M.status(h,d,c),'ok');});
test('smoke outranks prealarm, burglary and offline',()=>{const {c,h,d,entities}=sample();h.states[entities.smoke]=state('on');h.states[entities.siren_state]=state('burglar');assert.equal(M.status(h,d,c),'smoke');h.states[entities.siren_state]=state('unavailable');assert.equal(M.status(h,d,c),'smoke');});
test('prealarm and test come from reported siren',()=>{const {c,h,d,entities}=sample();for(const [v,w] of [['pre_alarm','pre'],['self_test','test'],['burglar','burglar'],['fire','fire']]){h.states[entities.siren_state]=state(v);assert.equal(M.status(h,d,c),w);}});
test('battery, unknown, stale and offline states',()=>{const {c,h,d,entities}=sample();h.states[entities.battery]=state('19');assert.equal(M.status(h,d,c),'battery');h.states[entities.battery]=state('unknown');assert.equal(M.status(h,d,c),'unknown');h.states[entities.battery]=state('95');h.states[entities.last_seen]=state('2000-01-01T00:00:00Z');assert.equal(M.status(h,d,c),'offline');h.states[entities.last_seen]=state('bad');assert.equal(M.status(h,d,c),'unknown');h.states[entities.smoke]=state('unavailable');assert.equal(M.status(h,d,c),'offline');});
test('reject unknown siren enum and aggregate mixed states',()=>{const {c,h,d,entities}=sample();h.states[entities.siren_state]=state('unrecognized');assert.equal(M.status(h,d,c),'unknown');assert.equal(M.summary(h,c).offline,1);});
test('manual actions honor configuration; reported smoke blocks starts only',()=>{const {c,h,d,entities}=sample();assert.equal(M.command(h,d,{...c,controls:false},'burglar'),undefined);assert.equal(M.command(h,d,c,'stop').data.option,'stop');assert.equal(M.command(h,d,c,'burglar').data.option,'burglar');assert.equal(M.command(h,d,c,'self_test').service,'turn_on');h.states[entities.siren_state]=state('burglar');assert.equal(M.command(h,d,c,'stop').data.option,'stop');h.states[entities.smoke]=state('on');assert.equal(M.command(h,d,c,'stop').data.option,'stop');assert.equal(M.command(h,d,c,'burglar'),undefined);assert.equal(M.command(h,d,c,'self_test'),undefined);});

test('alarm status queries resolve only through verified device-specific discovery or an explicit mapping', async () => {
  const {h,d,entities}=sample();
  for (const entry of Object.values(h.entities)) entry.platform='mqtt';
  h.user={is_admin:true};
  const base='demo-instance/floor/My Demo Detector';
  const other='demo-other/My Demo Detector';
  const rows=[
    {entity_id:entities.alarm,discovery_data:{payload:JSON.stringify({'~':base,cmd_t:'~/set/alarm'})}},
    {entity_id:entities.siren_state,discovery_data:{payload:{state_topic:base}}},
    {entity_id:'sensor.demo_other_siren_state',discovery_data:{payload:{state_topic:other}}}
  ];
  h.callWS=async request=>{
    assert.equal(request.type,'mqtt/device/debug_info');
    assert.equal(request.device_id,'demo-detector');
    return {entities:rows};
  };
  assert.equal((await M.resolveAlarmQuery(h,d)).topic,base+'/get');
  d.alarm_query_topic=other+'/get';
  assert.match((await M.resolveAlarmQuery(h,d)).reason,/widerspricht/);
  rows[0].discovery_data={};
  assert.match((await M.resolveAlarmQuery(h,d)).reason,/widerspricht/);
  d.alarm_query_topic=base+'/get';
  assert.equal((await M.resolveAlarmQuery(h,d)).topic,base+'/get');
  assert.equal(M.normalize({devices:[d]}).devices[0].alarm_query_topic,base+'/get');
  h.callWS=async()=>{throw Error('No MQTT discovery');};
  assert.equal((await M.resolveAlarmQuery(h,d)).topic,base+'/get');
  delete d.alarm_query_topic;
  assert.match((await M.resolveAlarmQuery(h,d)).reason,/Kein bestätigtes/);
  h.entities[entities.siren_state].device_id='demo-other';
  assert.match((await M.resolveAlarmQuery(h,d)).reason,/nicht verifiziert/);
  h.entities[entities.siren_state].device_id='demo-detector';
  h.user.is_admin=false;
  assert.match((await M.resolveAlarmQuery(h,d)).reason,/Administrator/);
});

test('alarm status queries reject wildcard, broadcast and bridge topics', () => {
  for(const name of ['demo/+/get','demo/#/get','demo/bridge/get','demo/all/get','demo/broadcast/get',
    'demo/group/get','/demo/get','demo//get','demo/Demo/set','demo/ Demo/get','demo/Demo/get\n','Demo/get']) {
    assert.equal(M.alarmQueryTopic(name),false,name);
  }
  assert.equal(M.alarmQueryTopic('demo/Fixture with spaces/get'),true);
});
test('stale data does not block stop; unsupported start remains blocked',()=>{const {c,h,d,entities}=sample();h.states[entities.siren_state]=state('burglar');h.states[entities.last_seen]=state(new Date(Date.now()-((c.max_age_minutes+1)*60000)).toISOString());assert.equal(M.command(h,d,c,'stop').data.option,'stop');h.states[entities.siren_state]=state('clear');h.states[entities.alarm]=state('unknown',{options:['stop']});assert.equal(M.command(h,d,c,'burglar'),undefined);});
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

test('stop does not depend on timestamps', () => {
  const { c, h, d, entities } = sample();
  h.states[entities.siren_state] = state('burglar', {}, new Date(Date.now() - (c.max_age_minutes + 1) * 60000).toISOString());
  assert.equal(M.command(h, d, c, 'stop').data.option, 'stop');
  h.states[entities.siren_state] = { state: 'burglar', attributes: {} };
  assert.equal(M.command(h, d, c, 'stop').data.option, 'stop');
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

test('command selector updates do not affect reports or repeat commands from state alone', () => {
  const {h,d,c,entities}=sample();
  for (const [option,report] of [['pre_alarm','pre'],['fire','fire'],['burglar','burglar']]) {
    const selector=h.states[entities.alarm];
    assert.equal(selector.state,'unknown');
    assert.equal(M.command(h,d,c,option).data.option,option);
    selector.state=option;
    assert.equal(M.status(h,d,c),'ok','the command option cannot report a siren');
    h.states[entities.siren_state]=state(option);
    selector.state='unknown';
    assert.equal(M.status(h,d,c),report);
    assert.equal(M.summary(h,c).worst,report);
    assert.equal(M.reachability(h,d,c),'online');
    assert.equal(M.assessCommand(h,d,c,option).reason,'already');
    assert.equal(M.command(h,d,c,'stop').data.option,'stop');
    h.states[entities.smoke]=state('on');
    assert.equal(M.status(h,d,c),'smoke');
    h.states[entities.smoke]=state('off');
    h.states[entities.siren_state]=state('clear');
    assert.equal(M.command(h,d,c,option).data.option,option);
  }
});

test('disabled, unavailable, unsupported and incorrectly associated commands explain the block', () => {
  const {h,d,c,entities}=sample();
  const why = (action, config=c) => M.assessCommand(h,d,config,action).reason;
  assert.equal(why('fire',{...c,controls:false}),'disabled');
  assert.equal(M.command(h,d,c,'stop').data.option,'stop');
  delete h.entities[entities.alarm];
  assert.equal(why('fire'),'unverified');
  h.entities[entities.alarm]={device_id:'demo-foreign'};
  assert.equal(why('fire'),'missing');
  h.entities[entities.alarm]={device_id:'demo-detector'};
  delete h.states[entities.alarm];
  assert.equal(why('fire'),'unknown');
  h.states[entities.alarm]=state('unknown',{options:['stop','burglar']});
  assert.equal(why('fire'),'unsupported');
  h.states[entities.alarm].state='unavailable';
  assert.equal(why('burglar'),'offline');
  assert.equal(M.reachability(h,d,c),'online');
  h.states[entities.alarm].state='unknown';
  h.states[entities.self_test]=state('unknown');
  assert.equal(why('self_test'),'unknown');
  h.states[entities.smoke]=state('unavailable');
  assert.equal(why('burglar'),'offline');
  h.states[entities.smoke]=state('unknown');
  assert.equal(why('burglar'),'unknown');
  h.states[entities.smoke]=state('on');
  assert.equal(why('burglar'),'smoke');
});

test('smoke and silenced are independent HA reports', () => {
  const {h,d,c,entities}=sample();
  h.states[entities.siren_state]=state('silenced');
  assert.equal(M.sirenStatus(h.states[entities.siren_state]),'silenced');
  assert.equal(M.status(h,d,c),'silenced');
  h.states[entities.smoke]=state('on');
  assert.equal(M.status(h,d,c),'smoke');
  assert.equal(M.info.smoke.color,'#ff505b');
  assert.equal(M.command(h,d,c,'stop').data.option,'stop');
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

test('native stop works for the entire smoke and siren matrix with stale or missing data', () => {
  for (const smoke of ['on','off','unknown','unavailable',undefined]) {
    for (const siren of ['fire','pre_alarm','burglar','self_test','clear','silenced','unknown','unavailable',undefined]) {
      const {h,d,c,entities}=sample();
      const old='2000-01-01T00:00:00Z';
      h.states[entities.last_seen]=state(old);
      if (smoke === undefined) delete h.states[entities.smoke];
      else h.states[entities.smoke]=state(smoke,{},old);
      if (siren === undefined) delete h.states[entities.siren_state];
      else h.states[entities.siren_state]=state(siren,{},old);
      h.states[entities.alarm].state='unavailable';
      const cmd=M.command(h,d,c,'stop');
      assert.equal(cmd.domain,'select');
      assert.equal(cmd.service,'select_option');
      assert.equal(cmd.data.option,'stop');
      assert.equal(cmd.data.entity_id,entities.alarm);
    }
  }
});

test('native stop still requires a verified unique select that advertises stop', () => {
  const {h,d,c,entities}=sample();
  assert.equal(M.assessCommand(h,d,{...c,controls:false},'stop').reason,'disabled');
  h.states[entities.alarm].attributes.options=['fire'];
  assert.equal(M.assessCommand(h,d,c,'stop').reason,'unsupported');
  h.states[entities.alarm].attributes.options=['stop'];
  h.entities[entities.alarm].device_id='demo-foreign';
  assert.equal(M.assessCommand(h,d,c,'stop').reason,'missing');
  delete h.entities[entities.alarm];
  assert.equal(M.assessCommand(h,d,c,'stop').reason,'unverified');
  h.entities[entities.alarm]={device_id:'demo-detector'};
  c.devices.push({...d,id:'demo-duplicate'});
  assert.equal(M.assessCommand(h,d,c,'stop').reason,'duplicate');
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

test('measurements use German precision and reject invalid readings', () => {
  for (const [field,value,unit,expected] of [
    ['temperature','21.16','°C','21,2 °C'], ['temperature','-1','°C','-1,0 °C'],
    ['humidity','46.59',undefined,'46,6 %'], ['humidity','100.1',undefined,'—'],
    ['battery','87.2',undefined,'87 %'], ['aqi','23.435',undefined,'23,44'],
    ['eco2','1234.3',undefined,'1.234 ppm'], ['illuminance','2400.6',undefined,'2.401 lx'],
    ['linkquality','129','lqi','129 LQI'], ['linkquality','-71','dBm','—'],
    ['eco2',' ',undefined,'—'], ['temperature','NaN',undefined,'—'],
    ['aqi','0x52',undefined,'—'], ['illuminance','Infinity',undefined,'—']
  ]) assert.equal(M.display(state(value,{unit_of_measurement:unit}),field),expected);
});

test('signal bars use the 0–255 LQI scale and do not interpret dBm', () => {
  for (const [lqi,bars] of [[0,0],[1,1],[64,1],[65,2],[128,2],[129,3],[192,3],[193,4],[255,4],[256,undefined]]) {
    assert.equal(M.linkBars(state(String(lqi))),bars);
  }
  assert.equal(M.linkBars(state('71',{unit_of_measurement:'dBm'})),undefined);
  assert.equal(M.linkBars(state('unavailable')),undefined);
});

test('communication time uses the reporting timestamp and a relative clock', () => {
  const now=Date.parse('2026-01-15T12:00:00Z');
  const recent=M.communicationTime(state('2026-01-15T11:52:00Z'),now);
  assert.equal(recent.relative,'vor 8 Minuten');
  assert.match(recent.exact,/15\.01\.26.*:\d{2}:00/);
  assert.equal(M.communicationTime(state('2026-01-15T10:40:00Z'),now).relative,'vor 1 Stunde');
  assert.equal(M.communicationTime(state('2026-01-14T11:52:00Z'),now).relative,'vor 1 Tag');
  assert.equal(M.communicationTime(state('2026-01-15T11:59:55Z'),now).relative,'gerade eben');
  for (const invalid of ['unknown','42','2026-01-15','2026-01-15T12:06:00Z']) {
    assert.equal(M.communicationTime(state(invalid),now),undefined);
  }
});

test('Twinguard air-purity bands include their exact limits and take equal scale widths', () => {
  for (const [index,ppm,grade,position] of [
    [0,500,'good',0], [49,990,'good',49/150], [50,1000,'medium',1/3], [51,1010,'medium',51/150],
    [100,1500,'medium',2/3], [101,1510,'poor',(2+1/400)/3], [500,5500,'poor',1]
  ]) {
    const aqi=state(String(index));
    const eco2=state(String(ppm),{unit_of_measurement:'ppm'});
    for (const result of [M.assessAirPurity(aqi,eco2),M.assessAirPurity(aqi,undefined),M.assessAirPurity(undefined,eco2,true)]) {
      assert.equal(result.grade,grade);
      assert.ok(Math.abs(result.position-position)<1e-10);
    }
    assert.equal(M.assessAirPurity(undefined,eco2).grade,'unknown');
  }
});

test('air purity handles missing, invalid and conflicting reports without replacing measurements', () => {
  const aqi=state('25');
  const eco2=state('750',{unit_of_measurement:'ppm'});
  assert.equal(M.assessAirPurity(undefined,undefined,true).grade,'unknown');
  assert.equal(M.assessAirPurity(aqi,state('unavailable')).grade,'good');
  assert.equal(M.assessAirPurity(state('unknown'),eco2,true).grade,'good');
  for (const invalid of [state('-1'),state('501'),state(' '),state('bad'),state('NaN'),state('25',{unit_of_measurement:'ppm'})]) {
    assert.equal(M.assessAirPurity(invalid,eco2,true).grade,'unknown');
    assert.equal(M.display(invalid,'aqi'),'—');
  }
  for (const invalid of [state('499'),state('5501'),state('bad'),state('750',{unit_of_measurement:'ppb'})]) {
    assert.equal(M.assessAirPurity(aqi,invalid,true).grade,'unknown');
    assert.equal(M.assessAirPurity(undefined,invalid,true).grade,'unknown');
    assert.equal(M.display(invalid,'eco2'),'—');
  }
  assert.equal(M.assessAirPurity(aqi,state('760')).grade,'unknown','mismatch within the same band');
  assert.equal(M.assessAirPurity(aqi,state('1500')).grade,'unknown','mismatch across bands');
  assert.equal(M.assessAirPurity(state('49.99'),state('1000')).grade,'good','AQI takes precedence within ppm rounding');
  assert.equal(M.display(undefined,'aqi'),'—');
  assert.equal(M.display(undefined,'eco2'),'—');
});

test('eCO2-only rating needs the verified Twinguard MQTT profile on the correct device', () => {
  const {h,d}=sample();
  d.entities.eco2='sensor.demo_eco2';
  const entry={device_id:'demo-detector',platform:'mqtt'};
  h.entities[d.entities.eco2]=entry;
  h.devices={'demo-detector':{model_id:'8750001213'}};
  assert.equal(M.isTwinguardEco2(h,d),true);
  h.devices['demo-detector']={model:'Twinguard',manufacturer:'Bosch'};
  assert.equal(M.isTwinguardEco2(h,d),true);
  h.devices['demo-detector']={name:'Twinguard'};
  assert.equal(M.isTwinguardEco2(h,d),false);
  h.devices['demo-detector']={model_id:'8750001213'};
  entry.platform='template';
  assert.equal(M.isTwinguardEco2(h,d),false);
  entry.platform='mqtt';
  h.entities[d.entities.smoke].device_id='demo-other';
  assert.equal(M.isTwinguardEco2(h,d),false);
});

test('air-quality rating defaults on and preserves an explicit opt-out during normalization', () => {
  const {c}=sample();
  assert.equal(c.air_quality_rating,true);
  assert.equal(M.normalize({...c,air_quality_rating:false}).air_quality_rating,false);
  assert.equal(M.normalize({...c,air_quality_rating:true}).air_quality_rating,true);
});

test('battery display uses raw percentages for fill and thresholds before rounding', () => {
  for (const [raw,grade,text] of [
    ['0','critical','0 %'],['19','critical','19 %'],['19.99','critical','20 %'],
    ['20','low','20 %'],['29','low','29 %'],['29.99','low','30 %'],
    ['30','normal','30 %'],['100','normal','100 %']
  ]) assert.deepEqual({...M.batteryDisplay(state(raw))},{level:Number(raw),grade,text});
  for (const input of [undefined,state('unknown'),state('unavailable'),state(''),state('0x15'),state('101'),
    state('-1'),state('20',{unit_of_measurement:'V'})]) {
    assert.deepEqual({...M.batteryDisplay(input)},{level:undefined,grade:'unknown',text:'—'});
  }
  const {h,d,c,entities}=sample();
  h.states[entities.battery]=state('19');
  assert.equal(M.batteryDisplay(h.states[entities.battery]).grade,'critical');
  assert.equal(M.summary(h,{...c,battery_warning:18}).batteries,0);
  assert.equal(M.summary(h,{...c,battery_warning:19}).batteries,1);
  h.states[entities.smoke]=state('on');
  h.states[entities.siren_state]=state('silenced');
  assert.equal(M.status(h,d,c),'smoke');
});

test('siren reports distinguish every documented mode and neutral fallbacks', () => {
  for (const [raw,status,label] of [
    ['clear','ok','Ruhe'],['pre_alarm','pre','Voralarm'],['fire','fire','Feueralarmsirene'],
    ['burglar','burglar','Einbruchalarm'],['self_test','test','Selbsttest'],['silenced','silenced','Stumm gemeldet'],
    ['unknown','unknown','Unbekannt'],['unavailable','offline','Nicht verfügbar'],
    ['unexpected','unknown','Unbekannter Sirenenstatus']
  ]) assert.deepEqual({...M.sirenReport(state(raw),true)},{status,label});
  assert.deepEqual({...M.sirenReport(undefined,false)},{status:'unknown',label:'Nicht zugeordnet'});
  assert.deepEqual({...M.sirenReport(undefined,true)},{status:'unknown',label:'Unbekannt'});
  assert.equal(M.simulatedReports('smoke').smoke.state,'on');
  assert.equal(M.simulatedReports('smoke').siren.state,'clear');
  assert.equal(M.simulatedReports('fire').smoke.state,'off');
  assert.equal(M.simulatedReports('fire').siren.state,'fire');
});
