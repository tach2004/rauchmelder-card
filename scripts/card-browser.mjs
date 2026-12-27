import assert from 'node:assert/strict';

async function mount(page,count=4,options={}) {
  await page.evaluate(async(count,options)=>{
    window.demo.host.style.cssText='';
    const {card}=window.demo.mountCard(count,options);
    await Promise.all([...card.shadowRoot.querySelectorAll('img')].map(img=>img.decode()));
  },count,options);
  await page.idle();
}

async function geometry(page) {
  return page.evaluate(()=>{
    const {card}=window.demo.current;
    const root=card.shadowRoot;
    const box=selector=>{
      const rect=root.querySelector(selector)?.getBoundingClientRect();
      if (!rect) return null;
      return {left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,width:rect.width,height:rect.height};
    };
    const host=window.demo.host;
    return {
      host:host.clientWidth, scroll:host.scrollWidth,
      card:box('.card'), house:box('.house'), detail:box('.detail'),
      metrics:root.querySelectorAll('.metric').length,
      airTile:box('.air-purity'), temperatureTile:box('.metrics > .metric:first-child'),
      tiles:root.querySelectorAll('.tile').length, markers:root.querySelectorAll('.marker').length,
      firstMarker:box('.marker'), firstTile:box('.tile'), add:box('.add'),
      lastTile:box('.tile:nth-last-child(2)'), headerFont:getComputedStyle(root.querySelector('h1')).fontSize,
      columns:getComputedStyle(root.querySelector('.tiles')).gridTemplateColumns,
    };
  });
}

async function testLayout(page) {
  for(const width of [1920,1440,1280,1024,768,430,390,360]){
    await page.viewport(width);
    for(const count of [0,1,2,4,6,7,10]){
      await mount(page,count);
      const g=await geometry(page);
      assert.equal(g.tiles,count);assert.equal(g.markers,count);assert.equal(g.metrics,count ? 4 : 0);
      assert.ok(g.scroll<=g.host+1,'horizontal overflow at '+width);
      assert.ok(Math.abs(g.house.width/g.house.height - 1672/941)<0.08,'proportional house image');
      if(width>850){
        assert.ok(g.house.right<=g.detail.left+1,'desktop main panels are side by side');
        assert.ok(Math.abs(g.detail.width / g.house.width - 1)<0.25,'balanced desktop columns');
        if(count) {
          const ratio=g.airTile.width/g.temperatureTile.width;
          assert.ok(ratio>=2 && ratio<2.2,'air tile spans two desktop tracks');
        }
        if(width>=1280 && count===4) assert.ok(g.detail.height/g.house.height<1.25,
          'comparable house and detail heights at '+width+' px ('+g.house.height+' / '+g.detail.height+')');
        if(count===1 || count===2) assert.ok(g.firstTile.width<=320,'sparse desktop card width');
        assert.ok(g.add.width<=230 && g.add.width>100,'compact desktop add tile');
        if(count===10) assert.ok(g.lastTile.top>g.firstTile.top,'many desktop cards wrap');
      } else {
        assert.ok(g.detail.top>=g.house.bottom-1,'mobile main panels are stacked');
      }
    }
  }
  const placeholders=await page.evaluate(()=>{
    const {rooms}=customElements.get('rauchmelder-card').getStubConfig();
    const {card}=window.demo.mountCard(0,{rooms});
    const root=card.shadowRoot;
    return [root.querySelectorAll('.room-label.empty-room').length,root.querySelectorAll('.marker').length];
  });
  assert.deepEqual(placeholders,[9,0],'default rooms are visible without simulating any detectors');
  await page.viewport(1920);
  await mount(page,4,{desktop_width:950,desktop_font:90});
  const small=await geometry(page);
  await mount(page,4,{desktop_width:1680,desktop_font:135});
  const large=await geometry(page);
  assert.ok(large.card.width>small.card.width+500 && small.card.width<=951,'desktop maximum width');
  assert.ok(parseFloat(large.headerFont)>parseFloat(small.headerFont),'desktop font setting');
  await page.evaluate(()=>{window.demo.host.style.width='410px';});
  await page.idle();
  const narrow=await geometry(page);
  assert.ok(narrow.detail.top>=narrow.house.bottom-1,'narrow Sections-style container on large desktop');
  assert.ok(narrow.scroll<=narrow.host+1,'Sections card fits its container');
  await mount(page,2,{desktop_tile_width:300});
  assert.ok((await geometry(page)).firstTile.width>=299,'desktop tile width setting');
  for(const theme of ['light','dark']){
    await page.evaluate(theme=>{document.documentElement.className=theme;},theme);
    await page.viewport(390);
    await mount(page,4,{mobile_columns:2,mobile_font:110,mobile_compact:true});
    const mobile=await geometry(page);
    assert.ok(mobile.scroll<=mobile.host+1,'two-column compact overflow in '+theme);
    assert.equal(mobile.columns.trim().split(/\s+/).length,2,'compact tile columns');
  }
}

async function testLandscapeDialog(page) {
  await page.viewport(844,390,true);
  await mount(page,4,{mobile_columns:2,mobile_font:130,controls:true});
  const g=await geometry(page);
  assert.ok(g.detail.top>=g.house.bottom-1 && g.scroll<=g.host+1,'mobile landscape fits');
  const dialog=await page.evaluate(()=>{
    const {card}=window.demo.current;
    const root=card.shadowRoot;
    root.querySelector('.details-open').click();
    const popup=root.querySelector('dialog[open]');
    const footer=popup.querySelector('.device-test');
    footer.scrollIntoView({block:'end'});
    const bounds=popup.getBoundingClientRect();
    const bottom=footer.getBoundingClientRect().bottom;
    const button=footer.querySelector('button').getBoundingClientRect();
    const visible=bottom<=bounds.bottom;
    const close=popup.querySelector('.popup-head button');
    close.scrollIntoView({block:'start'});
    close.click();
    return {visible, fits:bounds.top>=0 && bounds.bottom<=innerHeight && bounds.right<=innerWidth,
      reachable:button.height>=44, closed:!popup.open};
  });
  assert.ok(dialog.visible && dialog.fits && dialog.reachable && dialog.closed,'dialog is reachable and dismissible in mobile landscape');
}

async function testSelection(page) {
  await page.viewport(1440);
  await mount(page);
  const result=await page.evaluate(async()=>{
    const {card,config,hass}=window.demo.current;
    const r=card.shadowRoot;
    const names=[];
    for(const [selector,index] of [['.marker',2],['.tile',3],['button.room-label',0]]){
      r.querySelectorAll(selector)[index].click();
      names.push(r.querySelector('.detail h2').textContent);
    }
    const house=r.querySelector('.house-image');
    const imageSizes=[];
    for(const selector of ['.house-image','.product img','.marker img']){
      const image=r.querySelector(selector);
      await image.decode();
      imageSizes.push([image.naturalWidth,image.naturalHeight,image.currentSrc.startsWith('data:image/webp;base64,')]);
    }
    const marker=r.querySelector('.marker');
    marker.focus();
    hass.states['sensor.demo_unrelated']={state:'36',attributes:{}};
    card.hass=hass;
    const unrelatedStable=marker===r.querySelector('.marker') && r.activeElement===marker;
    const temperature=config.devices[0].entities.temperature;
    hass.states[temperature]={...hass.states[temperature],state:'24.3'};
    card.hass=hass;
    const temperatureRendered=r.querySelector('.metric').textContent.includes('24,3');
    return {names,expected:[2,3,0].map(i=>config.devices[i].name),imageSizes,unrelatedStable,
      temperatureRendered,imageStable:house===r.querySelector('.house-image')};
  });
  assert.deepEqual(result.names,result.expected,'selection by house, tile and room');
  assert.deepEqual(result.imageSizes,[[1672,941,true],[768,554,true],[256,189,true]]);
  assert.ok(result.unrelatedStable && result.imageStable,'stable focus and image across HA updates');
  assert.ok(result.temperatureRendered,'live value and German number formatting');
  await page.evaluate(()=>{
    const r=window.demo.current.card.shadowRoot;
    r.querySelector('.details-open').click();
    if(!r.querySelector('dialog[open]'))throw Error('Details must open');
    if(r.querySelectorAll('.details-extra .extra-row').length!==6)throw Error('Missing detail field controls');
    r.querySelector('dialog[open]').close();
    r.querySelector('button.add').click();
    if(!r.querySelector('dialog[open]')?.textContent.match(/bearbeiten|Editor/i))throw Error('Configuration instructions in uneditable view');
    r.querySelector('dialog[open]').close();
  });
}

async function testStates(page) {
  await mount(page);
  const cases=[
    ['siren_state','pre_alarm','pre'],['siren_state','burglar','burglar'],['siren_state','self_test','test'],
    ['battery','12','battery'],['smoke','unavailable','offline'],['smoke','unknown','unknown'],
    ['smoke',null,'unknown'],['last_seen','2000-01-01T00:00:00Z','offline'],['siren_state','fire','fire'],['siren_state','silenced','silenced'],['smoke','on','smoke']
  ];
  for(const [field,value,status] of cases){
    const actual=await page.evaluate((field,value)=>{
      const {card,config,hass}=window.demo.mountCard(1);
      const id=config.devices[0].entities[field];
      if(value===null)delete hass.states[id]; else hass.states[id]={...hass.states[id],state:value};
      card.hass=hass;
      const r=card.shadowRoot;
      return {marker:r.querySelector('.marker').dataset.status,tile:r.querySelector('.tile').dataset.status,
        summary:r.querySelector('.summary').dataset.status,online:r.querySelector('[data-summary=online]').textContent};
    },field,value);
    assert.equal(actual.marker,status);assert.equal(actual.tile,status);assert.equal(actual.summary,status);
    if(['pre','burglar','test','battery','fire','smoke'].includes(status))assert.match(actual.online,/1\s*\/\s*1/);
  }
  const combined=await page.evaluate(()=>{
    const {card,config,hass}=window.demo.current;
    const ids=config.devices[0].entities;
    hass.states[ids.last_seen].state='2000-01-01T00:00:00Z';
    hass.states[ids.battery].state='8';
    card.hass=hass;
    const root=card.shadowRoot;
    return {state:root.querySelector('.summary').dataset.status, online:root.querySelector('[data-summary=online]').textContent,
      battery:root.querySelector('[data-summary=batteries]').textContent};
  });
  assert.equal(combined.state,'smoke');
  assert.match(combined.online,/0\s*\/\s*1/);
  assert.equal(combined.battery,'1','concurrent alarms, offline and low battery remain visible');
  await page.media([{name:'prefers-reduced-motion',value:'reduce'}]);
  assert.ok(await page.evaluate(()=>{
    const root=window.demo.current.card.shadowRoot;
    return [...root.querySelector('.marker').querySelectorAll('*'),root.querySelector('.marker')].every(el=>getComputedStyle(el).animationName==='none');
  }),'reduced motion suppresses marker animation');
  await page.media([]);
}

