import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {testEditor} from './editor-browser.mjs';
import {testCard} from './card-browser.mjs';
import {benchmark} from './performance-browser.mjs';

const benchmarking = process.argv.includes('--benchmark');
const bundleArgument = process.argv.indexOf('--bundle');
const bundle = readFileSync(bundleArgument < 0 ? 'dist/rauchmelder-card.js' : process.argv[bundleArgument+1]);

const fixtureHtml = `<!doctype html><html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; img-src data: 'self'; style-src 'unsafe-inline'; connect-src 'none'">
<link rel="icon" href="data:,"><style>
*{box-sizing:border-box}html,body{margin:0}body{background:#09141b;color:#edf4fa;font-family:system-ui,sans-serif}
html.light{color-scheme:light;--card-background-color:white;--primary-text-color:#18242a;--secondary-text-color:#42515b;--divider-color:#88959b}
html.dark{color-scheme:dark;--card-background-color:#16262f;--primary-text-color:white;--secondary-text-color:#bbccd5;--divider-color:#566e79}
#fixture{width:100%;margin:auto}
</style></head><body><main id="fixture"></main>
<script type="module" src="/card.js"></script><script type="module" src="/fixture.js"></script></body></html>`;
const files = new Map([
  ['/', ['text/html; charset=utf-8', fixtureHtml]],
  ['/card.js', ['text/javascript', benchmarking ?
    Buffer.concat([bundle,Buffer.from('\nglobalThis.demoModel = Rauchmelder;')]) : bundle]],
  ['/fixture.js', ['text/javascript', readFileSync(new URL('./browser-fixture.mjs', import.meta.url))]],
  ['/local/demo.webp', ['image/webp', readFileSync('src/assets/house-cutaway.webp')]],
]);
const server = createServer((req, res) => {
  const entry = files.get(req.url);
  if (!entry) { res.writeHead(404).end(); return; }
  res.writeHead(200, {'Content-Type':entry[0]}).end(entry[1]);
});
const browserProcesses = new Set();
const profiles = [];
let socket;

