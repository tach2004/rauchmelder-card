import assert from 'node:assert/strict';

// All HA data and network responses in this benchmark are synthetic.
export async function benchmark(page,send) {
  const runs=5, updates=20, registrySize=4000;
  const results=[];
  await page.viewport(1440);
  for (const devices of [1,4,10,20]) {
    const samples=[];
    for (let run=0;run<=runs;run++) {
      await page.reload();
      await send('Performance.enable');
      const before=await send('Performance.getMetrics');
      const sample=await page.evaluate(async(devices,updates,registrySize)=>{
        const model=window.demoModel;
        const {config,hass}=window.demo.fixture(devices);
        config.controls=true;
        for(let i=0;i<registrySize;i++){
          const id='sensor.demo_benchmark_'+i;
          hass.entities[id]={entity_id:id,platform:'demo',device_id:'demo-unrelated-'+i};
          hass.states[id]={state:'0',attributes:{}};
        }
        const full=Object.values(hass.entities);
        const registerBytes=new TextEncoder().encode(JSON.stringify(full)).length;
        let requests=0, subscribers=0, statusCalls=0, reachCalls=0;
        const trackedIntervals=new Set(), nativeInterval=window.setInterval, nativeCancel=window.clearInterval;
        window.setInterval=(...args)=>{const id=nativeInterval(...args);trackedIntervals.add(id);return id;};
        window.clearInterval=id=>{trackedIntervals.delete(id);return nativeCancel(id);};
        const rawStatus=model.status, rawReach=model.reachability;
        model.status=(...args)=>{statusCalls++;return rawStatus(...args);};
        model.reachability=(...args)=>{reachCalls++;return rawReach(...args);};
        hass.callWS=async request=>{
          if(request.type!=='config/entity_registry/list') throw Error('Unexpected request');
          requests++;
          return full;
        };
        hass.user={id:'demo-benchmark-user',is_admin:true};
        const snapshot={api:1,version:'0.1.1',status:'disabled',revision:'demo',config:{enabled:false,rules:[]},
          active_sources:[],events:[]};
        hass.connection={connected:true,async subscribeMessage(receive){
          subscribers++;
          receive(snapshot);
          return ()=>subscribers--;
        }};
        const card=document.createElement('rauchmelder-card');
        const observer=new MutationObserver(()=>{});
        const start=performance.now();
        card.setConfig(config);
        card.hass=hass;
        window.demo.host.replaceChildren(card);
        await new Promise(resolve=>setTimeout(resolve,0));
        card.getBoundingClientRect();
        const load=performance.now()-start;
        const editor=document.createElement('rauchmelder-card-editor');
        const editorStart=performance.now();
        editor.setConfig(config);
        editor.hass=hass;
        window.demo.host.append(editor);
        await new Promise(resolve=>setTimeout(resolve,0));
        editor.getBoundingClientRect();
        const editorLoad=performance.now()-editorStart;
        editor.remove();
        await Promise.resolve();
        observer.observe(card.shadowRoot,{subtree:true,attributes:true,childList:true,characterData:true});
        const states={...hass.states};
        const run=(cycles,mutate)=>{
          const firstStatus=statusCalls, firstReach=reachCalls;
          const start=performance.now();
          for(let index=0;index<cycles;index++){
            mutate(index);
            card.hass={...hass,states};
          }
          return {ms:performance.now()-start,mutations:observer.takeRecords().length,
            status:statusCalls-firstStatus,reach:reachCalls-firstReach};
        };
        const device=config.devices[0];
        const set=(id,state)=>{states[id]={...states[id],state};};
        const independent=run(updates,index=>set('sensor.demo_benchmark_0',String(index)));
        const readings=run(updates,index=>set(device.entities.temperature,String(20+index%7)));
        const alarms=run(4,index=>set(device.entities.smoke,index%2 ? 'off' : 'on'));
        const requestCount=requests;
        const extra=[document.createElement('rauchmelder-card'),document.createElement('rauchmelder-card')];
        for (const other of extra) {
          other.setConfig({...config,show_relay:false});
          other.hass=hass;
          window.demo.host.append(other);
        }
        await new Promise(resolve=>setTimeout(resolve,0));
        for (const other of extra) other.remove();
        const concurrent=requests-requestCount;
        const timeouts=trackedIntervals.size;
        const beforeClose=subscribers;
        observer.disconnect();
        card.remove();
        await Promise.resolve();
        const remaining={timers:trackedIntervals.size,subscribers};
        window.setInterval=nativeInterval;window.clearInterval=nativeCancel;
        return {load,editorLoad,independent,readings,alarms,requests,concurrent,wsBytes:requests*registerBytes,
          timeouts,beforeClose,remaining,calls:hass.calls.length};
      },devices,updates,registrySize);
      assert.deepEqual(sample.remaining,{timers:0,subscribers:0});
      assert.equal(sample.calls,0);
      const after=await send('Performance.getMetrics');
      const duration=key=>1000*((after.metrics.find(x=>x.name===key)?.value ?? 0)-
        (before.metrics.find(x=>x.name===key)?.value ?? 0));
      await send('HeapProfiler.collectGarbage');
      const heap=await send('Runtime.getHeapUsage');
      if(run) samples.push({...sample,scriptMs:duration('ScriptDuration'),taskMs:duration('TaskDuration'),
        heapMiB:heap.usedSize/1048576});
    }
    const median=(values)=>{
      if(typeof values[0]==='object') return Object.fromEntries(Object.keys(values[0]).map(key=>
        [key,median(values.map(value=>value[key]))]));
      return values.toSorted((a,b)=>a-b)[Math.floor(values.length/2)];
    };
    results.push({devices,...median(samples)});
  }
  console.log(JSON.stringify({runs,updates,registrySize,results}));
}
