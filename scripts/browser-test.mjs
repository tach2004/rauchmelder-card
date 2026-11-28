import {mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync,spawn} from 'node:child_process';
import assert from 'node:assert/strict';
const dir=mkdtempSync(join(tmpdir(),'smoke-card-test-'));
let browser, socket;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
try{
 const script=readFileSync('dist/rauchmelder-card.js','utf8');
 const test=String.raw`
 <script>
 const root=document.querySelector('#fixture');const result=document.querySelector('#result');
 const s=(state,attributes={})=>({state,attributes});
 const states={};const devices=Array.from({length:4},(_,i)=>{const id='demo_'+i;const entities={smoke:'binary_sensor.'+id+'_smoke',siren_state:'sensor.'+id+'_siren_state',battery:'sensor.'+id+'_battery',last_seen:'sensor.'+id+'_last_seen',temperature:'sensor.'+id+'_temperature'};states[entities.smoke]=s('off');states[entities.siren_state]=s('clear');states[entities.battery]=s('96',{unit_of_measurement:'%'});states[entities.last_seen]=s(new Date().toISOString());states[entities.temperature]=s('21.4',{unit_of_measurement:'°C'});return {id,name:'Demo '+i,x:15+i*23,y:50,entities};});
 const h={states,callService(){throw Error('unexpected service call')}};
 const assert=(x,m)=>{if(!x)throw Error(m)};
 const card=document.createElement('rauchmelder-card');root.append(card);card.setConfig({devices});card.hass=h;
 const delay=()=>new Promise(resolve=>setTimeout(resolve,100));
 (async()=>{try{await delay();const r=card.shadowRoot;
 assert(r.querySelector('.house-hint').previousElementSibling===r.querySelector('.house'),'house hint stays below markers');
 assert(r.querySelectorAll('.tile').length===4,'tiles');assert(r.querySelectorAll('.marker').length===4,'markers');
 assert(r.querySelector('.detail h2').textContent==='Demo 0','first selected');r.querySelectorAll('.marker')[2].click();assert(r.querySelector('.detail h2').textContent==='Demo 2','marker selection');
 states[devices[1].entities.smoke]=s('on');card.hass=h;assert(r.querySelectorAll('.marker')[1].dataset.status==='fire','alarm marker');assert(r.querySelector('.summary').dataset.status==='fire','global alarm');
 assert([...r.querySelectorAll('.action')].every(x=>x.disabled),'controls disabled by default');
 assert(r.querySelector('.details-extra').querySelectorAll('button').length===6,'additional entities');
 states[devices[1].entities.smoke]=s('off');
 h.entities={};
 for(const device of devices){
   const entities=device.entities;
   entities.self_test='switch.'+device.id+'_self_test';
   states[entities.self_test]=s('off');
   for(const id of Object.values(entities))h.entities[id]={device_id:device.id};
 }
 const calls=[];
 h.callService=async(domain,service,data)=>{
   calls.push({domain,service,data});
   card.setConfig({devices,controls:false});
 };
 card.setConfig({devices,controls:true});card.hass=h;
 const allTests=()=>r.querySelector('.alarm .action');
 assert(!allTests().disabled,'verified devices can request a self-test');
 window.confirm=()=>false;allTests().click();
 assert(calls.length===0,'cancelled confirmation sends no command');
 window.confirm=()=>true;allTests().click();await delay();
 assert(calls.length===1&&calls[0].domain==='switch'&&calls[0].service==='turn_on'&&calls[0].data.entity_id===devices[0].entities.self_test,'config change cancels remaining commands');
 root.style.width='390px';await delay();assert(r.querySelector('.upper').getBoundingClientRect().width<=390,'mobile layout');assert(root.scrollWidth<=392,'mobile horizontal overflow');
 const editor=document.createElement('rauchmelder-card-editor');root.append(editor);editor.setConfig({devices});editor.hass=h;assert(editor.shadowRoot.querySelectorAll('fieldset').length===4,'editor devices');let updated;editor.addEventListener('config-changed',e=>updated=e.detail.config);[...editor.shadowRoot.querySelectorAll('button')].find(x=>x.textContent.includes('Rauchmelder hinzufügen')).click();assert(updated.devices.length===5,'editor add device');
 card.remove();editor.remove();result.textContent='BROWSER_PASS';}catch(e){result.textContent='BROWSER_FAIL '+e.message;}})();
 </script>`;
 writeFileSync(join(dir,'index.html'),'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="fixture" style="width:1440px"></div><pre id="result">PENDING</pre><script>'+script+'</script>'+test);
 const cmd=process.env.CHROME_BIN||['chromium','google-chrome','chromium-browser'].find(x=>spawnSync(x,['--version'],{stdio:'ignore'}).status===0);
 assert.ok(cmd,'Chromium or Chrome must be installed');
 const profile=join(dir,'profile');
 browser=spawn(cmd,['--headless','--disable-gpu','--no-sandbox','--disable-background-networking','--disable-dev-shm-usage','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
 const portFile=join(profile,'DevToolsActivePort');
 for(let i=0;i<100&&!existsSync(portFile);i++)await sleep(100);
 assert.ok(existsSync(portFile),'Chromium debugging port unavailable');
 const port=Number(readFileSync(portFile,'utf8').split('\n')[0]);
 const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 const target=targets.find(t=>t.type==='page');assert.ok(target);
 socket=new WebSocket(target.webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
 let serial=0;
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial;const timer=setTimeout(()=>{socket.removeEventListener('message',handler);reject(Error('Browser command timed out'));},5000);function handler(event){const data=JSON.parse(event.data);if(data.id!==id)return;clearTimeout(timer);socket.removeEventListener('message',handler);if(data.error)reject(Error('Browser command failed'));else resolve(data.result);}socket.addEventListener('message',handler);socket.send(JSON.stringify({id,method,params}));});
 const frames=await send('Page.getFrameTree');
 await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
 await send('Page.setDocumentContent',{frameId:frames.frameTree.frame.id,html:readFileSync(join(dir,'index.html'),'utf8')});
 let result;
 for(let i=0;i<50;i++){await sleep(100);try{const r=await send('Runtime.evaluate',{expression:"document.querySelector('#result')?.textContent",returnByValue:true});result=r.result.value;if(result&&result!=='PENDING')break;}catch{}}
 assert.equal(result,'BROWSER_PASS');console.log('Chromium: desktop, mobile, selection, alarm states, command safeguards and editor passed (synthetic data).');
}finally{socket?.close();if(browser&&browser.exitCode===null){browser.kill();await sleep(300);}rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