async function testAirPurity(page) {
  for (const width of [1440,360]) {
    await page.viewport(width);
    await mount(page,1,{controls:true});
    const result=await page.evaluate(()=>{
      const {card,hass,config}=window.demo.current;
      const {aqi,eco2,smoke}=config.devices[0].entities;
      const root=card.shadowRoot;
      const find=selector=>root.querySelector(selector);
      const buttons=()=>[...root.querySelectorAll('[data-air-reading]')];
      const paint=element=>getComputedStyle(element).color;
      const snapshot=()=>{
        const marker=find('.air-marker');
        const scale=find('.air-scale');
        const mark=marker?.getBoundingClientRect(), bar=scale?.getBoundingClientRect();
        return {grade:find('.air-purity').dataset.airGrade,
          label:find('.air-label')?.textContent,
          marker:Boolean(marker && !marker.hidden),
          position:marker && !marker.hidden ? (mark.left+mark.width/2-bar.left)/bar.width : null,
          colors:[...buttons().map(btn=>paint(btn.querySelector('strong'))),
            paint(find('.tile-aqi')),paint(find('.tile-aqi .icon'))],
          values:buttons().map(btn=>btn.querySelector('strong').textContent),
          animations:marker?.getAnimations().length ?? 0
        };
      };
      const set=(index,ppm)=>{
        hass.states[aqi].state=index;
        hass.states[eco2].state=ppm;
        card.hass=hass;
        return snapshot();
      };
      const liveStatus=()=>[...root.querySelectorAll('.summary,.marker,.detail,.tile,.alarm-status')]
        .map(node=>({
          status:node.dataset.status,
          color:getComputedStyle(node).getPropertyValue('--status').trim(),
          border:getComputedStyle(node).borderTopColor,
          animation:getComputedStyle(node).animationName
        }));
      const before=liveStatus();
      const good=set('0','500');
      const mediumStart=set('50','1000');
      const mediumEnd=set('100','1500');
      const poor=set('500','5500');
      const after=liveStatus();
      const alarms=find('[data-summary=alarms]').textContent;
      const bounds=buttons().map(btn=>btn.getBoundingClientRect());
      const separate=bounds[0].right<=bounds[1].left+1 && bounds.every(rect=>rect.height>=44);
      const conflict=set('25','1500');
      const fallback=set('unknown','1510');
      delete hass.devices[config.devices[0].registry_id].model_id;
      card.hass=hass;
      const unverified=snapshot();
      const invalid=set('501','5501');
      const clicked=[];
      card.addEventListener('hass-more-info',event=>clicked.push(event.detail.entityId));
      buttons().forEach(btn=>btn.click());
      set('101','1510');
      hass.states[smoke].state='on';
      card.hass=hass;
      const realSmoke=find('.summary').dataset.status;
      card.setConfig({...config,air_quality_rating:false});
      const disabled=snapshot();
      const hidden=!find('.air-scale') && !find('.air-label');
      return {before,after,alarms,separate,good,mediumStart,mediumEnd,poor,conflict,fallback,unverified,invalid,
        clicked,expectedIds:[aqi,eco2],realSmoke,disabled,hidden,calls:hass.calls.length};
    });
    assert.equal(result.good.grade,'good');
    assert.equal(result.mediumStart.grade,'medium');
    assert.equal(result.mediumEnd.grade,'medium');
    assert.equal(result.poor.grade,'poor');
    for (const [grade,label,rgb,position] of [
      [result.good,'Gut','rgb(99, 237, 140)',0],
      [result.mediumStart,'Mittel','rgb(234, 195, 75)',1/3],
      [result.mediumEnd,'Mittel','rgb(234, 195, 75)',2/3],
      [result.poor,'Schlecht','rgb(255, 80, 91)',1]
    ]) {
      assert.equal(grade.label,label);
      assert.ok(grade.marker && Math.abs(grade.position-position)<0.001);
      assert.ok(grade.colors.every(value=>value===rgb));
      assert.equal(grade.animations,0);
    }
    assert.deepEqual(result.before,result.after,'air grades never alter smoke or siren styling');
    assert.equal(result.alarms,'0');
    assert.equal(result.realSmoke,'smoke');
    assert.ok(result.separate);
    assert.deepEqual(result.clicked,result.expectedIds);
    assert.equal(result.conflict.grade,'unknown');
    assert.equal(result.conflict.marker,false);
    assert.deepEqual(result.conflict.values,['25','1.500 ppm']);
    assert.deepEqual(result.fallback.values,['—','1.510 ppm']);
    assert.equal(result.fallback.grade,'poor');
    assert.equal(result.unverified.grade,'unknown');
    assert.deepEqual(result.invalid.values,['—','—']);
    assert.equal(result.invalid.marker,false);
    assert.ok(result.hidden);
    assert.equal(result.disabled.grade,undefined);
    assert.deepEqual(result.disabled.values,['101','1.510 ppm']);
    assert.deepEqual(result.disabled.colors.slice(0,2),['rgb(173, 230, 215)','rgb(173, 230, 215)']);
    assert.equal(result.disabled.colors[3],'rgb(75, 220, 233)');
    assert.equal(result.calls,0);
  }
}

async function testBatteryAndSirenReports(page) {
  for (const width of [1440,390]) {
    await page.viewport(width);
    await mount(page,2,{mobile_compact:true,battery_warning:10});
    const result=await page.evaluate(()=>{
      const {card,hass,config}=window.demo.current;
      const root=card.shadowRoot;
      const {battery,siren_state,smoke}=config.devices[0].entities;
      const signal=()=>[...root.querySelectorAll('.detail .lqi-bars > span')].map(bar=>[bar.className,getComputedStyle(bar).backgroundColor]);
      const lqiBefore=signal();
      const batteryRows=()=>[root.querySelector('.detail .battery-row'),root.querySelector('.tile .battery-row')];
      const readings=[...['0','19','19.99','20','29','29.99','30','100','unknown','unavailable','101','0x15',null]].map(value=>{
        if (value===null) delete hass.states[battery];
        else hass.states[battery].state=value;
        card.hass=hass;
        return batteryRows().map(row=>{
          const fill=row.querySelector('.battery-fill'), text=row.querySelector('.battery-value');
          const icon=row.firstElementChild, bar=fill.parentElement;
          return {width:parseFloat(fill.style.width),actual:fill.getBoundingClientRect().width,track:bar.clientWidth,
            hidden:fill.hidden,text:text.textContent,fillColor:getComputedStyle(fill).backgroundColor,
            colors:[getComputedStyle(icon).color,getComputedStyle(text).color],neutral:getComputedStyle(row).color,
            iconPath:icon.querySelector('path').getAttribute('d'),
            ordered:bar.nextElementSibling===text && icon.nextElementSibling.textContent==='Batterie',
            visible:getComputedStyle(row).display!=='none'};
        });
      });
      const lqiAfter=signal();
      const siren=('clear pre_alarm fire burglar self_test silenced unknown unavailable unexpected'.split(' ')).map(state=>{
        hass.states[siren_state].state=state;
        card.hass=hass;
        const rows=[root.querySelector('.siren-state'),root.querySelector('.tile-siren')];
        return rows.map(row=>({status:row.dataset.status,label:row.querySelector('.siren-reading').textContent,
          color:getComputedStyle(row.querySelector('.siren-reading')).color}));
      });
      hass.states[smoke].state='on';
      hass.states[siren_state].state='silenced';
      card.hass=hass;
      const simultaneous=[root.querySelector('.summary').dataset.status,root.querySelector('.tile').dataset.status,
        root.querySelector('.tile-siren').dataset.status,root.querySelector('.alarm-status').dataset.status];
      const events=[];
      card.addEventListener('hass-more-info',event=>events.push(event.detail.entityId));
      root.querySelector('.siren-state').click();
      delete config.devices[0].entities.siren_state;
      card.setConfig(config);
      const unassigned=root.querySelector('.siren-state');
      return {readings,lqiBefore,lqiAfter,siren,simultaneous,events,expected:siren_state,
        missing:unassigned.textContent,disabled:unassigned.disabled,calls:hass.calls.length};
    });
    const grades=[
      [0,'0 %','rgb(255, 80, 91)'],[19,'19 %','rgb(255, 80, 91)'],[19.99,'20 %','rgb(255, 80, 91)'],
      [20,'20 %','rgb(243, 212, 93)'],[29,'29 %','rgb(243, 212, 93)'],[29.99,'30 %','rgb(243, 212, 93)'],
      [30,'30 %','rgb(99, 237, 140)'],[100,'100 %','rgb(99, 237, 140)'],
      ...Array(5).fill([null,'—','rgba(0, 0, 0, 0)'])
    ];
    for (const [i,[level,text,color]] of grades.entries()) {
      for (const [tile,reading] of result.readings[i].entries()) {
        assert.equal(reading.width,level??0);
        if (reading.visible) assert.ok(Math.abs(reading.actual-reading.track*(level??0)/100)<1);
        assert.equal(reading.hidden,level===null);
        assert.equal(reading.text,text);
        assert.equal(reading.fillColor,color);
        assert.deepEqual(reading.colors,[reading.neutral,reading.neutral]);
        assert.equal(reading.iconPath,'M2 7h17v10H2z M22 10v4 M5 10v4m3-4v4m3-4v4m3-4v4');
        assert.ok(reading.ordered);
        if (width>430 || !tile || (level!==null && level<20)) assert.ok(reading.visible);
      }
    }
    assert.equal(result.lqiBefore.length,4);
    assert.deepEqual(result.lqiAfter,result.lqiBefore);
    const modes=[
      ['ok','Ruhe','rgb(91, 245, 139)'],['pre','Voralarm','rgb(255, 173, 66)'],
      ['fire','Feueralarmsirene','rgb(255, 80, 91)'],['burglar','Einbruchalarm','rgb(191, 134, 255)'],
      ['test','Selbsttest','rgb(85, 198, 255)'],['silenced','Stumm gemeldet','rgb(162, 169, 176)'],
      ['unknown','Unbekannt','rgb(162, 169, 176)'],['offline','Nicht verfügbar','rgb(162, 169, 176)'],
      ['unknown','Unbekannter Sirenenstatus','rgb(162, 169, 176)']
    ];
    assert.deepEqual(result.siren,modes.map(([status,label,color])=>Array(2).fill({status,label,color})));
    assert.deepEqual(result.simultaneous,['smoke','smoke','silenced','silenced']);
    assert.deepEqual(result.events,[result.expected]);
    assert.match(result.missing,/Nicht zugeordnet/);
    assert.ok(result.disabled);
    assert.equal(result.calls,0);
  }
}

async function testRelayUi(page) {
  await page.viewport(390,844);
  await mount(page,3,{alarm_panel:'alarm_control_panel.demo_relay_panel'});
  const result=await page.evaluate(async()=>{
    const {card,config,hass}=window.demo.current;
    const owners=new Set();
    let saves=0, confirm='';
    const watchers=new Set();
    const snapshot={status:'disabled',api:1,version:'0.1.0',revision:'demo_0',config:{enabled:false,rules:[]},
      active_sources:[],events:[]};
    hass.states['alarm_control_panel.demo_relay_panel']={state:'disarmed',attributes:{}};
    const emit=()=>{for(const receive of watchers)receive(structuredClone(snapshot));};
    hass.user={is_admin:true};
    hass.connection={connected:true,async subscribeMessage(receive,req){
      if(req.type!=='rauchmelder_backend/subscribe' || req.api!==1) throw Error('Unexpected request');
      watchers.add(receive);
      receive(structuredClone(snapshot));
      return ()=>watchers.delete(receive);
    }};
    hass.callWS=async request=>{
      if(request.type==='config/entity_registry/list')return Object.values(hass.entities);
      if(request.type!=='rauchmelder_backend/save' || request.api!==1)throw Error('Unexpected request');
      if(request.revision!==snapshot.revision)throw {code:'conflict'};
      saves++;
      snapshot.config=structuredClone(request.config);
      snapshot.revision='demo_'+saves;
      snapshot.status=snapshot.config.enabled?'active':'disabled';
      emit();
      return structuredClone(snapshot);
    };
    card.hass=hass;
    const editor=document.createElement('rauchmelder-card-editor');
    editor.setConfig(config);
    window.demo.host.append(editor);
    editor.hass=hass;
    await Promise.resolve();
    const root=editor.shadowRoot;
    const section=root.querySelector('[data-section=relay]');
    const button=text=>[...section.querySelectorAll('button')].find(item=>item.textContent===text);
    const check=text=>[...section.querySelectorAll('label.check')].find(item=>item.textContent===text).querySelector('input');
    const original=window.confirm;
    window.confirm=prompt=>{confirm=prompt;return true;};
    try {
      button('Neue Regel hinzufügen').click();
      const disabledByDefault=!check('Regel aktivieren').checked;
      button('Alle weiteren Melder auswählen').click();
      check('Regel aktivieren').click();
      check('Alarmvernetzung installationsweit aktivieren').click();
      const smoke=config.devices[0].entities.smoke;
      hass.states[smoke].state='on';
      const noWriteBeforeSave=saves===0&&hass.calls.length===0;
      button('Backend-Regeln speichern').click();
      await Promise.resolve();
      const rule=snapshot.config.rules[0];
      for(const row of rule.targets)owners.add(row.device);
      const linked=rule.targets.length===2&&!owners.has(rule.source.device);
      const dashboard=card.shadowRoot.querySelector('.relay').textContent;
      snapshot.revision='demo_external';
      emit();
      const stale=button('Backend-Regeln speichern').disabled;
      const watcherCount=watchers.size;
      root.querySelector('[data-section=visual-test]').open=true;
      root.querySelector('[data-action=start-preview]').click();
      const sim=root.querySelector('[data-input=preview-relay]');
      sim.value='partial'; sim.dispatchEvent(new Event('change'));
      const preview=root.querySelector('.preview-frame rauchmelder-card');
      const report=preview.shadowRoot.querySelector('.relay').textContent;
      const isolated=watchers.size===watcherCount&&saves===1&&hass.calls.length===0;
      card.setConfig({...config,show_relay:false});
      await Promise.resolve();
      const hidden=!card.shadowRoot.querySelector('.relay')&&snapshot.config.enabled;
      return {disabledByDefault,noWriteBeforeSave,linked,dashboard,stale,report,isolated,hidden,confirm};
    } finally {window.confirm=original;editor.remove();}
  });
  assert.ok(result.disabledByDefault&&result.noWriteBeforeSave&&result.linked&&result.stale&&result.isolated&&result.hidden);
  assert.match(result.confirm,/Quelle meldet bereits Alarm/);
  assert.match(result.dashboard,/Betriebsbereit.*Karte 0\.1\.8 · Backend 0\.1\.0/);
  assert.match(result.report,/Teilweise fehlgeschlagen/);

  await mount(page,1);
  const compatibility=await page.evaluate(async()=>{
    const {card,hass}=window.demo.current;
    const label=()=>card.shadowRoot.querySelector('.relay').textContent;
    hass.connection={connected:true,async subscribeMessage(){throw {code:'unknown_command'};}};
    card.hass=hass;
    await new Promise(resolve=>setTimeout(resolve,0));
    const missing=label();
    hass.connection={connected:true,async subscribeMessage(receive){receive({api:2});return ()=>{};}};
    card.hass=hass;
    await new Promise(resolve=>setTimeout(resolve,0));
    return {missing,incompatible:label(),manual:!!card.shadowRoot.querySelector('.alarm'),calls:hass.calls.length};
  });
  assert.match(compatibility.missing,/Backend nicht installiert/);
  assert.match(compatibility.incompatible,/Inkompatible Backend-Version/);
  assert.ok(compatibility.manual);
  assert.equal(compatibility.calls,0);
}

