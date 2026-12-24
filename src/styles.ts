namespace Rauchmelder {
  export const css = `
:host {
  display:block; width:100%; min-width:0; margin-inline:auto; container-type:inline-size;
  font-family:var(--primary-font-family,system-ui,sans-serif); color:#f1f7fa;
  --cyan:#4bdce9; --green:#63ed8c; --muted:#bbcad0; --border:#29424b;
  --surface:linear-gradient(155deg,#192b34 0%,#0a1a22 58%,#08171d 100%);
}
* { box-sizing:border-box }
.card,.popup { color-scheme:dark; font-size:calc(clamp(1rem,1.28cqw,1.32rem) * var(--font-desktop-scale,1)); line-height:1.32 }
.card {
  display:grid; gap:.55em; padding:.55em; min-width:0; overflow-wrap:anywhere; border-radius:15px;
  background:radial-gradient(ellipse at 45% 0%,#0d212c,transparent 54%),#030d14;
}
h1,h2,h3,p { margin:0 }
h1 { font-size:1.7em; line-height:1.13; letter-spacing:-.025em }
h2 { font-size:1.22em; line-height:1.2; letter-spacing:-.018em }
h3 { font-size:1.03em }
small,.muted { color:var(--muted); font-size:.79em }
button { border:0; margin:0; padding:0; font:inherit; color:inherit; cursor:pointer; background:transparent; text-align:inherit }
button:disabled { cursor:default }
button:focus-visible,input:focus-visible { outline:3px solid #90f0ff; outline-offset:2px; z-index:4 }
button:not(:disabled):hover { filter:brightness(1.15) }
.icon { width:1.25em; height:1.25em; display:block; flex:none }
.head { display:flex; align-items:center; gap:1em; padding:.12em .65em .18em }
.head p { font-size:.94em; margin-top:.1em; color:#d4dde1 }
.head-device { width:3.5em; height:2.5em; object-fit:contain }
.panel,.summary,.metric,.tile,.control { border:1px solid var(--border); background:var(--surface); border-radius:.65em }
.summary {
  display:grid; grid-template-columns:minmax(0,1.8fr) repeat(3,minmax(0,1fr)) minmax(0,1.05fr);
  align-items:center; padding:.53em 0; background:linear-gradient(100deg,#112b26,#0e1e26 38%,#0c1a21);
  border-left:2px solid var(--status);
}
.summary-cell,.summary-add { display:flex; align-items:center; justify-content:center; gap:.68em; padding:.1em .75em; min-width:0 }
.summary-cell+.summary-cell,.summary-add { border-left:1px solid #597580 }
.summary-cell strong { font-size:1.32em; line-height:1.1 }
.summary-cell .icon { width:1.65em; height:1.65em }
.summary-cell small { display:block; margin-top:.17em; font-size:.77em }
.summary-cell.overall { justify-content:flex-start; padding-left:1.1em; color:var(--status) }
.overall .icon { width:2.2em; height:2.2em; filter:drop-shadow(0 0 5px currentColor) }
.summary-device { width:2.25em; height:1.7em; object-fit:contain }
.summary-add { color:var(--cyan); font-weight:650; font-size:1.06em; align-self:stretch }
.summary-add .icon { width:1.55em; height:1.55em }
.upper { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); align-items:start; gap:.62em }
.house { position:relative; isolation:isolate; width:100%; overflow:hidden; border-radius:.65em; background:#091820 }
.house-image { display:block; width:100%; height:auto }
.house-image:not([src^="/"]) { aspect-ratio:1672/941 }
.image-error { position:absolute; bottom:0; background:#142126; padding:.3em; font-size:.72em }
.marker,.room-label { position:absolute; left:var(--x); top:var(--y); transform:translate(-50%,-50%); z-index:1 }
.marker { width:clamp(28px,2.8cqw,56px); aspect-ratio:1; display:grid; place-items:center; color:var(--status) }
.ceiling { width:84%; height:auto; object-fit:contain; filter:drop-shadow(0 -.07em .09em #09131a) drop-shadow(0 .12em .18em var(--status)) drop-shadow(0 .25em .36em color-mix(in srgb,var(--status) 66%,transparent)) }
.marker:is([data-status=unknown],[data-status=offline]) .ceiling { filter:grayscale(1); opacity:.8 }
.animated .active-signal {
  --pulse-speed:1.65s;
}
.animated .active-signal:is([data-status=pre],[data-status=test]) { --pulse-speed:2.4s }
.animated .active-signal:is([data-status=smoke],[data-status=fire]) { --pulse-speed:.85s }
.animated .marker.active-signal .ceiling,.animated .state.active-signal .state-icon,
.animated .summary.active-signal .overall>.icon,.animated .room-label.active-signal,
.animated .alarm-status.active-signal { animation:signal var(--pulse-speed) ease-in-out infinite alternate }
.animated :is(.tile,.detail):is([data-status=pre],[data-status=smoke],[data-status=fire],[data-status=burglar],[data-status=test]) {
  animation:status-border var(--pulse-speed) ease-in-out infinite alternate;
}
.animated .marker.active-signal .ceiling { animation-name:ceiling-glow }
@keyframes ceiling-glow { to { filter:drop-shadow(0 -.07em .09em #09131a) drop-shadow(0 .12em .27em var(--status)) drop-shadow(0 .25em .59em var(--status)) } }
@keyframes status-border { to { border-color:var(--status); } }
@keyframes signal { to { filter:drop-shadow(0 0 4px white) drop-shadow(0 0 9px var(--status)) drop-shadow(0 0 12px var(--status)) } }
.room-label,.marker-label {
  font-size:clamp(10px,.95cqw,15px); line-height:1.2; font-weight:600; border:1px solid var(--status,#adb9bf);
  border-radius:1.1em; padding:.22em .62em; color:#f6f8f9; background:#07131bee; text-align:center;
}
.room-label { z-index:2; max-width:35%; overflow-wrap:anywhere }
button.room-label::after { content:""; position:absolute; inset:-.35em -.24em }
.room-label.empty-room { pointer-events:none }
.marker-label { position:absolute; top:92%; left:50%; transform:translateX(-50%); width:max-content; max-width:min(17cqw,12em) }
.room-label[aria-pressed=true],.marker[aria-pressed=true] .marker-label { box-shadow:0 0 .35em var(--status),inset 0 0 .2em var(--status) }
.detail { position:relative; align-self:stretch; display:flex; flex-direction:column; gap:.52em; min-width:0; padding:clamp(.72em,1cqw,.93em) }
.detail-top { flex:1; display:grid; align-items:start; grid-template-columns:minmax(0,1.15fr) minmax(0,1fr); gap:.54em }
.detail-data { display:flex; flex-direction:column; min-width:0; height:100% }
.device-heading,.tile-head { display:flex; align-items:center; gap:.55em }
.detail-heading { display:flex; align-items:center; justify-content:space-between; gap:.45em .6em; flex-wrap:wrap }
.device-heading h2 { font-size:1.48em }
.device-heading small { display:block; margin-top:.1em }
.device-symbol { width:2.75em; height:2.4em; flex:none; object-fit:contain; padding:.18em .28em; border-radius:40%; background:linear-gradient(145deg,#29454b,#11262d) }
.product { align-self:stretch; display:grid; align-items:center; background:radial-gradient(ellipse,#71838b38 0,transparent 70%); min-width:0; padding:.16em }
.device-photo { width:100%; max-height:12em; aspect-ratio:768/554; object-fit:contain; filter:drop-shadow(0 .35em .55em #0009) }
.icon-button { width:2.3em; height:2.3em; display:grid; place-items:center; color:#c2d6df; border-radius:.4em }
.details-open { color:var(--cyan); flex:none }
.detail-state,.tile-status { display:flex; gap:.5em; align-items:center; justify-content:space-between; flex-wrap:wrap }
.detail-state { margin:0 0 .21em; justify-content:flex-start }
.state { display:inline-flex; align-items:center; gap:.43em; color:var(--status); line-height:1.16 }
.state-icon { border:1.8px solid currentColor; border-radius:100%; width:1.22em; height:1.22em; display:inline-grid; place-items:center; flex:none; font-size:1.1em }
.detail .state { font-size:1.38em }
.reach { display:inline-block; border:1px solid #69808a; background:#14232c; color:#c3ccd3; font-size:.7em; padding:.17em .57em; border-radius:1em }
.reach[data-reach=online] { color:#b4f1bf; border-color:#2c5e41; background:#103125 }
.siren-state { align-self:flex-start; color:var(--muted); font-size:.79em; margin:0 0 .33em; min-height:1.7em }
.row { display:flex; width:100%; align-items:center; gap:.42em; min-width:0; font-size:.8em; padding:.28em 0; line-height:1.22 }
.datum { border-top:1px solid #253a43 }
.row .icon { width:1.14em; height:1.14em }
.row-label { flex:1 }
.row .reading { margin-left:auto; text-align:right; font-variant-numeric:tabular-nums }
.detail .row { flex:1; font-size:.91em; padding:.25em 0 }
.detail .reading { font-weight:650 }
.exact-time { display:block; color:var(--muted); font-weight:400; margin-top:.16em }
.exact-time:empty { display:none }
.lqi-bars { display:inline-flex; align-items:end; gap:2px; margin-right:.36em; height:1em; vertical-align:-.13em; color:#87dbd3 }
.lqi-bars[hidden] { display:none }
.lqi-bars>span { width:.18em; height:26%; background:#48626a; border-radius:1px }
.lqi-bars>span:nth-child(2) { height:51% }
.lqi-bars>span:nth-child(3) { height:76% }
.lqi-bars>span:nth-child(4) { height:100% }
.lqi-bars>span.filled { background:currentColor }
[data-battery-grade=normal] { --battery-color:#63ed8c }
[data-battery-grade=low] { --battery-color:#f3d45d }
[data-battery-grade=critical] { --battery-color:#ff505b }
.battery-row .reading { white-space:nowrap }
.battery-bar { display:inline-block; width:1.04em; height:.5em; margin-right:.36em; vertical-align:.05em;
  border-radius:2px; box-shadow:inset 0 0 0 1px #a2a9b0; background:#465158; overflow:hidden }
.battery-fill { display:block; height:100%; background:var(--battery-color,transparent) }
.battery-fill[hidden] { display:none }
.lifetime-row .reading { white-space:nowrap }
.lifetime-row .row-label { overflow-wrap:anywhere }
.lifetime-row .icon { flex:none }
.lifetime-bar { display:inline-block; width:1.04em; height:.5em; margin-right:.36em; vertical-align:.05em;
  border-radius:2px; background:#a2a9b0 }
[data-lifetime-grade=good] .lifetime-bar { background:#63ed8c }
[data-lifetime-grade=soon] .lifetime-bar { background:#f3d45d }
[data-lifetime-grade=expired] .lifetime-bar { background:#ff505b }
.tile-siren { display:flex; align-items:center; gap:.3em; font-size:.8em; margin-bottom:.22em }
.tile-siren .icon { width:1.14em; height:1.14em }
.siren-reading,.tile-siren .icon { color:var(--status) }
.siren-reading { font-weight:650 }
.metrics { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:.42em }
.metric { display:flex; flex-direction:column; justify-content:center; align-items:center; gap:.34em; min-width:0; min-height:5.55em; padding:.52em .23em; text-align:center }
.metric .icon { width:1.65em; height:1.65em; color:var(--cyan) }
.metric strong { color:#ade6d7; font-size:1.18em; line-height:1.1 }
.metric small { font-size:.72em; line-height:1.15; color:#e8edf0 }
.metric .estimate { color:var(--muted); font-size:.65em }
.metric:disabled strong { color:var(--muted) }
[data-air-grade=good] { --air-rating:#63ed8c }
[data-air-grade=medium] { --air-rating:#eac34b }
[data-air-grade=poor] { --air-rating:#ff505b }
.air-purity { grid-column:span 2; gap:.28em; padding-inline:.4em }
.air-heading { display:flex; align-items:center; justify-content:center; gap:.4em }
.air-heading .icon { width:1.25em; height:1.25em }
.air-heading strong { font-size:.86em; color:inherit }
.air-readings { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); width:100%; align-items:stretch }
.air-reading { display:flex; flex-direction:column; align-items:center; gap:.18em; min-width:0; min-height:44px; text-align:center; border-radius:.3em }
.air-reading+.air-reading { border-inline-start:1px solid var(--border) }
.air-reading strong { color:var(--air-rating,#ade6d7) }
.air-scale {
  width:calc(100% - .7em); min-height:.38em; position:relative; margin-block:.1em;
  background:linear-gradient(to right,#63ed8c 0 33.333%,#eac34b 33.333% 66.667%,#ff505b 66.667% 100%);
  border-radius:1em;
}
.air-marker {
  position:absolute; left:var(--air-position); top:50%; width:.62em; aspect-ratio:1;
  transform:translate(-50%,-50%); border:1px solid #f1f7fa; background:var(--air-rating);
  box-shadow:0 0 0 1px #091820; border-radius:50%;
}
.air-purity .air-label { color:var(--air-rating,var(--muted)); font-weight:650 }
.all { padding:.7em .8em .8em }
.section-head { display:flex; align-items:center; gap:.75em; flex-wrap:wrap; margin-bottom:.65em }
.count { background:#22353e; padding:.22em .6em; border-radius:.55em; font-size:.76em }
.control { display:inline-flex; align-items:center; justify-content:center; gap:.4em; padding:.53em .7em; font-size:.84em; min-height:2.5em }
.control .icon,.add .icon { color:var(--cyan) }
.control[aria-pressed=true] { border-color:var(--cyan) }
.control:disabled { color:#9aaeb7; background:#112129 }
.control:disabled .icon { color:#84aeb9 }
.add-small { border-color:#37727c; color:var(--cyan); padding:.15em .65em; min-height:1.9em }
.tiles { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,var(--tile-width,205px)),1fr)); gap:.63em }
.tiles.sparse { grid-template-columns:repeat(auto-fit,minmax(min(100%,var(--tile-width,205px)),min(100%,max(var(--tile-width,205px),14em)))) }
.tile { min-width:0; padding:.65em .72em; display:flex; flex-direction:column; gap:.14em }
.tile[aria-pressed=true] { border-color:var(--status); box-shadow:0 0 0 1px var(--status),inset 0 0 .75em color-mix(in srgb,var(--status) 18%,transparent) }
.tile-head { min-height:2.65em }
.tile-head strong { font-size:.96em }
.tile-head>.icon { width:.85em; margin-left:auto }
.tile-status { margin:.4em 0 .25em; font-size:.92em }
.tile-footer { display:flex; flex-wrap:wrap; justify-content:space-between; gap:.35em; border-top:1px solid var(--border); margin-top:auto; padding-top:.43em }
.tile-footer>span { display:inline-flex; align-items:center; gap:.26em; font-size:.76em }
.tile-footer .icon { color:var(--cyan) }
.tile-footer .tile-aqi { color:var(--air-rating,inherit) }
.tile-footer .tile-aqi .icon { color:var(--air-rating,var(--cyan)) }
.add { display:flex; align-items:center; justify-content:center; flex-direction:column; gap:.55em; min-height:5.1em; width:100%; max-width:10em; align-self:center; justify-self:center; text-align:center; border:1px dashed #5892a1; border-radius:.65em; padding:.8em; color:#e5eef1 }
.add .icon { width:1.8em; height:1.8em }
.add strong { max-width:13ch }
.tiles.sparse .add { justify-self:start }
.alarm { display:flex; align-items:center; gap:1em; padding:.65em .87em; flex-wrap:wrap }
.alarm-title { display:flex; align-items:center; gap:.6em }
.alarm-title>.icon { width:1.8em; height:1.8em }
.alarm-title small,.alarm-report small { display:block; margin-top:.1em }
.alarm-report { padding-left:1em; border-left:1px solid #45616b }
.relay { padding:.65em .87em }
.relay > small { display:block }
.notification-dashboard { padding:.65em .87em }
.notification-dashboard > small { display:block }
.relay-history, .notification-history { margin-top:.4em }
.relay-event { margin:.4em 0; border-top:1px solid var(--border); padding-top:.35em; }
.relay-event ul { margin:.3em 0; padding-inline-start:1.35em }
.alarm-status { color:var(--status); font-size:.92em }
.alarm-actions,.single-actions { display:flex; align-items:center; gap:.48em; flex-wrap:wrap }
.group-targets { flex-basis:100% }
.native-alarm { flex:1 0 100%; min-width:0 }
.alarm-tools { display:flex; align-items:center; gap:.5em; flex-wrap:wrap; margin-left:auto }
.alarm-actions { flex:1 0 100% }
.alarm-actions,.single-actions { align-items:start }
.action-choice { display:grid; gap:.25em; flex:1 1 10em; max-width:19em }
.action-choice .control { width:100% }
.action-reason { display:block; line-height:1.15; overflow-wrap:anywhere }
.controls-locked .action-reason,.action-reason:empty,.request-note:empty,.duplicate-note:empty { display:none }
.action-reason,.request-note { color:var(--muted) }
.request-note { display:block; margin:.3em 0 }
.duplicate-note { color:#f3d45d }
.device-test { display:grid; gap:.4em; justify-items:start }
.alarm-panel { display:flex; align-items:center; flex-wrap:wrap; gap:.6em 1em; padding:.7em .9em }
.preview-warning { display:block; padding:.5em .8em; border:1px solid #f3d45d; border-radius:.4em; color:#f3d45d; background:#302611 }

.message { white-space:pre-line; width:100%; font-size:.84em; color:#d6e2e5 }
.message:empty { display:none }
.popup { margin:auto; max-width:min(36em,calc(100vw - 1rem)); max-height:calc(100dvh - 1rem); overscroll-behavior:contain; overflow:auto; padding:1em; color:#e8f4f8; background:#0d202a; border:1px solid #4c6a78; border-radius:.8em }
.popup::backdrop { background:#020a11ba }
.popup>*+* { margin-top:.7em }
.popup-head { display:flex; justify-content:space-between; align-items:center; gap:.65em }
.extra-row { display:flex; width:100%; justify-content:space-between; align-items:center; min-height:2.55em; gap:.65em; padding:.35em .25em; border-bottom:1px solid var(--border) }
.group-devices { padding:.5em .75em .65em; border:1px solid var(--border); border-radius:.5em }
.group-devices label { display:flex; align-items:center; gap:.5em; padding:.35em 0 }
@container (min-width:851px) and (max-width:1140px) {
 .detail { padding:.68em; gap:.48em }
 .detail-top { grid-template-columns:minmax(0,1.65fr) minmax(0,1fr) }
 .device-heading h2 { font-size:1.31em }
 .detail .state { font-size:1.17em }
 .detail .row { font-size:.86em }
 .metric { padding-inline:.15em }
 .metric strong { font-size:1.04em }
}
@container(max-width:850px) {
 .card,.popup { font-size:var(--font-mobile,100%) }
 .upper { grid-template-columns:1fr }
 .summary { grid-template-columns:1fr 1fr 1fr; gap:.4em 0 }
 .summary-cell.overall { grid-column:span 2 }
 .summary-cell:nth-child(3) { border-left:0 }
 .summary-cell { justify-content:flex-start; padding:.18em .55em }
 .summary-add { justify-content:flex-start; font-size:.85em; padding-inline:.5em; min-height:44px }
 .tiles,.tiles.sparse { grid-template-columns:repeat(var(--mobile-columns,1),minmax(0,1fr)) }
 .add { max-width:100%; flex-direction:row; min-height:44px }
 .add strong { max-width:none }
 .marker,.room-label { left:var(--mx); top:var(--my) }
 .marker { width:clamp(30px,5.8cqw,44px) }
 .marker-label { max-width:24cqw }
 .alarm-tools { margin-left:0 }
 .control,.icon-button { min-height:44px }
 .icon-button { min-width:44px }
 .compact .tile .row:not(.low) { display:none }
 .section-head { gap:.5em }
}
@container(max-width:525px) {
 .card { padding:.4em; gap:.5em }
 .head { gap:.5em; padding:.2em .15em }
 .head-device { width:2.5em }
 h1 { font-size:1.32em }
 .head p { font-size:.78em }
 .summary-cell strong { font-size:1.02em }
 .summary-cell small,.summary-add { font-size:.72em }
 .summary-cell .icon { width:1.25em; height:1.25em }
 .summary-cell.overall { padding-left:.6em }
 .summary-cell.overall .icon { width:1.65em; height:1.65em }
 .summary-device { width:1.5em }
 .detail,.all,.alarm { padding:.65em }
 .detail-top { grid-template-columns:minmax(0,1.35fr) minmax(0,.75fr) }
 .detail .row { font-size:.86em }
 .detail .row-label { hyphens:auto }
 .detail-heading { margin-bottom:.2em }
 .device-photo { max-height:11em }
 .device-heading .device-symbol { display:none }
 .device-heading h2 { font-size:1.24em }
 .detail .state { font-size:1.13em }
 .metric { min-height:4.5em; padding:.3em }
 .metrics { grid-template-columns:repeat(6,minmax(0,1fr)) }
 .metrics > .metric:nth-child(-n+2) { grid-column:span 3 }
 .air-purity { grid-column:span 4 }
 .metrics > .metric:last-child { grid-column:span 2 }
 .tile { padding:.55em }
 .alarm { gap:.65em; align-items:start }
 .alarm-report { padding-left:.55em }
 .alarm-actions { flex:1 1 100% }
 .add-small { margin-left:auto }
 .tile .row { flex-wrap:wrap }
 .tile .reading { max-width:100% }
 .alarm-actions .action-choice,.single-actions .action-choice { flex-basis:8.3em }
 button.room-label::after { inset:-.62em -.34em }
 .room-label,.marker-label { font-size:clamp(9px,2.5cqw,12px) }
}
@media(prefers-reduced-motion:reduce) { *,*::before,*::after { animation:none!important; transition:none!important } }
`;
}
