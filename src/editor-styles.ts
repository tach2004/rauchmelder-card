namespace Rauchmelder {
  export const mobilePreviewQuery = '(max-width: 700px), (pointer: coarse) and (max-width: 1024px), (pointer: coarse) and (max-height: 600px)';
  export const editorCss = `
    :host { display:block; font-family:var(--primary-font-family,system-ui,sans-serif); color:var(--primary-text-color,#26333c); }
    * { box-sizing:border-box }
    .form,.section-body,.device,.room,.mapping { display:grid; gap:12px; min-width:0 }
    details.group,fieldset { margin:0; padding:0; min-width:0; border:1px solid var(--divider-color,#89979d); border-radius:10px; }
    summary { cursor:pointer; font-weight:600; padding:12px; }
    .section-body,fieldset,.mapping { padding:12px; }
    legend { font-weight:650; padding:0 4px; max-width:100%; overflow-wrap:anywhere }
    .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,195px),1fr)); gap:10px; align-items:start; }
    .field { display:grid; gap:5px; font-size:.93em; position:relative; min-width:0; }
    input:not([type=checkbox]), select, button {
      min-width:0; max-width:100%; min-height:42px; border:1px solid var(--divider-color,#778c97);
      border-radius:6px; padding:7px 10px; font:inherit; color:inherit; background:var(--card-background-color,#fff);
    }
    input:not([type=checkbox]),select { width:100% }
    button { cursor:pointer; } button:disabled { opacity:.5; cursor:default }
    :focus-visible { outline:2px solid var(--primary-color,#248399); outline-offset:1px }
    .tools { display:flex; flex-wrap:wrap; gap:7px; align-items:center; }
    .check { display:flex; align-items:center; gap:8px; min-height:40px; }
    .hint,.status { margin:0; color:var(--secondary-text-color,#526670); font-size:.88em; overflow-wrap:anywhere; }
    .picker-row { display:flex; gap:3px; }
    .choices { position:absolute; top:100%; inset-inline:0; z-index:4; max-height:15rem; overflow:auto;
      border:1px solid var(--divider-color,#738793); border-radius:5px; background:var(--card-background-color,#fff); }
    .choices[hidden] { display:none }
    [role=option],.empty { padding:8px; overflow-wrap:anywhere; }
    [role=option] { cursor:pointer }
    [role=option][aria-disabled=true] { cursor:not-allowed; color:var(--secondary-text-color,#526670) }
    .visual-test,.preview-frame { min-width:0 }
    .large-preview {
      position:fixed; inset:0; margin:auto; padding:0; overflow:hidden; width:min(1280px,96%);
      height:92vh; height:92dvh; max-width:none; max-height:none; border:1px solid #536e79;
      border-radius:10px; background:#030d14; color:#f1f7fa; color-scheme:dark;
    }
    .large-preview[open] { display:grid; grid-template-rows:auto minmax(0,1fr); }
    .large-preview::backdrop { background:#02090dd9; }
    .preview-toolbar { display:flex; align-items:center; justify-content:space-between; gap:8px;
      padding:6px 12px; background:#332913; color:#ffe680; overflow-wrap:anywhere; }
    .preview-toolbar button { flex:none; width:44px; min-height:44px; font-size:1.5em; line-height:1;
      color:#fff; background:#322d24; }
    .preview-scroll { min-width:0; min-height:0; overflow:auto; overflow-x:hidden; overscroll-behavior:contain; }
    @media ${mobilePreviewQuery} {
      .large-preview { width:100%; height:100%; height:100dvh; border:0; border-radius:0;
        padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px)
                env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px); }
    }
    .preview-warning { position:sticky; top:0; z-index:2; padding:8px; border-radius:5px; color:#ffe680; background:#332913; }
    [role=option][aria-selected=true],[role=option]:hover { background:var(--secondary-background-color,#e3eaf0) }
    .position-preview { position:relative; width:100%; min-width:0; background:#122333; border-radius:8px; overflow:hidden; }
    .position-preview > img { display:block; width:100%; height:auto; }
    .pin { position:absolute; transform:translate(-50%,-50%); max-width:40%; overflow:hidden; text-overflow:ellipsis;
      white-space:nowrap; touch-action:none; cursor:grab; color:white; background:#163341; border:1px solid #9bdcea;
      font-size:12px; min-height:24px; padding:3px 6px; }
    .pin img { width:1.4em; height:auto; margin-right:4px; pointer-events:none; vertical-align:middle; }
    .pin[data-kind=room] { border-style:dashed; background:#26333b; }
    .coordinates { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
    .coordinates h4 { grid-column:1/-1; margin:0; overflow-wrap:anywhere; }
    button[aria-pressed=true] { border-color:var(--primary-color,#248399); font-weight:700 }
  `;
}