async function testNotificationEditor(page) {
  await page.viewport(390,844);
  await mount(page,4);
  const result=await page.evaluate(async()=>{
    const {config,hass}=window.demo.current;
    const makeSource=device=>({
      device:hass.entities[device.entities.smoke].device_id,
      smoke:device.entities.smoke,
      siren:device.entities.siren_state,
      alarm:device.entities.alarm
    });
    const first=config.devices[0], second=config.devices[1];
    const firstSource=makeSource(first), secondSource=makeSource(second);
    const snapshot={
      revision:'notification-editor-demo',
      status:'active',
      config:{enabled:true,rules:[
        {id:'pre-first',event:'pre_alarm',source:firstSource,enabled:true,ios_interruption_level:'active'},
        {id:'fire-first',event:'fire',source:firstSource,enabled:true,ios_interruption_level:'critical'}
      ]}
    };
    hass.user={is_admin:true};
    hass.connection={connected:true,async subscribeMessage(receive,request){
      if(request.type!=='rauchmelder_backend/notifications/subscribe'||request.api!==1)
        throw {code:'unknown_command'};
      receive(structuredClone(snapshot));
      return ()=>{};
    }};
    let saveRequest;
    hass.callWS=async request=>{
      if(request.type==='config/entity_registry/list')
        return Object.entries(hass.entities).map(([entity_id,entry])=>({...entry,entity_id}));
      if(request.type==='rauchmelder_backend/notifications/save') {
        saveRequest=structuredClone(request);
        return {revision:'notification-editor-saved',status:'active',config:structuredClone(request.config)};
      }
      throw {code:'unknown_command'};
    };
    const editor=document.createElement('rauchmelder-card-editor');
    editor.setConfig(config);
    document.body.append(editor);
    editor.hass=hass;
    await new Promise(resolve=>setTimeout(resolve,0));
    const view=editor.notificationsEditor?.view;
    if(!view) throw Error('HA notification editor did not mount');
    const groupForEvent=event=>[...view.querySelectorAll('fieldset')]
      .find(fieldset=>fieldset.querySelector('select')?.value===event);
    const sourceCheckbox=(fieldset,name)=>[...fieldset.querySelectorAll('label.check')]
      .find(label=>label.textContent.trim()===name)?.querySelector('input[type=checkbox]');
    const preAlarmFirst=sourceCheckbox(groupForEvent('pre_alarm'),first.name);
    const fireFirst=sourceCheckbox(groupForEvent('fire'),first.name);
    const addRuleButton=[...view.querySelectorAll('button')]
      .find(button=>button.textContent==='Neue Benachrichtigungsregel');
    addRuleButton.click();
    let smokeGroup=groupForEvent('smoke');
    const smokeFirst=sourceCheckbox(smokeGroup,first.name);
    const smokeSecond=sourceCheckbox(smokeGroup,second.name);
    const smokeFirstSelected=smokeFirst.checked;
    const smokeSecondInitiallySelected=smokeSecond.checked;
    smokeSecond.click();
    smokeGroup=groupForEvent('smoke');
    const enableRule=[...smokeGroup.querySelectorAll('label.check')]
      .find(label=>label.textContent.trim()==='Regel aktivieren')?.querySelector('input');
    const smokeRuleInitiallyEnabled=enableRule.checked;
    enableRule.click();
    const beforeSave={
      smokeFirst:smokeFirstSelected,
      smokeSecond:sourceCheckbox(groupForEvent('smoke'),second.name).checked,
      smokeSecondInitiallySelected,
      smokeRuleInitiallyEnabled,
      preAlarmFirst:sourceCheckbox(groupForEvent('pre_alarm'),first.name).checked,
      fireFirst:sourceCheckbox(groupForEvent('fire'),first.name).checked,
      groupEvents:[...view.querySelectorAll('fieldset')].map(fieldset=>fieldset.querySelector('select')?.value).sort()
    };
    const saveButton=[...view.querySelectorAll('button')].find(button=>button.textContent.includes('Benachrichtigungen speichern'));
    saveButton.click();
    await new Promise(resolve=>setTimeout(resolve,0));
    editor.remove();
    const rules=saveRequest?.config?.rules??[];
    const enabledSmoke=rules.filter(rule=>rule.event==='smoke'&&rule.enabled);
    const enabledSecondEvents=rules.filter(rule=>rule.source.device===secondSource.device&&rule.enabled);
    const enabledFirstEvents=rules.filter(rule=>rule.source.device===firstSource.device&&rule.enabled);
    const firstPre=rules.find(rule=>rule.event==='pre_alarm'&&rule.source.device===firstSource.device);
    const firstFire=rules.find(rule=>rule.event==='fire'&&rule.source.device===firstSource.device);
    const smokeFirstRule=rules.find(rule=>rule.event==='smoke'&&rule.source.device===firstSource.device);
    const smokeSecondRule=rules.find(rule=>rule.event==='smoke'&&rule.source.device===secondSource.device);
    return {
      beforeSave,
      sourceIds:[firstSource.device,secondSource.device].sort(),
      smokeSources:enabledSmoke.map(rule=>rule.source.device).sort(),
      secondEnabledEvents:enabledSecondEvents.map(rule=>rule.event).sort(),
      firstEnabledEvents:enabledFirstEvents.map(rule=>rule.event).sort(),
      preservedFirstPriorities:[firstPre?.ios_interruption_level,firstFire?.ios_interruption_level],
      newSmokePriorities:[smokeFirstRule?.ios_interruption_level,smokeSecondRule?.ios_interruption_level],
      saveType:saveRequest?.type
    };
  });
  assert.equal(result.beforeSave.smokeFirst,true,'The newly created smoke rule must have its initial source checked');
  assert.equal(result.beforeSave.smokeSecondInitiallySelected,false,'An additional source starts unchecked');
  assert.equal(result.beforeSave.smokeRuleInitiallyEnabled,false,'A newly created rule starts disabled as before');
  assert.equal(result.beforeSave.smokeSecond,true,'The second source can be selected independently by checkbox');
  assert.equal(result.beforeSave.preAlarmFirst,true,'The existing pre-alarm source must remain selected');
  assert.equal(result.beforeSave.fireFirst,true,'The existing fire-alarm source must remain selected');
  assert.deepEqual(result.beforeSave.groupEvents,['fire','pre_alarm','smoke'],
    'Each created rule must keep its own selected event');
  assert.deepEqual(result.smokeSources,result.sourceIds,
    'One smoke rule must save one backend source rule for each selected detector');
  assert.deepEqual(result.secondEnabledEvents,['smoke'],
    'Selecting two smoke sources must not create pre-alarm or fire rules for the second source');
  assert.deepEqual(result.firstEnabledEvents,['fire','pre_alarm','smoke'],
    'Existing event rules must remain separate when a new smoke rule is created');
  assert.deepEqual(result.preservedFirstPriorities,['active','critical'],
    'Existing per-event interruption levels must not be overwritten');
  assert.deepEqual(result.newSmokePriorities,['inherit','inherit'],
    'Additional sources inherit the priority of their own event rule');
  assert.equal(result.saveType,'rauchmelder_backend/notifications/save');
}
async function testNotificationDashboard(page) {
  await page.viewport(390,844);
  await mount(page,1,{show_relay:false,show_notifications:true});
  const result=await page.evaluate(async()=>{
    const {card,hass}=window.demo.current;
    const watchers=new Set();
    const requests=[];
    const snapshot={
      revision:'notify-demo',
      status:'active',
      initialized:true,
      active_rules:1,
      config:{enabled:true,rules:[{id:'notify-smoke',event:'smoke',enabled:true,source:{device:'demo'}}]},
      history:[{
        event_id:'e'.repeat(32),event_type:'smoke',source_entity:'binary_sensor.demo_smoke',
        source_name:'Demo Melder',source_device:'demo',source_state:'on',
        occurred_at:'2026-12-24T11:30:00+00:00',status:'sent',
        target:'notify.demo_phone',reported_at:'2026-12-24T11:30:01+00:00'
      }]
    };
    hass.user={is_admin:true};
    hass.connection={connected:true,async subscribeMessage(receive,request){
      if(request.type!=='rauchmelder_backend/notifications/subscribe'||request.api!==1)
        throw {code:'unknown_command'};
      watchers.add(receive);
      receive(structuredClone(snapshot));
      return ()=>watchers.delete(receive);
    }};
    card.hass=hass;
    await new Promise(resolve=>setTimeout(resolve,0));
    // The card's startup entity-registry lookup also uses callWS. Install the
    // reset-only mock after startup so the assertion counts only reset calls.
    hass.callWS=async request=>{
      requests.push(request);
      if(request.type!=='rauchmelder_backend/notifications/reset'||request.api!==1)
        throw Error('Unexpected request');
      const cleared=snapshot.history.length;
      snapshot.history=[];
      watchers.forEach(receive=>receive(structuredClone(snapshot)));
      return {cleared};
    };
    const section=card.shadowRoot.querySelector('.notification-dashboard');
    const active=section?.textContent??'';
    snapshot.history[0].status='unconfirmed';
    watchers.forEach(receive=>receive(structuredClone(snapshot)));
    const unconfirmed=section?.textContent??'';
    const connected=watchers.size===1;
    const cancel=window.confirm;
    let confirmationText='';
    window.confirm=message=>{confirmationText=message;return false;};
    section.querySelector('[data-action=reset-notification-history]').click();
    await new Promise(resolve=>setTimeout(resolve,0));
    const canceled=requests.length===0;
    window.confirm=message=>{confirmationText=message;return true;};
    section.querySelector('[data-action=reset-notification-history]').click();
    await new Promise(resolve=>setTimeout(resolve,0));
    const afterReset=section?.textContent??'';
    const resetDisabled=section.querySelector('[data-action=reset-notification-history]')?.disabled;
    const historyEmpty=snapshot.history.length===0;
    const resetRequests=requests.filter(request=>request.type==='rauchmelder_backend/notifications/reset');
    window.confirm=cancel;
    card.setConfig({...window.demo.current.config,show_notifications:false});
    const hidden=!card.shadowRoot.querySelector('.notification-dashboard');
    return {active,unconfirmed,connected,hidden,watchers:watchers.size,canceled,confirmationText,
      resetRequests,afterReset,resetDisabled,historyEmpty};
  });
  assert.match(result.active,/Betriebsbereit/);
  assert.match(result.active,/1 aktivierte Regel/);
  assert.match(result.active,/Rauch erkannt/);
  assert.match(result.active,/Demo Melder/);
  assert.match(result.active,/Notify-Service erfolgreich ausgeführt/);
  assert.match(result.active,/notify.demo_phone/);
  assert.match(result.unconfirmed,/Keine Erfolgsrückmeldung erhalten/);
  assert.ok(result.canceled,'Notification history reset must be cancellable: '+JSON.stringify({canceled:result.canceled,requests:result.requests,confirmationText:result.confirmationText}));
  assert.match(result.confirmationText,/Benachrichtigungsverlauf in dieser Karte/);
  assert.match(result.confirmationText,/HA-Mitteilungen.*Handy-Pushs.*Alarmvernetzung/);
  assert.deepEqual(result.resetRequests,[{type:'rauchmelder_backend/notifications/reset',api:1}]);
  assert.match(result.afterReset,/1 Verlaufseintrag gelöscht/);
  assert.ok(result.resetDisabled&&result.historyEmpty);
  assert.ok(result.connected&&result.hidden&&result.watchers===0,
    'Notification dashboard must connect independently and release its subscription when hidden');
}
async function testSirenQueryAndReset(page) {
  for (const width of [1440,390]) {
    await page.viewport(width,844);
    await mount(page,4,{controls:true});
    const outcome=await page.evaluate(async()=>{
      const {card,config,hass}=window.demo.current;
      const root=card.shadowRoot;
      const [a,b,c,d]=config.devices;
      const base='demo-instance/Demo Renamed Detector';
      const manual='demo-other/Demo Manual Detector/get';
      b.alarm_query_topic=manual;
      d.registry_id=c.registry_id;
      d.entities={...c.entities};
      const actions=[];
      const snapshot={status:'active',api:1,version:'0.1.1',revision:'demo_0',
        config:{enabled:true,rules:[]},active_sources:[],events:[]};
      hass.user={is_admin:true};
      const hCalls=hass.callService;
      hass.callService=async(domain,service,data)=>{
        actions.push([domain,service,data]);
        if (domain==='mqtt' && data.topic===manual || domain==='select' && data.entity_id===b.entities.alarm) {
          throw Error('Simulated service failure');
        }
        await hCalls.call(hass,domain,service,data);
      };
      hass.connection={connected:true,async subscribeMessage(receive){receive(snapshot);return ()=>{};}};
      hass.callWS=async query=>{
        if (query.type==='config/entity_registry/list')return Object.values(hass.entities);
        if (query.type==='mqtt/device/debug_info') return {entities:query.device_id===a.registry_id ? [
          {entity_id:a.entities.alarm,discovery_data:{payload:{cmd_t:base+'/set'}}},
          {entity_id:a.entities.siren_state,discovery_data:{payload:{stat_t:base}}}
        ] : []};
        if (query.type==='rauchmelder_backend/reset') {
          actions.push(['reset']);
          return {cleared:2,pending:1};
        }
        throw Error('Unexpected request');
      };
      card.setConfig(config);
      card.hass=hass;
      const idle=()=>new Promise(resolve=>setTimeout(resolve,0));
      const button=(container,action)=>container.querySelector('[data-action='+action+']');
      const group=root.querySelector('.alarm-actions');
      const prompts=[];
      const confirm=window.confirm;
      window.confirm=prompt=>{prompts.push(prompt);return true;};
      try {
        await idle();
        const passive=actions.length;
        root.querySelector('.single-open').click();
        const single=root.querySelector('.single-actions');
        button(single,'query-siren').click();
        await idle();
        button(single,'stop').click();
        await idle();
        const singleCalls=actions.splice(0);
        root.querySelector('dialog[open]').close();
        root.querySelector('.group-open').click();
        const groupDialog=root.querySelector('dialog[open]');
        const boxes=groupDialog.querySelectorAll('input[type=checkbox]');
        for (const [index,box] of [...boxes].entries()) if (index!==1 && box.checked) box.click();
        if (!boxes[1].checked) boxes[1].click();
        groupDialog.querySelector('.use-selection').click();
        button(group,'query-siren').click();
        await idle();
        button(group,'stop').click();
        await idle();
        const freeCalls=actions.splice(0);
        root.querySelector('.all-open').click();
        button(group,'query-siren').click();
        await idle();
        const groupCalls=actions.splice(0);
        const feedback=root.querySelector('.alarm .message').textContent;
        button(group,'stop').click();
        await idle();
        const stopCalls=actions.splice(0);
        const stopFeedback=root.querySelector('.alarm .message').textContent;
        button(root,'reset-relay').click();
        await idle();
        const resetCalls=actions.splice(0);
        const editor=document.createElement('rauchmelder-card-editor');
        editor.setConfig(config);
        window.demo.host.append(editor);
        editor.hass=hass;
        const editorRoot=editor.shadowRoot;
        editorRoot.querySelector('[data-section=visual-test]').open=true;
        editorRoot.querySelector('[data-action=start-preview]').click();
        const relay=editorRoot.querySelector('[data-input=preview-relay]');
        relay.value='reset_pending';
        relay.dispatchEvent(new Event('change'));
        const preview=editorRoot.querySelector('.preview-frame rauchmelder-card').shadowRoot;
        const disabled=[button(preview,'query-siren'),button(preview,'reset-relay')].every(item=>item.disabled);
        const matchedPreview=/Rücksetzung ausstehend/.test(preview.querySelector('.relay').textContent);
        editor.remove();
        const previewCalls=actions.length;
        b.alarm_query_topic=base+'/get';
        card.setConfig(config);
        card.hass=hass;
        root.querySelector('.alarm-actions [data-action=query-siren]').click();
        await idle();
        const collision=actions.length===0 &&
          root.querySelector('.alarm .message').textContent.includes('Topic ist mehreren Geräten zugeordnet');
        return {passive,singleCalls,freeCalls,groupCalls,stopCalls,resetCalls,feedback,stopFeedback,disabled,
          matchedPreview,previewCalls,prompts,base,manual,collision,
          overflow:root.querySelector('.card').scrollWidth>root.querySelector('.card').clientWidth+1};
      } finally {window.confirm=confirm;}
    });
    const query=topic=>['mqtt','publish',{topic,payload:'{"alarm":""}',qos:0,retain:false}];
    assert.equal(outcome.passive,0);
    assert.deepEqual(outcome.singleCalls[0],query(outcome.base+'/get'));
    assert.equal(outcome.singleCalls.length,2);
    assert.deepEqual(outcome.freeCalls[0],query(outcome.manual));
    assert.equal(outcome.freeCalls.length,2);
    assert.deepEqual(outcome.groupCalls,[query(outcome.base+'/get'),query(outcome.manual)]);
    assert.match(outcome.feedback,/übermittelt \(1\)[\s\S]*Fehlgeschlagen \(1\)[\s\S]*Übersprungen \(2\)[\s\S]*unbestätigt/);
    assert.deepEqual(outcome.stopCalls.at(-1),['reset']);
    assert.ok(outcome.stopCalls.slice(0,-1).every(([domain,service,data])=>domain==='select'&&service==='select_option'&&data.option==='stop'));
    assert.match(outcome.stopFeedback,/Fehlgeschlagen \(1\)[\s\S]*Rücksetzung teilweise abgeschlossen/);
    assert.deepEqual(outcome.resetCalls,[['reset']]);
    assert.ok(outcome.prompts.some(prompt=>/installationsweit/.test(prompt)));
    assert.equal(outcome.previewCalls,0);
    assert.ok(outcome.disabled&&outcome.matchedPreview&&!outcome.overflow);
    assert.ok(outcome.collision);
  }
}

