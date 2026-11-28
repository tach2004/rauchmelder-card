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
test('smoke outranks prealarm, burglary and offline',()=>{const {c,h,d,entities}=sample();h.states[entities.smoke]=state('on');h.states[entities.siren_state]=state('burglar');assert.equal(M.status(h,d,c),'fire');h.states[entities.siren_state]=state('unavailable');assert.equal(M.status(h,d,c),'fire');});
test('prealarm and test come from reported siren',()=>{const {c,h,d,entities}=sample();for(const [v,w] of [['pre_alarm','pre'],['self_test','test'],['burglar','burglar'],['fire','fire']]){h.states[entities.siren_state]=state(v);assert.equal(M.status(h,d,c),w);}});
test('battery, unknown, stale and offline states',()=>{const {c,h,d,entities}=sample();h.states[entities.battery]=state('19');assert.equal(M.status(h,d,c),'battery');h.states[entities.battery]=state('unknown');assert.equal(M.status(h,d,c),'unknown');h.states[entities.battery]=state('95');h.states[entities.last_seen]=state('2000-01-01T00:00:00Z');assert.equal(M.status(h,d,c),'offline');h.states[entities.last_seen]=state('bad');assert.equal(M.status(h,d,c),'unknown');h.states[entities.smoke]=state('unavailable');assert.equal(M.status(h,d,c),'offline');});
test('reject unknown siren enum and aggregate mixed states',()=>{const {c,h,d,entities}=sample();h.states[entities.siren_state]=state('unrecognized');assert.equal(M.status(h,d,c),'unknown');assert.equal(M.summary(h,c).offline,1);});
test('only safe supported services, disabled by default, no stop for fire',()=>{const {c,h,d,entities}=sample();assert.equal(M.command(h,d,{...c,controls:false},'burglar'),undefined);assert.equal(M.command(h,d,c,'stop'),undefined);assert.equal(M.command(h,d,c,'burglar').data.option,'burglar');assert.equal(M.command(h,d,c,'self_test').service,'turn_on');h.states[entities.siren_state]=state('burglar');assert.equal(M.command(h,d,c,'stop').data.option,'stop');h.states[entities.smoke]=state('on');assert.equal(M.command(h,d,c,'stop'),undefined);assert.equal(M.command(h,d,c,'burglar'),undefined);assert.equal(M.command(h,d,c,'self_test'),undefined);});
test('burglary stop not offered on stale data or unsupported select',()=>{const {c,h,d,entities}=sample();h.states[entities.siren_state]=state('burglar');h.states[entities.last_seen]=state(new Date(Date.now()-180000).toISOString());assert.equal(M.command(h,d,c,'stop'),undefined);h.states[entities.siren_state]=state('clear');h.states[entities.alarm]=state('stop',{options:['stop']});assert.equal(M.command(h,d,c,'burglar'),undefined);});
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
  h.states[entities.siren_state] = state('burglar', {}, new Date(Date.now() - 180000).toISOString());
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