async function startBrowser() {
  const executables = process.env.CHROME_BIN ? [process.env.CHROME_BIN] :
    ['google-chrome','chromium','chromium-browser'].filter(cmd =>
      spawnSync(cmd,['--version'],{stdio:'ignore',timeout:3000}).status === 0);
  assert.ok(executables.length, 'Chromium or Chrome required');
  const failures = [];
  for (const executable of executables) {
    const profile = mkdtempSync(join(tmpdir(), 'rauchmelder-test-'));
    profiles.push(profile);
    const browser = spawn(executable,['--headless','--no-sandbox','--disable-background-networking','--disable-gpu',
      '--disable-dev-shm-usage','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
    browserProcesses.add(browser);
    let failure;
    browser.once('error', error => { failure = error.code ?? 'spawn error'; });
    browser.once('exit', (code, signal) => { failure = signal ?? 'exit '+code; });
    const portFile = join(profile,'DevToolsActivePort');
    for (let i=0; i<120 && !failure; i++) {
      if (existsSync(portFile)) {
        const port = Number(readFileSync(portFile,'utf8').split('\n')[0]);
        if (Number.isInteger(port) && port>0 && port<=65535) {
          console.log('Browser: '+basename(executable));
          return port;
        }
      }
      await delay(100);
    }
    failures.push(basename(executable)+': '+(failure ?? 'startup timeout'));
    if (!failure) browser.kill();
  }
  assert.fail('Chromium startup failed ('+failures.join(', ')+')');
}

try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const port = await startBrowser();
  const targets = await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let nextId=0;
  const pending=new Map();
  const problems=[];
  socket.addEventListener('message',event=>{
    const msg=JSON.parse(event.data);
    if (pending.has(msg.id)) {
      const {resolve,reject,timer}=pending.get(msg.id);
      clearTimeout(timer); pending.delete(msg.id);
      if (msg.error) reject(Error(msg.error.message)); else resolve(msg.result);
    } else if (msg.method==='Runtime.exceptionThrown') {
      problems.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    } else if (msg.method==='Network.requestWillBeSent') {
      const url=msg.params.request.url;
      if (!url.startsWith('data:') && (!url.startsWith(origin+'/') || !files.has(new URL(url).pathname))) problems.push('Unexpected resource request');
    }
  });
  function send(method,params={}) {
    const id=++nextId;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{pending.delete(id);reject(Error('Timed out: '+method));},benchmarking ? 60000 : 15000);
      pending.set(id,{resolve,reject,timer});
      socket.send(JSON.stringify({id,method,params}));
    });
  }
  const page={
    async evaluate(fn,...args){
      const expression='('+fn.toString()+')(...'+JSON.stringify(args)+')';
      const response=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
      if(response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
      return response.result.value;
    },
    async idle(){await this.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))));},
    async viewport(width,height=1000,mobile=width<=430){await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});await this.idle();},
    async key(key,code=key,windowsVirtualKeyCode){
      await send('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode,
        ...(key.length===1 ? {text:key,unmodifiedText:key} : {})});
      await send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode});
    },
    touchEmulation(enabled){return send('Emulation.setTouchEmulationEnabled',{enabled});},
    touch(type,touchPoints){return send('Input.dispatchTouchEvent',{type,touchPoints});},
    mouse(type,params){return send('Input.dispatchMouseEvent',{type,...params});},
    async media(features){await send('Emulation.setEmulatedMedia',{features});await this.idle();},
  };
  await send('Network.enable');
  await send('Runtime.enable');
  await send('Page.navigate',{url:origin+'/'});
  const ready = async () => {
    for (let i=0; i<100; i++){
      if(await page.evaluate(()=>Boolean(window.demo && customElements.get('rauchmelder-card')))) return;
      await delay(50);
    }
    assert.fail('Fixture did not load');
  };
  page.reload = async () => {
    await page.evaluate(()=>{ delete window.demo; });
    await send('Page.reload');
    await ready();
  };
  await ready();
  if (benchmarking) {
    await benchmark(page,send);
  } else {
    await testCard(page);
    await testEditor(page);
  }
  if (process.argv.includes('--screenshots')){
    const out=process.argv[process.argv.indexOf('--screenshots')+1];
    assert.ok(out,'Provide a screenshot directory');
    mkdirSync(out,{recursive:true});
    await send('Emulation.setTimezoneOverride',{timezoneId:'UTC'});
    await page.media([{name:'prefers-reduced-motion',value:'reduce'}]);
    const capture=async(name,clip)=>{
      const {data}=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip});
      writeFileSync(join(out,name+'.png'),Buffer.from(data,'base64'));
    };
    for(const width of [1920,1440,1280,1024,768,430,390,360]){
      await page.viewport(width);
      await page.evaluate(async()=>{
        Date.now=()=>Date.UTC(2026,0,15,12,0,30);
        document.documentElement.className='dark';
        window.demo.host.style.cssText='';
        const {rooms}=customElements.get('rauchmelder-card').getStubConfig();
        const {devices}=window.demo.fixture(4).config;
        for (const [index,roomIndex] of [0,1,4,7].entries()) {
          const room=rooms[roomIndex], device=devices[index];
          Object.assign(device,{name:room.name,x:room.x,y:room.y-13,mobile_x:room.mobile_x,mobile_y:room.mobile_y-13});
          if (index!==3) Object.assign(device,{installation_date:['2020-03-14','2017-05-08','2014-11-12'][index],lifetime_years:10});
          room.device_id=device.id;
        }
        const {card,hass}=window.demo.mountCard(4,{devices,rooms});
        devices.forEach((device,index)=>{
          hass.states[device.entities.battery].state=['97','25','15','unknown'][index];
        });
        hass.states[devices[1].entities.siren_state].state='silenced';
        for (const device of devices) {
          hass.states[device.entities.smoke].attributes.friendly_name=device.name;
          hass.states[device.entities.alarm].attributes.friendly_name=device.name;
        }
        hass.user={is_admin:true};
        hass.connection={connected:true,async subscribeMessage(receive){
          const targets=devices.slice(1,3).map(device=>device.entities.alarm);
          receive({status:'active',api:1,version:'0.1.0',revision:'demo',config:{enabled:true,rules:[]},active_sources:[],
            reset:{cleared:2,pending:1},pending:[{device:devices[2].registry_id,entity:targets[1],kind:'reset',reset:true}],
            events:[{id:'demo',source:devices[0].entities.smoke,event:'smoke',time:new Date(Date.now()).toISOString(),tone:'fire',
              targets,results:{[targets[0]]:{outcome:'sent'},[targets[1]]:{outcome:'skipped',reason:'unavailable'}}}]});
          return ()=>{};
        }};
        card.hass=hass;
        await Promise.all(Array.from(card.shadowRoot.images || card.shadowRoot.querySelectorAll('img'),img=>img.decode()));
        window.scrollTo(0,0);
      });
      await page.idle();
      const rect=await page.evaluate(()=>{
        const box=window.demo.current.card.shadowRoot.querySelector('.card').getBoundingClientRect();
        return {x:Math.floor(box.x),y:Math.floor(box.y+window.scrollY),width:Math.ceil(box.width),height:Math.ceil(box.height),scale:1};
      });
      await capture('dashboard-'+width,rect);
    }
    await page.viewport(844,390,true);
    await page.evaluate(()=>{
      const {card}=window.demo.current;
      card.shadowRoot.querySelector('.details-open').click();
      window.scrollTo(0,0);
    });
    await page.idle();
    await capture('details-handy-quer',{x:0,y:0,width:844,height:390,scale:1});
  }
  assert.deepEqual(problems,[], 'Browser errors or unexpected network traffic');
  console.log(benchmarking ? 'Chromium: benchmark completed with synthetic data.' :
    'Chromium: card and editor acceptance tests passed with synthetic data.');
} finally {
  socket?.close();
  for (const browser of browserProcesses) {
    if (browser.exitCode===null && browser.signalCode===null && !browser.killed) browser.kill();
  }
  if (browserProcesses.size) await delay(300);
  server.closeAllConnections();server.close();
  for (const profile of profiles) rmSync(profile,{recursive:true,force:true,maxRetries:4,retryDelay:100});
}