async function testActions(page){
  await mount(page);
  assert.ok(await page.evaluate(()=>[...window.demo.current.card.shadowRoot.querySelectorAll('[data-action]')].filter(el=>['stop','self_test','burglar'].includes(el.dataset.action)).every(el=>el.disabled)),'controls disabled by default');
  await mount(page,4,{controls:true});
  await page.evaluate(()=>{
    const {card,hass,config}=window.demo.current;
    const root=card.shadowRoot;
    const selfTest=()=>root.querySelector('.alarm [data-action=self_test]');
    if(selfTest().disabled)throw Error('Group self-test unexpectedly disabled');
    window.confirm=()=>false;
    selfTest().click();
    if(hass.calls.length)throw Error('Service sent after cancellation');
    window.confirm=()=>true;
    hass.callService=async(domain,service,data)=>{
      hass.calls.push({domain,service,data});
      card.setConfig({...config,controls:false});
    };
    selfTest().click();
  });
  await page.idle();
  const aborted=await page.evaluate(()=>window.demo.current.hass.calls);
  assert.equal(aborted.length,1,'configuration change cancels remaining group commands');
  assert.equal(aborted[0].domain,'switch');assert.equal(aborted[0].service,'turn_on');
  await mount(page,4,{controls:true});
  await page.evaluate(()=>{
    const {card,hass}=window.demo.current;
    hass.callService=async(domain,service,data)=>{
      hass.calls.push({domain,service,data});
      if(hass.calls.length===2)throw Error('Simulated transport failure');
    };
    card.shadowRoot.querySelector('.alarm [data-action=burglar]').click();
  });
  await page.idle();
  const result=await page.evaluate(()=>({
    calls:window.demo.current.hass.calls,
    message:window.demo.current.card.shadowRoot.querySelector('.message')?.textContent,
  }));
  assert.ok(result.calls.length>=2);
  assert.ok(result.calls.every(c=>c.data.option==='burglar'));
  assert.match(result.message,/fehlgeschlagen|abgebrochen/i,'partial group failure is visible');
  await mount(page,2,{controls:true});
  await page.evaluate(()=>{
    const {card,config,hass}=window.demo.current;
    window.confirm=()=>{
      hass.states[config.devices[0].entities.smoke].state='on';
      card.hass=hass;
      return true;
    };
    card.shadowRoot.querySelector('.alarm [data-action=self_test]').click();
  });
  assert.equal(await page.evaluate(()=>window.demo.current.hass.calls.length),1,'newly blocked melder skipped while remaining eligible melder receives command');
  await mount(page,1,{controls:true});
  const single=await page.evaluate(async()=>{
    const {card,hass,config}=window.demo.current;
    window.confirm=()=>true;
    card.shadowRoot.querySelector('.single-open').click();
    card.shadowRoot.querySelector('.single-actions [data-action=self_test]').click();
    await Promise.resolve();
    return {calls:hass.calls,expected:config.devices[0].entities.self_test,state:card.shadowRoot.querySelector('.summary').dataset.status};
  });
  assert.equal(single.calls.length,1);
  assert.equal(single.calls[0].data.entity_id,single.expected);
  assert.equal(single.state,'ok','HA state remains independent from service acknowledgement');
  await mount(page,4,{controls:true});
  const group=await page.evaluate(async()=>{
    const {card,hass,config}=window.demo.current;
    config.devices[1].group_enabled=false;
    card.setConfig(config);
    card.shadowRoot.querySelector('.alarm [data-action=self_test]').click();
    await new Promise(resolve=>setTimeout(resolve,0));
    return {targets:hass.calls.map(c=>c.data.entity_id),expected:config.devices.filter(d=>d.group_enabled!==false).map(d=>d.entities.self_test)};
  });
  assert.deepEqual(group.targets,group.expected,'only participating group members receive a command');

}

async function testManualOptions(page) {
  for (const option of ['pre_alarm','fire','burglar','stop','self_test']) {
    await mount(page,1,{controls:true});
    const outcome=await page.evaluate(async option=>{
      const {card,hass,config}=window.demo.current;
      const root=card.shadowRoot;
      const entities=config.devices[0].entities;
      if (option==='stop') {
        hass.states[entities.siren_state].state='burglar';
        card.hass=hass;
      }
      let prompt='';
      window.confirm=message=>{prompt=message;return true;};
      root.querySelector('.single-open').click();
      root.querySelector('.single-actions [data-action='+option+']').click();
      await new Promise(resolve=>setTimeout(resolve,0));
      const immediate=root.querySelector('.summary').dataset.status;
      const receipt=root.querySelector('.detail .request-note').textContent;
      const command=hass.calls[0];
      const selector=hass.states[entities.alarm];
      return {prompt,count:hass.calls.length,command,immediate,receipt,
        selectState:selector.state,options:selector.attributes.options};
    },option);
    assert.equal(outcome.count,1);
    assert.equal(outcome.selectState,'unknown');
    assert.deepEqual(outcome.options,['stop','pre_alarm','fire','burglar']);
    assert.match(outcome.prompt,/Ansteuern:/);
    assert.equal(outcome.command.data.option,option==='self_test' ? undefined : option);
    assert.equal(outcome.command.service,option==='self_test' ? 'turn_on' : 'select_option');
    assert.match(outcome.receipt,/unbestätigt/);
    assert.equal(outcome.immediate,option==='stop' ? 'burglar' : 'ok','command receipt does not mutate reported state');
    if (option==='fire') assert.match(outcome.prompt,/Manueller Test/);
  }
  await mount(page,2,{controls:true});
  const options=['pre_alarm','fire','burglar','stop'];
  const all=await page.evaluate(async options=>{
    const {card,hass,config}=window.demo.current;
    window.confirm=()=>true;
    for (const option of options) {
      card.shadowRoot.querySelector('.alarm [data-action='+option+']').click();
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    return {calls:hass.calls,ids:config.devices.map(device=>device.entities.alarm)};
  },options);
  assert.deepEqual(all.calls,options.flatMap(option=>all.ids.map(entity_id=>({
    domain:'select',service:'select_option',data:{entity_id,option}
  }))));
  await mount(page,4,{controls:true});
  const group=await page.evaluate(async()=>{
    const {card,hass,config}=window.demo.current;
    const devices=config.devices;
    hass.states[devices[1].entities.siren_state].state='burglar';
    hass.states[devices[2].entities.smoke].state='unavailable';
    card.hass=hass;
    let prompt='';
    window.confirm=message=>{prompt=message;return true;};
    let inflight=false;
    hass.callService=async(domain,service,data)=>{
      hass.calls.push({domain,service,data});
      inflight=card.shadowRoot.querySelector('.alarm [data-action=burglar]')
        .nextElementSibling.textContent.includes('bereits ausgeführt');
      if (hass.calls.length===1) throw Error('Synthetic failure');
    };
    card.shadowRoot.querySelector('.alarm [data-action=burglar]').click();
    await new Promise(resolve=>setTimeout(resolve,0));
    return {prompt,inflight,calls:hass.calls,message:card.shadowRoot.querySelector('.alarm .message').textContent};
  });
  assert.equal(group.calls.length,2);
  assert.match(group.prompt,/Überspringen/);
  assert.match(group.prompt,/bereits gemeldet/);
  assert.match(group.prompt,/nicht erreichbar/);
  assert.ok(group.inflight);
  assert.match(group.message,/Übermittelt \(1\)/);
  assert.match(group.message,/Fehlgeschlagen \(1\)/);
  assert.match(group.message,/Übersprungen \(2\)/);
}

async function testCommandEntityLifecycle(page) {
  await mount(page,1,{controls:true});
  const result=await page.evaluate(async()=>{
    const {card,hass,config}=window.demo.current;
    const root=card.shadowRoot;
    const {alarm,siren_state}=config.devices[0].entities;
    const selector=hass.states[alarm];
    const report=hass.states[siren_state];
    root.querySelector('.details-open').click();
    const details=root.querySelector('dialog[open]');
    const label=[...details.querySelectorAll('.extra-row')].find(row=>row.textContent.includes('Alarmsteuerung'));
    const detailsLabel=label?.textContent;
    details.close();
    window.confirm=()=>true;
    root.querySelector('.single-open').click();
    const fire=root.querySelector('.single-actions [data-action=fire]');
    const status=()=>root.querySelector('.summary').dataset.status;
    const publish=()=>{card.hass=hass;};
    const traces=[];
    const collect=()=>traces.push({
      status:status(), online:root.querySelector('[data-summary=online]').textContent,
      calls:hass.calls.length, fireAllowed:!fire.disabled
    });
    const click=async()=>{
      fire.click();
      await new Promise(resolve=>setTimeout(resolve,0));
      collect();
    };

    await click();
    selector.state='fire';
    publish();
    collect();
    report.state='fire';
    publish();
    collect();
    selector.state='unknown';
    publish();
    collect();
    const feedback=root.querySelector('dialog[open] .message').textContent;
    const sirenLabel=root.querySelector('.siren-state').textContent;
    const stopAllowed=!root.querySelector('.single-actions [data-action=stop]').disabled;
    report.state='clear';
    publish();
    collect();
    await click();
    return {detailsLabel,traces,feedback,sirenLabel,stopAllowed,alarm,calls:hass.calls};
  });
  assert.match(result.detailsLabel,/Alarmsteuerung.*Befehlsentität/);
  assert.deepEqual(result.traces,[
    {status:'ok',online:'1 / 1',calls:1,fireAllowed:true},
    {status:'ok',online:'1 / 1',calls:1,fireAllowed:true},
    {status:'fire',online:'1 / 1',calls:1,fireAllowed:false},
    {status:'fire',online:'1 / 1',calls:1,fireAllowed:false},
    {status:'ok',online:'1 / 1',calls:1,fireAllowed:true},
    {status:'ok',online:'1 / 1',calls:2,fireAllowed:true}
  ]);
  assert.match(result.feedback,/Übermittelt \(1\)[\s\S]*Fehlgeschlagen \(0\)/);
  assert.match(result.sirenLabel,/Feueralarm/);
  assert.ok(result.stopAllowed);
  assert.deepEqual(result.calls,Array(2).fill({
    domain:'select',service:'select_option',data:{entity_id:result.alarm,option:'fire'}
  }));
}

async function testRegistryDuplicatesAndPanel(page) {
  await mount(page,2,{controls:true});
  const result=await page.evaluate(async()=>{
    const {card,hass,config}=window.demo.current;
    const root=card.shadowRoot;
    const d=config.devices[0];
    const original=d.entities.self_test;
    const renamed='switch.demo_renamed_test';
    const entity=d.entities.self_test=renamed;
    hass.states[entity]=hass.states[original];
    hass.entities[entity]={device_id:d.registry_id};
    const full=Object.entries(hass.entities).map(([entity_id,entry])=>({entity_id,...entry}));
    full.find(entry=>entry.entity_id===entity).original_name='self_test';
    hass.callWS=async ({type})=>{
      if (type!=='config/entity_registry/list') throw Error('Unexpected request');
      return full;
    };
    card.setConfig(config);
    card.hass=hass;
    await new Promise(resolve=>setTimeout(resolve,0));
    const single=root.querySelector('.single-actions [data-action=self_test]');
    const registered=!single.disabled;
    hass.entities={...hass.entities,[entity]:{device_id:'demo-foreign'}};
    card.hass=hass;
    const foreign=root.querySelector('.single-actions [data-action=self_test]').disabled;
    const duplicate={...d,id:'demo-duplicate',name:'Demo Kopie',entities:{...d.entities}};
    config.devices.push(duplicate);
    const panel='alarm_control_panel.demo_alarm';
    config.alarm_panel=panel;
    config.panel_controls=true;
    hass.states[panel]={state:'pending',attributes:{supported_features:5}};
    card.setConfig(config);
    const count=root.querySelector('[data-summary=online]').textContent;
    const pendingLabel=root.querySelector('.alarm-panel').textContent;
    hass.states[panel].state='disarmed';
    card.hass=hass;
    const panelLabel=root.querySelector('.alarm-panel').textContent;
    let native='';
    card.addEventListener('hass-more-info',event=>{native=event.detail.entityId;},{once:true});
    root.querySelector('.alarm-panel button').click();
    const duplicateNotice=root.querySelector('.all > .duplicate-note').textContent;
    const blocked=root.querySelector('.single-actions [data-action=burglar]').nextElementSibling.textContent;
    card.setConfig({...config,show_alarm_panel:false});
    return {registered,foreign,count,pendingLabel,panelLabel,native,panel,duplicateNotice,blocked,
      hidden:!root.querySelector('.alarm-panel'),calls:hass.calls.length};
  });
  assert.ok(result.registered && result.foreign);
  assert.match(result.count,/2 \/ 2/);
  assert.match(result.duplicateNotice,/doppelte Zuordnung/);
  assert.match(result.blocked,/Doppelte/);
  assert.match(result.pendingLabel,/Auslöseverzögerung.*Unscharf/);
  assert.match(result.panelLabel,/Anwesend, Nachtmodus/);
  assert.doesNotMatch(result.panelLabel,/Abwesend/);
  assert.equal(result.native,result.panel);
  assert.ok(result.hidden);
  assert.equal(result.calls,0,'panel opens HA dialog instead of calling alarm services');
}

async function testEditorDuplicateChoice(page) {
  await mount(page,2);
  const result=await page.evaluate(()=>{
    const {hass,config}=window.demo.current;
    const editor=document.createElement('rauchmelder-card-editor');
    editor.setConfig(config);
    editor.hass=hass;
    window.demo.host.append(editor);
    let changes=0;
    editor.addEventListener('config-changed',()=>changes++);
    const root=editor.shadowRoot;
    const input=root.querySelector('[data-picker=device]');
    input.focus();
    input.value=config.devices[1].registry_id;
    input.dispatchEvent(new Event('input'));
    const option=root.querySelector('[data-value="'+config.devices[1].registry_id+'"]');
    const disabled=option.getAttribute('aria-disabled');
    const label=option.textContent;
    option.click();
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
    editor.setConfig({...config, devices:[...config.devices,{...config.devices[0],id:'demo-duplicate'}]});
    const warning=root.querySelector('[data-device-id=demo-duplicate]').textContent.includes('Doppelte Zuordnung');
    editor.remove();
    return {changes,disabled,label,warning};
  });
  assert.equal(result.changes,0);
  assert.equal(result.disabled,'true');
  assert.match(result.label,/bereits zugeordnet/);
  assert.ok(result.warning);
}

async function testPreviewNativeSelection(page) {
  for (const width of [1280,390]) {
    await page.viewport(width,900);
    await mount(page,2,{controls:true});
    await page.evaluate(()=>{
      const {config,hass}=window.demo.current;
      const editor=document.createElement('rauchmelder-card-editor');
      editor.setConfig(config);
      editor.hass=hass;
      window.demo.host.append(editor);
      const root=editor.shadowRoot;
      root.querySelector('[data-section=visual-test]').open=true;
      root.querySelector('[data-action=start-preview]').click();
      root.querySelector('[data-section=visual-test]').open=true;
      let changes=0, saves=0;
      root.addEventListener('change',event=>{if(event.isTrusted)changes++;});
      editor.addEventListener('config-changed',()=>saves++);
      window.nativePreview={root,editor,hass,first:config.devices[0].id,get changes(){return changes;},get saves(){return saves;}};
    });
    const point=await page.evaluate(()=>{
      const t=window.nativePreview;
      const dropdown=t.root.querySelector('[data-input=preview-all]');
      dropdown.scrollIntoView({block:'center'});
      dropdown.addEventListener('pointerdown',event=>{if(event.isTrusted)t.pointer=event.pointerType;},{once:true});
      const box=dropdown.getBoundingClientRect();
      return {x:Math.round(box.left+box.width/2),y:Math.round(box.top+box.height/2)};
    });
    if (width>430) {
      await page.mouse('mousePressed',{...point,button:'left',clickCount:1});
      await page.mouse('mouseReleased',{...point,button:'left',clickCount:1});
    } else {
      await page.touch('touchStart',[point]);
      await page.touch('touchEnd',[]);
    }
    await page.key('Escape','Escape',27);
    assert.equal(await page.evaluate(()=>window.nativePreview.pointer),width>430 ? 'mouse' : 'touch');
    const first=await page.evaluate(()=>window.nativePreview.first);
    for (const [index,[field,key,code,number,value]] of [
      ['all','v','KeyV',86,'pre'], [first,'r','KeyR',82,'smoke'],
      ['panel','n','KeyN',78,'armed_night'], ['air','s','KeyS',83,'poor'], ['battery','5','Digit5',53,'50'],
      ['lifetime','i','KeyI',73,'good']
    ].entries()) {
      await page.evaluate(field=>{
        const t=window.nativePreview;
        t.dropdown=t.root.querySelector('[data-input="preview-'+field+'"]');
        t.dropdown.focus();
        if (t.root.activeElement!==t.dropdown) throw Error('Native selection could not receive focus');
      },field);
      await page.key(key,code,number);
      const state=await page.evaluate(field=>{
        const t=window.nativePreview;
        t.editor.hass={...t.hass,entities:{...t.hass.entities}};
        const current=t.root.querySelector('[data-input="preview-'+field+'"]');
        return {selected:current.value,same:t.dropdown===current,focused:t.root.activeElement===current,
          changes:t.changes,saves:t.saves,calls:t.hass.calls.length};
      },field);
      assert.deepEqual(state,{selected:value,same:true,focused:true,changes:index+1,saves:0,calls:0});
    }
    await page.key('Tab','Tab',9);
    await page.idle();
    assert.equal(await page.evaluate(()=>window.nativePreview.root.activeElement?.dataset.input),'preview-relay');
    await page.key('Tab','Tab',9);
    await page.idle();
    assert.equal(await page.evaluate(()=>window.nativePreview.root.activeElement?.dataset.action),'expand-preview');
    await page.evaluate(()=>{window.nativePreview.editor.remove();delete window.nativePreview;});
  }
}

async function testVisualPreview(page) {
  await page.viewport(390,844);
  await mount(page,2,{controls:true});
  const setup=await page.evaluate(()=>{
    const {card,hass,config}=window.demo.current;
    const editor=document.createElement('rauchmelder-card-editor');
    editor.setConfig(config);
    editor.hass=hass;
    window.demo.host.append(editor);
    let changes=0;
    let native=0;
    editor.addEventListener('config-changed',()=>changes++);
    editor.addEventListener('hass-more-info',()=>native++);
    const root=editor.shadowRoot;
    root.querySelector('[data-section=visual-test]').open=true;
    root.querySelector('[data-action=start-preview]').click();
    hass.states[config.devices[0].entities.smoke].state='on';
    card.hass=hass;
    window.statusPreview={root,card,config,hass,get changes(){return changes;},get native(){return native;}};
    return root.querySelector('.preview-warning').textContent;
  });
  assert.equal(setup,'VISUELLER TEST – KEIN ECHTER ALARM');
  for (const [status,color,pulse] of [['ok','#5bf58b',false],['pre','#ffad42',true],
    ['smoke','#ff505b',true],['fire','#ff505b',true],['burglar','#bf86ff',true],['test','#55c6ff',true],
    ['battery','#f3d45d',false],['silenced','#a2a9b0',false],['offline','#a2a9b0',false],['unknown','#a2a9b0',false]]) {
    const state=await page.evaluate(status=>{
      const {root,card}=window.statusPreview;
      const all=root.querySelector('[data-input=preview-all]');
      all.value=status;
      all.dispatchEvent(new Event('change'));
      const preview=root.querySelector('rauchmelder-card');
      const shadow=preview.shadowRoot;
      const components=['.summary','.marker','.room-label','.tile','.detail','.detail .state','.alarm-status']
        .map(selector=>shadow.querySelector(selector));
      const signals=['.summary .overall>.icon','.marker .ceiling','.room-label','.tile','.detail','.detail .state-icon','.alarm-status'];
      return {
        states:components.map(el=>el.dataset.status),
        colors:components.map(el=>getComputedStyle(el).getPropertyValue('--status').trim()),
        iconColor:getComputedStyle(shadow.querySelector('.detail .state-icon')).color,
        labelBorder:getComputedStyle(shadow.querySelector('.room-label')).borderTopColor,
        pulses:signals.map(selector=>getComputedStyle(shadow.querySelector(selector)).animationName!=='none'),
        siren:shadow.querySelector('.siren-state').textContent,
        real:card.shadowRoot.querySelector('.summary').dataset.status
      };
    },status);
    const rgb='rgb('+[1,3,5].map(i=>parseInt(color.slice(i,i+2),16)).join(', ')+')';
    const siren = ['smoke','battery'].includes(status) ? 'ok' : status;
    const sirenColor = siren === status ? color : '#5bf58b';
    assert.deepEqual(state.states,[...Array(6).fill(status),siren]);
    assert.deepEqual(state.colors,[...Array(6).fill(color),sirenColor]);
    assert.equal(state.iconColor,rgb);
    assert.equal(state.labelBorder,rgb);
    assert.deepEqual(state.pulses,[...Array(6).fill(pulse),status==='smoke' ? false : pulse]);
    assert.match(state.siren,/simuliert/);
    assert.equal(state.real,'smoke','real alarm stays visible and independent');
  }
  for (const [grade,label] of [['unknown','Unbekannt'],['good','Gut'],['medium','Mittel'],['poor','Schlecht']]) {
    const air=await page.evaluate(grade=>{
      const t=window.statusPreview;
      const field=t.root.querySelector('[data-input=preview-air]');
      const live=t.config.devices[0].entities.aqi;
      const original=t.hass.states[live].state;
      field.value=grade;
      field.dispatchEvent(new Event('change'));
      const preview=t.root.querySelector('rauchmelder-card');
      preview.hass=t.hass;
      const shadow=preview.shadowRoot;
      const buttons=[...shadow.querySelectorAll('[data-air-reading]')];
      buttons.forEach(btn=>btn.click());
      return {label:shadow.querySelector('.air-label').textContent,
        marker:!shadow.querySelector('.air-marker').hidden,
        grades:[...shadow.querySelectorAll('.air-purity,.tile-aqi')].map(node=>node.dataset.airGrade),
        values:buttons.map(btn=>btn.querySelector('strong').textContent),
        disabled:buttons.every(btn=>btn.disabled),
        status:shadow.querySelector('.summary').dataset.status,
        realSmoke:t.card.shadowRoot.querySelector('.summary').dataset.status,
        preserved:t.hass.states[live].state===original};
    },grade);
    assert.equal(air.label,label);
    assert.equal(air.marker,grade!=='unknown');
    assert.deepEqual(air.grades,[grade,grade,grade]);
    if (grade==='unknown') assert.deepEqual(air.values,['—','—']);
    else assert.ok(air.values.every(value=>value!=='—'));
    assert.ok(air.disabled && air.preserved);
    assert.equal(air.status,'unknown');
    assert.equal(air.realSmoke,'smoke');
  }
  const batteries=await page.evaluate(()=>{
    const t=window.statusPreview;
    const before=JSON.stringify(t.hass.states);
    const field=t.root.querySelector('[data-input=preview-battery]');
    const shadow=t.root.querySelector('rauchmelder-card').shadowRoot;
    const group=t.root.querySelector('[data-input=preview-all]');
    const reports=['smoke','fire'].map(mode=>{
      group.value=mode;
      group.dispatchEvent(new Event('change'));
      shadow.querySelector('.details-open').click();
      const dialog=shadow.querySelector('dialog[open]');
      const smoke=dialog.querySelector('.extra-row strong').textContent;
      dialog.close();
      return [smoke,shadow.querySelector('.siren-reading').textContent,shadow.querySelector('.summary').dataset.status];
    });
    group.value='unknown';
    group.dispatchEvent(new Event('change'));
    const results=[...field.options].map(option=>{
      field.value=option.value;
      field.dispatchEvent(new Event('change'));
      const read=selector=>shadow.querySelector(selector).dataset.batteryGrade;
      return [field.value,read('.detail .battery-row'),read('.tile .battery-row'),shadow.querySelector('.summary').dataset.status,
        shadow.querySelector('.air-purity').dataset.airGrade];
    });
    return {results,reports,unchanged:JSON.stringify(t.hass.states)===before,calls:t.hass.calls.length};
  });
  assert.deepEqual(batteries.reports,[['Ein','Ruhe (simuliert)','smoke'],['Aus','Feueralarmsirene (simuliert)','fire']]);
  assert.deepEqual(batteries.results,[
    ['','unknown'],['100','normal'],['50','normal'],['30','normal'],['25','low'],['20','low'],['15','critical'],['5','critical'],['0','critical']
  ].map(([value,grade])=>[value,grade,grade,'unknown','poor']));
  assert.ok(batteries.unchanged);
  assert.equal(batteries.calls,0);
  const combined=await page.evaluate(()=>{
    const t=window.statusPreview;
    const field=t.root.querySelector('[data-input=preview-'+t.config.devices[1].id+']');
    field.value='burglar';
    field.dispatchEvent(new Event('change'));
    const preview=t.root.querySelector('rauchmelder-card');
    const shadow=preview.shadowRoot;
    const states=[...shadow.querySelectorAll('.marker')].map(node=>node.dataset.status);
    const panelField=t.root.querySelector('[data-input=preview-panel]');
    panelField.value='triggered';
    panelField.dispatchEvent(new Event('change'));
    const panel=t.root.querySelector('rauchmelder-card').shadowRoot.querySelector('.alarm-panel');
    const panelText=panel.textContent;
    const panelHasActions=Boolean(panel.querySelector('button'));
    const updatedShadow=t.root.querySelector('rauchmelder-card').shadowRoot;
    updatedShadow.querySelector('.details-open').click();
    const action=updatedShadow.querySelector('[data-action=self_test]');
    action.click();
    const disabled=action.disabled;
    updatedShadow.querySelector('dialog[open]').close();
    t.root.querySelector('[data-action=reset-preview]').click();
    const resetShadow=t.root.querySelector('rauchmelder-card').shadowRoot;
    const reset=resetShadow.querySelector('.summary').dataset.status;
    const resetAir=resetShadow.querySelector('.air-purity').dataset.airGrade;
    const resetBattery=resetShadow.querySelector('.battery-row').dataset.batteryGrade;
    t.root.querySelector('[data-action=stop-preview]').click();
    return {states,panelText,panelHasActions,disabled,reset,resetAir,resetBattery,ended:!t.root.querySelector('rauchmelder-card'),changes:t.changes,native:t.native,calls:t.hass.calls.length};
  });
  assert.deepEqual(combined.states,['unknown','burglar']);
  assert.ok(combined.ended && combined.disabled);
  assert.match(combined.panelText,/Alarm ausgelöst.*simuliert/);
  assert.equal(combined.panelHasActions,false);
  assert.equal(combined.reset,'ok');
  assert.equal(combined.resetAir,'unknown');
  assert.equal(combined.resetBattery,'unknown');
  assert.equal(combined.changes+combined.native+combined.calls,0);
}

async function testLargePreview(page) {
  await page.viewport(1280);
  await mount(page,2,{controls:true});
  const point=await page.evaluate(()=>{
    const {card,config,hass}=window.demo.current;
    const editor=document.createElement('rauchmelder-card-editor');
    editor.setConfig(config);
    editor.hass=hass;
    window.demo.host.append(editor);
    const root=editor.shadowRoot;
    root.querySelector('[data-section=visual-test]').open=true;
    root.querySelector('[data-action=start-preview]').click();
    root.querySelector('[data-section=visual-test]').open=true;
    const oldOpen=window.open;
    let popup;
    window.open=(...args)=>{popup=oldOpen.apply(window,args);return popup;};
    window.desktopPreviewTest={card,config,hass,editor,root,oldOpen,get popup(){return popup;}};
    const expand=root.querySelector('[data-action=expand-preview]');
    expand.scrollIntoView({block:'center'});
    const rect=expand.getBoundingClientRect();
    return {x:Math.round(rect.left+rect.width/2),y:Math.round(rect.top+rect.height/2)};
  });
  await page.mouse('mousePressed',{...point,button:'left',clickCount:1});
  await page.mouse('mouseReleased',{...point,button:'left',clickCount:1});
  const result=await page.evaluate(()=>{
    const t=window.desktopPreviewTest;
    const {card,hass,config,root,popup}=t;
    try {
      if (!popup) throw Error('Expected a desktop preview window');
      const popupCard=popup.document.querySelector('rauchmelder-card');
      const badge=popupCard.shadowRoot.querySelector('.preview-warning').textContent;
      const choose=(key,value)=>{
        const field=root.querySelector('[data-input=preview-'+key+']');
        field.value=value;
        field.dispatchEvent(new Event('change'));
      };
      choose('panel','armed_night');
      const night=popupCard.shadowRoot.querySelector('.alarm-panel').textContent;
      choose('all','fire');
      choose('battery','25');
      choose('lifetime','soon');
      const popupBattery=popupCard.shadowRoot.querySelector('.battery-row').dataset.batteryGrade;
      const popupLifetime=popupCard.shadowRoot.querySelector('.lifetime-row').dataset.lifetimeGrade;
      const popupSiren=popupCard.shadowRoot.querySelector('.siren-reading').textContent;
      hass.states[config.devices[0].entities.smoke].state='on';
      card.hass=hass;
      const real=card.shadowRoot.querySelector('.summary').dataset.status;
      root.querySelector('[data-action=stop-preview]').click();
      return {badge,night,real,popupBattery,popupLifetime,popupSiren,closed:popup.closed,calls:hass.calls.length};
    } finally {
      window.open=t.oldOpen;
      t.editor.remove();
      delete window.desktopPreviewTest;
      if (popup && !popup.closed) popup.close();
    }
  });
  assert.equal(result.calls,0);
  assert.match(result.badge,/VISUELLER TEST/);
  assert.match(result.night,/Nachtmodus.*simuliert/);
  assert.equal(result.real,'smoke');
  assert.equal(result.popupBattery,'low');
  assert.equal(result.popupLifetime,'soon');
  assert.equal(result.popupSiren,'Feueralarmsirene (simuliert)');
  assert.ok(result.closed);
}

async function testLargePreviewDialog(page) {
  for (const [width,height,mode] of [[1280,800,'blocked'],[1280,800,'failed'],[390,844,'mobile'],[932,430,'mobile']]) {
    const mobile=mode==='mobile';
    await page.viewport(width,height,mobile);
    await page.touchEmulation(mobile);
    await mount(page,4,{controls:true});
    try {
      await page.evaluate(mode=>{
        const {config,hass}=window.demo.current;
        const editor=document.createElement('rauchmelder-card-editor');
        editor.setConfig(config);
        editor.hass=hass;
        window.demo.host.append(editor);
        const root=editor.shadowRoot;
        root.querySelector('[data-section=visual-test]').open=true;
        root.querySelector('[data-action=start-preview]').click();
        root.querySelector('[data-section=visual-test]').open=true;
        const oldOpen=window.open;
        let opens=0, failedClosed=false, configWrites=0, native=0;
        window.open=()=>{
          opens++;
          if (mode==='failed') return {
            location:{href:'about:blank'},document:null,closed:false,close(){failedClosed=true;}
          };
          return null;
        };
        editor.addEventListener('config-changed',()=>configWrites++);
        editor.addEventListener('hass-more-info',()=>native++);
        const field=key=>root.querySelector('[data-input="preview-'+key+'"]');
        const choose=(key,value)=>{
          const input=field(key); input.value=value; input.dispatchEvent(new Event('change'));
        };
        choose('all','fire');
        choose('panel','armed_night');
        choose('battery','25');
        choose('air','poor');
        choose('lifetime','expired');
        const expand=root.querySelector('[data-action=expand-preview]');
        expand.scrollIntoView({block:'center'});
        const beforeScroll=scrollY;
        const before=JSON.stringify(hass.states);
        expand.click();
        const dialog=root.querySelector('dialog.large-preview[open]');
        const controls=[...root.querySelectorAll('.visual-test select')];
        window.dialogPreviewTest={root,editor,hass,oldOpen,dialog,field,choose,expand,before,beforeScroll,controls,
          first:config.devices[0].id,get opens(){return opens;},get failedClosed(){return failedClosed;},
          get configWrites(){return configWrites;},get native(){return native;}};
      },mode);
      const screen=await page.evaluate(()=>{
        const t=window.dialogPreviewTest;
        const dialog=t.dialog;
        const pane=dialog.querySelector('.preview-scroll');
        const close=dialog.querySelector('.preview-toolbar button');
        const read=()=> {
          const shadow=dialog.querySelector('rauchmelder-card').shadowRoot;
          return {
            states:[...shadow.querySelectorAll('.tile')].map(tile=>tile.dataset.status),
            siren:shadow.querySelector('.siren-reading').textContent,
            battery:shadow.querySelector('.battery-fill').style.width,
            lifetime:shadow.querySelector('.lifetime-row').dataset.lifetimeGrade,
            lifetimeColor:getComputedStyle(shadow.querySelector('.lifetime-bar')).backgroundColor,
            air:shadow.querySelector('.air-purity').dataset.airGrade,
            panel:shadow.querySelector('.alarm-panel').textContent,
            full:Boolean(shadow.querySelector('.house')&&shadow.querySelector('.alarm')),
          };
        };
        const before=read();
        t.choose(t.first,'smoke');
        const after=read();
        pane.scrollTop=pane.scrollHeight;
        const bar=close.getBoundingClientRect(), box=dialog.getBoundingClientRect();
        const toolbar=dialog.querySelector('.preview-toolbar').textContent;
        return {before,after,toolbar,opens:t.opens,failedClosed:t.failedClosed,
          width:box.width,height:box.height,winW:innerWidth,winH:innerHeight,
          noHorizontal:pane.scrollWidth<=pane.clientWidth+1,
          scrolls:pane.scrollTop>0,buttonVisible:bar.width>=44&&bar.top>=0&&bar.bottom<=innerHeight&&bar.right<=innerWidth};
      });
      assert.equal(screen.opens,mobile?0:1);
      assert.equal(screen.failedClosed,mode==='failed');
      assert.deepEqual(screen.before.states,Array(4).fill('fire'));
      assert.deepEqual(screen.after.states,['smoke','fire','fire','fire']);
      assert.match(screen.before.siren,/Feueralarmsirene/);
      assert.match(screen.after.siren,/Ruhe/);
      assert.equal(screen.after.battery,'25%');
      assert.equal(screen.after.lifetime,'expired');
      assert.equal(screen.after.lifetimeColor,'rgb(255, 80, 91)');
      assert.equal(screen.after.air,'poor');
      assert.match(screen.after.panel,/Nachtmodus.*simuliert/);
      assert.match(screen.toolbar,/VISUELLER TEST – KEIN ECHTER ALARM/);
      assert.ok(screen.after.full&&screen.noHorizontal&&screen.scrolls&&screen.buttonVisible);
      if (mobile) {
        assert.ok(Math.abs(screen.width-screen.winW)<=1);
        assert.ok(Math.abs(screen.height-screen.winH)<=1);
      }

      if (mode==='blocked') await page.key('Escape','Escape',27);
      else await page.evaluate(()=>window.dialogPreviewTest.dialog.querySelector('.preview-toolbar button').click());
      await page.idle();
      const reset=await page.evaluate(()=>{
        const t=window.dialogPreviewTest;
        const {root}=t;
        const closed=!t.dialog.isConnected;
        const focus=root.activeElement===t.expand;
        const scroll=[t.beforeScroll,scrollY];
        const retainedScroll=scroll[0]===scroll[1];
        const sameFields=t.controls.every((field,i)=>field===root.querySelectorAll('.visual-test select')[i]);
        t.expand.click();
        const reopened=root.querySelector('.large-preview[open]');
        const shadow=reopened.querySelector('rauchmelder-card').shadowRoot;
        const retained=[shadow.querySelector('.summary').dataset.status,shadow.querySelector('.battery-fill').style.width,
          shadow.querySelector('.air-purity').dataset.airGrade,shadow.querySelector('.alarm-panel').textContent];
        root.querySelector('[data-action=stop-preview]').click();
        return {closed,focus,retainedScroll,scroll,sameFields,retained,ended:!reopened.isConnected&&!root.querySelector('rauchmelder-card'),
          safe:t.configWrites===0&&t.native===0&&t.hass.calls.length===0&&JSON.stringify(t.hass.states)===t.before};
      });
      assert.ok(reset.closed&&reset.focus&&reset.retainedScroll&&reset.sameFields&&reset.ended&&reset.safe,mode+': '+JSON.stringify(reset));
      assert.deepEqual(reset.retained.slice(0,3),['smoke','25%','poor']);
      assert.match(reset.retained[3],/Nachtmodus/);
    } finally {
      await page.evaluate(()=>{
        const t=window.dialogPreviewTest;
        if(t){window.open=t.oldOpen;t.editor.remove();delete window.dialogPreviewTest;}
      });
      await page.touchEmulation(false);
    }
  }
}

async function testTargetModesAndStop(page) {
  await mount(page,3,{controls:true});
  const outcome=await page.evaluate(async()=>{
    const {card,config,hass}=window.demo.current;
    const root=card.shadowRoot;
    const ids=config.devices.map(device=>device.entities.alarm);
    config.devices[2].group_enabled=false;
    config.devices[0].name=config.devices[1].name;
    card.setConfig(config);
    root.querySelector('.group-open').click();
    const checkboxes=[...root.querySelectorAll('dialog[open] fieldset input')];
    checkboxes[0].click();
    root.querySelector('.use-selection').click();
    let prompt='';
    window.confirm=message=>{prompt=message;return true;};
    root.querySelector('.alarm [data-action=fire]').click();
    await new Promise(resolve=>setTimeout(resolve,0));
    const requested=[...hass.calls];
    const confirmation=prompt;
    const named=config.devices[1].entities.smoke;
    const entity=config.devices[1].entities;
    const active={state:'fire',attributes:{},last_updated:new Date(Date.now()).toISOString()};
    hass.states[entity.siren_state]=active;
    card.hass=hass;
    root.querySelectorAll('.tile')[1].click();
    const receipt=root.querySelector('.detail .request-note').textContent;
    const haSiren=root.querySelector('.detail .siren-state').textContent;
    const stop=root.querySelector('.alarm [data-action=stop]');
    const permitted=!stop.disabled;
    stop.click();
    await new Promise(resolve=>setTimeout(resolve,0));
    const afterStop=root.querySelector('.summary').dataset.status;
    const stopped=[...hass.calls];
    root.querySelector('.all-open').click();
    const allTargets=root.querySelector('.group-targets').textContent;
    return {ids,named,requested,confirmation,receipt,haSiren,permitted,afterStop,stopped,allTargets,excluded:config.devices[2].name};
  });
  assert.deepEqual(outcome.requested.map(call=>call.data.entity_id),[outcome.ids[1]]);
  assert.ok(outcome.confirmation.includes(outcome.named) && !outcome.confirmation.includes(outcome.excluded));
  assert.ok(outcome.permitted);
  assert.match(outcome.receipt,/an Home Assistant übermittelt, Gerätewirkung unbestätigt/);
  assert.match(outcome.haSiren,/laut Home Assistant/);
  assert.equal(outcome.stopped[1].data.option,'stop');
  assert.equal(outcome.afterStop,'fire','transmitted stop does not clear the reported alarm');
  assert.match(outcome.allTargets,/Alle freigegebenen Melder/);
  assert.ok(!outcome.allTargets.includes(outcome.excluded));
}

async function testStopAfterReload(page) {
  await page.reload();
  const results=await page.evaluate(async()=>{
    const results=[];
    for (const [smoke,siren] of [['on','fire'],['off','pre_alarm'],['on','burglar'],
      ['unknown','self_test'],['off','clear'],['on','silenced'],['unavailable','unknown'],[null,null]]) {
      const {card,config,hass}=window.demo.mountCard(1,{controls:true});
      const root=card.shadowRoot;
      const {entities}=config.devices[0];
      const old='2000-01-01T00:00:00Z';
      for (const [id,value] of [[entities.smoke,smoke],[entities.siren_state,siren]]) {
        if (value===null) delete hass.states[id];
        else Object.assign(hass.states[id],{state:value,last_updated:old,last_reported:old});
      }
      hass.states[entities.last_seen].state=old;
      card.hass=hass;
      const live=JSON.stringify(hass.states);
      const statusBefore=root.querySelector('.summary').dataset.status;
      root.querySelector('.single-open').click();
      const stop=root.querySelector('.single-actions [data-action=stop]');
      window.confirm=()=>false;
      stop.click();
      const cancelled=hass.calls.length;
      window.confirm=()=>true;
      stop.click();
      await new Promise(resolve=>setTimeout(resolve,0));
      results.push({smoke,siren,cancelled,calls:hass.calls,entity:entities.alarm,
        statesIntact:JSON.stringify(hass.states)===live,statusBefore,status:root.querySelector('.summary').dataset.status,
        detail:root.querySelector('.detail').textContent,alarm:root.querySelector('.alarm-status').textContent});
      root.querySelector('dialog[open]').close();
    }
    return results;
  });
  for (const result of results) {
    assert.equal(result.cancelled,0);
    assert.deepEqual(result.calls,[{domain:'select',service:'select_option',data:{entity_id:result.entity,option:'stop'}}]);
    assert.ok(result.statesIntact);
    assert.equal(result.status,result.statusBefore);
    if (result.smoke==='on') assert.equal(result.status,'smoke');
    if (result.siren==='silenced') {
      assert.match(result.detail,/Stumm gemeldet/);
      assert.match(result.alarm,/Sirene stumm gemeldet/);
    }
  }
}

async function testStopGroupAndCommunication(page) {
  await mount(page,4,{controls:true});
  const result=await page.evaluate(async()=>{
    const {card,config,hass}=window.demo.current;
    const [first,second,third,fourth]=config.devices;
    // The duplicate entry must not cause a second write to the same physical melder.
    fourth.registry_id=third.registry_id;
    fourth.entities={...third.entities};
    hass.states[first.entities.smoke].state='on';
    hass.states[first.entities.siren_state].state='fire';
    hass.states[second.entities.siren_state].state='clear';
    card.setConfig(config);
    card.hass=hass;
    let confirmation='';
    window.confirm=message=>{confirmation=message;return true;};
    hass.callService=async(domain,service,data)=>{
      hass.calls.push({domain,service,data});
      if (data.entity_id===first.entities.alarm) throw Error('Synthetic transport failure');
    };
    card.shadowRoot.querySelector('.alarm [data-action=stop]').click();
    await new Promise(resolve=>setTimeout(resolve,0));
    return {ids:hass.calls.map(call=>call.data.entity_id),expected:[first.entities.alarm,second.entities.alarm],
      confirmation,targets:[first.name,second.name],message:card.shadowRoot.querySelector('.message').textContent};
  });
  assert.deepEqual(result.ids,result.expected);
  for (const name of result.targets) assert.ok(result.confirmation.includes(name));
  assert.match(result.message,/Übermittelt \(1\)/);
  assert.match(result.message,/Fehlgeschlagen \(1\)/);
  assert.match(result.message,/Übersprungen \(2\)/);
  assert.doesNotMatch(result.message,/erfolgreich stumm/i);
}

async function testPassiveLifecycle(page) {
  await mount(page,2,{controls:true});
  const result=await page.evaluate(async()=>{
    const {config,hass}=window.demo.current;
    const original=window.setInterval, clock=Date.now;
    const card=document.createElement('rauchmelder-card');
    let timer;
    window.setInterval=(callback, interval, ...args)=>{
      if (interval===30000) timer=callback;
      return original(callback,interval,...args);
    };
    const requests=[];
    hass.callWS=async message=>{requests.push(message.type);return [];};
    const panel='alarm_control_panel.demo_passive';
    hass.states[panel]={state:'disarmed',attributes:{supported_features:7}};
    config.alarm_panel=panel;
    config.panel_controls=true;
    try {
      card.hass=hass;
      card.setConfig(config);
      window.demo.host.replaceChildren(card);
      await Promise.resolve();
      const root=card.shadowRoot;
      root.querySelector('.details-open').click();
      root.querySelector('dialog[open]').close();
      root.querySelector('.single-open').click();
      root.querySelector('dialog[open]').close();
      root.querySelector('.group-open').click();
      root.querySelector('dialog[open]').close();
      for (const state of ['on','unavailable','off']) {
        hass.states[config.devices[0].entities.smoke].state=state;
        hass.states[panel].state=state==='on' ? 'triggered' : 'armed_away';
        card.hass=hass;
        timer();
      }
      card.setConfig({...config,title:'Demokarte'});
      card.hass={...hass,connected:false};
      card.hass={...hass,connected:true,connection:{connected:true}};
      card.remove();
      window.demo.host.append(card);
      const timeInput=hass.states[config.devices[0].entities.last_seen];
      timeInput.state=new Date(Date.now()-8.5*60000).toISOString();
      hass.states[config.devices[0].entities.linkquality].state='200';
      card.hass=hass;
      const view=()=>card.shadowRoot.querySelector('.detail');
      const beforeTick=view().querySelector('.relative-time').textContent;
      const exact=view().querySelector('.exact-time').textContent;
      const lqi=view().querySelectorAll('.lqi-bars .filled').length;
      const nativeMore=[];
      card.addEventListener('hass-more-info',event=>nativeMore.push(event.detail.entityId));
      view().querySelector('.metric').click();
      Date.now=()=>Date.parse(timeInput.state)+9*60000+1000;
      timer();
      const afterTick=view().querySelector('.relative-time').textContent;
      await Promise.resolve();
      return {calls:hass.calls.length,requests,beforeTick,afterTick,exact,lqi,nativeMore};
    } finally {
      window.setInterval=original;
      Date.now=clock;
    }
  });
  assert.equal(result.calls,0);
  assert.ok(result.requests.length>=2 && result.requests.every(request=>request==='config/entity_registry/list'));
  assert.equal(result.beforeTick,'vor 8 Minuten');
  assert.equal(result.afterTick,'vor 9 Minuten');
  assert.ok(result.exact && result.lqi===4);
  assert.deepEqual(result.nativeMore,['sensor.demo_1_temperature']);
}

async function testLifetimeMidnight(page) {
  for (const width of [1440,390]) {
    await page.viewport(width);
    await mount(page,2,{controls:true});
    const result=await page.evaluate(()=>{
      const {config,hass}=window.demo.current;
      const clock=Date.now, original=window.setInterval;
      let tick;
      window.setInterval=(callback,interval,...args)=>{
        if (interval===30000) tick=callback;
        return original(callback,interval,...args);
      };
      const first=config.devices[0];
      first.installation_date='2026-12-04';
      first.lifetime_years=10;
      const card=document.createElement('rauchmelder-card');
      try {
        Date.now=()=>new Date(2036,11,3,23,59).getTime();
        hass.states[first.entities.smoke].state='on';
        card.setConfig(config);
        card.hass=hass;
        window.demo.host.replaceChildren(card);
        const row=card.shadowRoot.querySelector('.lifetime-row');
        const bar=row.querySelector('.lifetime-bar'), value=row.querySelector('.lifetime-value');
        const previous=row.dataset.lifetimeGrade;
        Date.now=()=>new Date(2036,11,4).getTime();
        tick();
        const alarms=card.shadowRoot.querySelector('.summary').dataset.status;
        return {previous,grade:row.dataset.lifetimeGrade,text:value.textContent,alarms,calls:hass.calls.length,
          color:getComputedStyle(bar).backgroundColor,neutral:getComputedStyle(value).color!==getComputedStyle(bar).backgroundColor,
          fits:row.scrollWidth<=row.clientWidth+1};
      } finally {card.remove();Date.now=clock;window.setInterval=original;}
    });
    assert.deepEqual(result,{previous:'soon',grade:'expired',text:'04.12.2036',alarms:'smoke',calls:0,
      color:'rgb(255, 80, 91)',neutral:true,fits:true});
  }
}

async function testUnrelatedUpdates(page) {
  await mount(page,4,{controls:true});
  const result=await page.evaluate(()=>{
    const {card,hass,config}=window.demo.current;
    const root=card.shadowRoot, changes=new MutationObserver(()=>{});
    const device=config.devices[0];
    const states={...hass.states};
    const after=()=>card.hass={...hass,states};
    changes.observe(root,{subtree:true,attributes:true,childList:true});
    for(let i=0;i<30;i++){
      states['sensor.demo_unrelated']={state:String(i),attributes:{}};
      after();
    }
    const unrelated=changes.takeRecords().length;
    states[device.entities.smoke]={...states[device.entities.smoke],state:'on'};
    after();
    const smoke=root.querySelector('.summary').dataset.status;
    states[device.entities.smoke]={...states[device.entities.smoke],state:'off'};
    const alarmSelector=states[device.entities.alarm];
    alarmSelector.attributes.options=['stop'];
    after();
    const button=root.querySelector('.single-actions [data-action=fire]');
    const blocked=button.disabled;
    alarmSelector.attributes.options.push('fire');
    after();
    changes.disconnect();
    return {unrelated,smoke,blocked,enables:!button.disabled,calls:hass.calls.length};
  });
  assert.deepEqual(result,{unrelated:0,smoke:'smoke',blocked:true,enables:true,calls:0});
}

async function testReconnectDoesNotResumeCommands(page) {
  await mount(page,2,{controls:true});
  const result=await page.evaluate(async()=>{
    const {card,hass}=window.demo.current;
    let finish;
    hass.callService=(domain,service,data)=>{
      hass.calls.push({domain,service,data});
      return new Promise(resolve=>{finish=resolve;});
    };
    window.confirm=()=>true;
    card.shadowRoot.querySelector('.alarm [data-action=pre_alarm]').click();
    card.hass={...hass,connected:false};
    card.hass={...hass,connected:true,connection:{connected:true}};
    finish();
    await new Promise(resolve=>setTimeout(resolve,0));
    return {calls:hass.calls.length,message:card.shadowRoot.querySelector('.message').textContent};
  });
  assert.equal(result.calls,1);
  assert.match(result.message,/Verbindung.*geändert/);
  assert.match(result.message,/Übersprungen \(1\)/);
}

async function testNativeAlarmPresentation(page) {
  await mount(page,1);
  const result=await page.evaluate(async()=>{
    const {card,config,hass}=window.demo.current;
    const id='alarm_control_panel.demo_controls';
    config.alarm_panel=id;
    config.panel_controls=true;
    hass.states[id]={state:'disarmed',attributes:{supported_features:6,code_format:'number'}};
    card.setConfig(config);
    let received;
    let initializations=0;
    const native=document.createElement('div');
    native.setConfig=value=>{received=value;};
    window.loadCardHelpers=async()=>({
      createCardElement(value) { initializations++; native.setConfig(value); return native; }
    });
    try {
      const root=card.shadowRoot;
      const before=initializations;
      root.querySelector('.alarm-panel button').click();
      await new Promise(resolve=>setTimeout(resolve,0));
      const first=[...received.states];
      hass.states[id].state='armed_away';
      hass.states[id].attributes.supported_features=4;
      card.hass=hass;
      let container=root.querySelector('.native-alarm');
      return {before,initializations,first,updated:[...received.states],nativeHass:native.hass===hass,
        attached:container.contains(native),nativeStatus:root.querySelector('.alarm-panel').textContent,calls:hass.calls.length};
    } finally { delete window.loadCardHelpers; }
  });
  assert.equal(result.before,0);
  assert.equal(result.initializations,1);
  assert.deepEqual(result.first,['arm_away','arm_night']);
  assert.deepEqual(result.updated,['arm_night']);
  assert.ok(result.nativeHass && result.attached);
  assert.match(result.nativeStatus,/Bedienoption · Unscharf/);
  assert.equal(result.calls,0);
}

export async function testCard(page) {
  await testPreviewNativeSelection(page);
  await testLayout(page);
  await testLandscapeDialog(page);
  await testSelection(page);
  await testStates(page);
  await testAirPurity(page);
  await testRelayUi(page);
  await testNotificationDashboard(page);
  await testNotificationEditor(page);
  await testSirenQueryAndReset(page);
  await testBatteryAndSirenReports(page);
  await testActions(page);
  await testManualOptions(page);
  await testCommandEntityLifecycle(page);
  await testRegistryDuplicatesAndPanel(page);
  await testEditorDuplicateChoice(page);
  await testVisualPreview(page);
  await testLargePreview(page);
  await testLargePreviewDialog(page);
  await testTargetModesAndStop(page);
  await testStopAfterReload(page);
  await testStopGroupAndCommunication(page);
  await testPassiveLifecycle(page);
  await testLifetimeMidnight(page);
  await testUnrelatedUpdates(page);
  await testReconnectDoesNotResumeCommands(page);
  await testNativeAlarmPresentation(page);
}
