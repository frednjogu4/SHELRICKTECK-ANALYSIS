/*
 * Watchlist terminal styles. The shared Command Centre stylesheet (panels,
 * badges, buttons, the chart) is reused as is; this adds the Watchlist's own
 * layout under .wlx and defines the palette variables on its host, so the
 * shared .mcc-* classes render identically here. No gradients; the only
 * motion is the loading skeleton (reduced-motion respected).
 */
export const WATCH_CSS = String.raw`
#view-watch.wlx-host{--mcc-bg:#0A0E16;--mcc-bg2:#10151F;--mcc-card:#141A26;--mcc-line:#1A2130;--mcc-gold:#E0B45C;--mcc-bull:#2ECC8F;--mcc-bear:#F0616D;--mcc-mute:#8B95A7;--mcc-text:#FFFFFF;--mcc-amber:#F2A93B;--mcc-info:#5BA8F5}
#view-watch.wlx-host.wlx-cb{--mcc-bull:#3D9BF5;--mcc-bear:#F29A38}
#view-watch.wlx-host > .wlx-legacy[hidden]{display:none!important}
.wlx{gap:10px}
.wlx .num{text-align:right;font-variant-numeric:tabular-nums}
.wlx-flash{display:flex;justify-content:space-between;align-items:center;gap:10px;border:1px solid var(--mcc-line);border-left:4px solid var(--mcc-gold);background:var(--mcc-card);border-radius:8px;padding:7px 12px;font-size:12.5px}
.wlx-flash.t-bad{border-left-color:var(--mcc-bear)} .wlx-flash.t-good{border-left-color:var(--mcc-bull)} .wlx-flash.t-warn{border-left-color:var(--mcc-amber)}

/* header */
.wlx-header{display:grid;grid-template-columns:minmax(230px,1fr) minmax(0,2.6fr) auto;gap:10px 16px;align-items:center;background:var(--mcc-bg2);border:1px solid var(--mcc-line);border-radius:10px;padding:12px 14px}
.wlx-title h1{font-size:20px;letter-spacing:.12em}
.wlx-title p{margin:2px 0 0;color:var(--mcc-mute);font-size:12px}
.wlx-chips{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px}
.wlx-actions{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}

/* summary */
.wlx-summary{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}
.wlx-kpi{background:var(--mcc-bg2);border:1px solid var(--mcc-line);border-radius:9px;padding:9px 12px;text-align:left;cursor:pointer;min-width:0;color:var(--mcc-text)}
.wlx-kpi:hover{border-color:#2A3346}
.wlx-kpi:focus-visible,.wlx-th button:focus-visible,.wlx-tab:focus-visible,.wlx-row:focus-visible,.wlx-iconbtn:focus-visible,.wlx-menu button:focus-visible{outline:2px solid var(--mcc-gold);outline-offset:1px}
.wlx-kpi span{display:block;font-size:10.5px;text-transform:uppercase;letter-spacing:.07em;color:var(--mcc-mute)}
.wlx-kpi b{display:block;font-size:20px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wlx-kpi small{display:block;color:var(--mcc-mute);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

/* toolbar */
.wlx-toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:var(--mcc-bg2);border:1px solid var(--mcc-line);border-radius:10px;padding:8px 10px}
.wlx-tabs{display:flex;gap:2px;overflow-x:auto;max-width:100%;scrollbar-width:thin}
.wlx-tab{background:none;border:0;border-bottom:2px solid transparent;padding:6px 10px;cursor:pointer;color:var(--mcc-mute);white-space:nowrap;font-size:12.5px}
.wlx-tab.on{color:var(--mcc-gold);border-bottom-color:var(--mcc-gold);font-weight:600}
.wlx-tab small{color:var(--mcc-mute);margin-left:4px;font-weight:400}
.wlx-filters{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-left:auto}
.wlx-select{background:var(--mcc-bg);border:1px solid var(--mcc-line);border-radius:7px;color:var(--mcc-text);padding:5px 8px;font:inherit;font-size:12px;min-width:0}
.wlx-search{width:190px}
.wlx-listpick{display:flex;gap:6px;align-items:center}
.wlx-listpick .wlx-select{font-weight:600;max-width:210px}

/* main layout */
.wlx-main{display:grid;grid-template-columns:minmax(0,1fr) 400px;gap:10px;align-items:start}
.wlx-main.no-detail{grid-template-columns:minmax(0,1fr)}
.wlx-grid2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px}

/* table */
.wlx-tablewrap{overflow-x:auto;max-width:100%;-webkit-overflow-scrolling:touch}
.wlx-table{border-collapse:separate;border-spacing:0;width:100%;table-layout:fixed;min-width:1080px;font-size:12.5px}
.wlx-table th,.wlx-table td{padding:7px 8px;border-bottom:1px solid var(--mcc-line);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wlx-density-comfortable .wlx-table th,.wlx-density-comfortable .wlx-table td{padding:11px 10px}
.wlx-table thead th{position:sticky;top:0;background:var(--mcc-bg2);z-index:1;font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;color:var(--mcc-mute);font-weight:600}
.wlx-th{position:relative}
.wlx-th button{background:none;border:0;padding:0;cursor:pointer;color:inherit;font:inherit;letter-spacing:inherit;text-transform:inherit;width:100%;text-align:inherit}
.wlx-th.num button{text-align:right}
.wlx-th .arr{color:var(--mcc-gold);margin-left:3px}
.wlx-resize{position:absolute;right:0;top:0;bottom:0;width:7px;cursor:col-resize;touch-action:none}
.wlx-resize:hover,.wlx-resize.on{background:rgba(224,180,92,.35)}
.wlx-row{cursor:pointer}
.wlx-row:hover td{background:rgba(255,255,255,.025)}
.wlx-row.sel td{background:rgba(224,180,92,.07)}
.wlx-row.sel td:first-child{box-shadow:inset 3px 0 0 var(--mcc-gold)}
.wlx-sym b{display:block;font-size:13px}
.wlx-sym small{display:block;color:var(--mcc-mute);font-size:10.5px;overflow:hidden;text-overflow:ellipsis}
.wlx-sym .flags{display:inline-flex;gap:3px;margin-left:5px;vertical-align:1px}
.wlx-tick-up{color:var(--mcc-bull)} .wlx-tick-down{color:var(--mcc-bear)}
.wlx-sig{display:inline-block;min-width:46px;text-align:center;border-radius:5px;padding:2px 6px;font-weight:700;font-size:11px;border:1px solid var(--mcc-line);color:var(--mcc-mute)}
.wlx-sig.buy{color:var(--mcc-bull);border-color:rgba(46,204,143,.45);background:rgba(46,204,143,.1)}
.wlx-sig.sell{color:var(--mcc-bear);border-color:rgba(240,97,109,.45);background:rgba(240,97,109,.1)}
.wlx-sig.wait{color:var(--mcc-gold);border-color:rgba(224,180,92,.4)}
.wlx-cb .wlx-sig.buy{border-color:rgba(61,155,245,.45);background:rgba(61,155,245,.1)} .wlx-cb .wlx-sig.sell{border-color:rgba(242,154,56,.45);background:rgba(242,154,56,.1)}
.wlx-spark{display:block}
.wlx-iconbtn{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:6px;padding:3px 8px;cursor:pointer;color:var(--mcc-text);font-size:12px}
.wlx-iconbtn:hover{border-color:var(--mcc-gold)}
.wlx-actcell{overflow:visible!important;position:relative}
.wlx-menu{position:absolute;right:6px;top:calc(100% - 4px);z-index:20;background:var(--mcc-card);border:1px solid #2A3346;border-radius:8px;padding:4px;min-width:210px;box-shadow:0 10px 30px rgba(0,0,0,.45);display:flex;flex-direction:column}
.wlx-menu button{background:none;border:0;text-align:left;padding:6px 9px;border-radius:5px;cursor:pointer;color:var(--mcc-text);font-size:12.5px}
.wlx-menu button:hover{background:rgba(255,255,255,.05)}
.wlx-menu button:disabled{color:var(--mcc-mute);cursor:default;background:none}
.wlx-menu hr{border:0;border-top:1px solid var(--mcc-line);margin:3px 0}
.wlx-menu .k{display:block;font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--mcc-mute);padding:4px 9px 2px}
.wlx-foot{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:11px;color:var(--mcc-mute);margin-top:8px}

/* matrix */
.wlx-mtx{border-collapse:collapse;width:100%;font-size:12px}
.wlx-mtx th,.wlx-mtx td{padding:4px 6px;border-bottom:1px solid var(--mcc-line);text-align:center;white-space:nowrap}
.wlx-mtx th:first-child,.wlx-mtx td:first-child{text-align:left}
.wlx-mtx thead th{font-size:10.5px;color:var(--mcc-mute)}
.wlx-mtx td.al{text-align:left;color:var(--mcc-mute);font-size:11.5px}
.wlx-mtx td.al.up{color:var(--mcc-bull)} .wlx-mtx td.al.down{color:var(--mcc-bear)}
.mcc-cell.na{opacity:.55}
.mcc-cell.loading{animation:mcc-pulse 1.4s ease-in-out infinite}

/* movers */
.wlx-movers{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.wlx-mover h3{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--mcc-mute);margin:0 0 4px}
.wlx-mover ol{list-style:none;margin:0;padding:0}
.wlx-mover li button{display:flex;justify-content:space-between;width:100%;gap:8px;background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:6px;padding:5px 8px;margin-bottom:4px;cursor:pointer;color:var(--mcc-text);font-size:12px}
.wlx-mover li button:hover{border-color:var(--mcc-gold)}

/* detail */
.wlx-detail{position:sticky;top:8px;max-height:calc(100vh - 16px);overflow-y:auto}
.wlx-dhead{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}
.wlx-dhead h2{font-size:18px;letter-spacing:.04em}
.wlx-dprice{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin:10px 0}
.wlx-dprice div,.wlx-kv div{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:7px;padding:6px 8px;min-width:0}
.wlx-dprice span,.wlx-kv span{display:block;font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--mcc-mute)}
.wlx-dprice b,.wlx-kv b{display:block;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wlx-kv{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.wlx-kv small{display:block;color:var(--mcc-mute);font-size:10.5px;white-space:normal}
.wlx-qa{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.wlx-qa .mcc-btn{width:100%;text-align:left}
.wlx-detail .mcc-chart-plot svg{max-width:100%}
.wlx-sheet-close{display:none}

/* dialogs */
.wlx-backdrop{position:fixed;inset:0;background:rgba(5,8,13,.72);z-index:1000;display:flex;align-items:flex-start;justify-content:center;padding:5vh 12px;overflow-y:auto}
.wlx-dialog{background:var(--mcc-bg2);border:1px solid #2A3346;border-radius:12px;width:min(640px,100%);color:var(--mcc-text);box-shadow:0 20px 60px rgba(0,0,0,.6);font-size:13px}
.wlx-dialog.wide{width:min(860px,100%)}
.wlx-dialog > header{display:flex;justify-content:space-between;align-items:center;padding:12px 16px;border-bottom:1px solid var(--mcc-line)}
.wlx-dialog > header h2{font-size:14px;text-transform:uppercase;letter-spacing:.08em;margin:0}
.wlx-dialog .body{padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.wlx-dialog footer{display:flex;justify-content:flex-end;gap:8px;padding:12px 16px;border-top:1px solid var(--mcc-line);flex-wrap:wrap}
.wlx-field{display:flex;flex-direction:column;gap:4px}
.wlx-field > span{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--mcc-mute)}
.wlx-field small{color:var(--mcc-mute);font-size:11px}
.wlx-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.wlx-check{display:flex;gap:7px;align-items:center;font-size:12.5px}
.wlx-errors{margin:0;padding:8px 12px 8px 26px;border:1px solid rgba(240,97,109,.4);border-radius:7px;color:var(--mcc-bear);background:rgba(240,97,109,.06)}
.wlx-hits{list-style:none;margin:0;padding:0;max-height:52vh;overflow-y:auto;border:1px solid var(--mcc-line);border-radius:8px}
.wlx-hits li{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:10px;align-items:center;padding:7px 10px;border-bottom:1px solid var(--mcc-line)}
.wlx-hits li:last-child{border-bottom:0}
.wlx-hits b{display:block} .wlx-hits small{color:var(--mcc-mute)}
.wlx-lists{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.wlx-lists li{display:flex;flex-wrap:wrap;gap:6px;align-items:center;background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:8px;padding:7px 10px}
.wlx-lists li.on{border-color:var(--mcc-gold)}
.wlx-lists li .nm{flex:1;min-width:120px}
.wlx-symchips{display:flex;flex-wrap:wrap;gap:5px}
.wlx-symchip{display:inline-flex;align-items:center;gap:3px;background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:6px;padding:2px 4px 2px 8px;font-size:12px}
.wlx-symchip button{background:none;border:0;color:var(--mcc-mute);cursor:pointer;padding:0 3px;font-size:12px}
.wlx-symchip button:hover{color:var(--mcc-gold)}
.wlx-atable{width:100%;border-collapse:collapse;font-size:12px}
.wlx-atable th,.wlx-atable td{padding:6px 6px;border-bottom:1px solid var(--mcc-line);text-align:left;vertical-align:top}
.wlx-atable thead th{font-size:10.5px;color:var(--mcc-mute);text-transform:uppercase;letter-spacing:.05em}
.wlx-hist{margin:4px 0 0;padding-left:16px;color:var(--mcc-mute);font-size:11.5px}

/* responsive */
@media (max-width:1380px){.wlx-main{grid-template-columns:minmax(0,1fr) 360px}.wlx-header{grid-template-columns:1fr auto}.wlx-chips{grid-column:1/-1;grid-row:2}}
@media (max-width:1100px){
  .wlx-main{grid-template-columns:minmax(0,1fr)}
  .wlx-detail{position:fixed;inset:0 0 0 auto;width:min(440px,100%);max-height:none;height:100%;z-index:900;border-radius:0;box-shadow:-20px 0 50px rgba(0,0,0,.55)}
  .wlx-sheet-close{display:inline-flex}
  .wlx-movers{grid-template-columns:repeat(2,minmax(0,1fr))}
  .wlx-grid2{grid-template-columns:minmax(0,1fr)}
}
@media (max-width:760px){
  .wlx{padding:8px}
  .wlx-header{grid-template-columns:1fr;padding:10px}
  .wlx-title h1{font-size:17px}
  .wlx-chips{grid-template-columns:repeat(2,minmax(0,1fr))}
  .wlx-actions{justify-content:flex-start}
  .wlx-summary{grid-template-columns:repeat(2,minmax(0,1fr))}
  .wlx-summary .wlx-kpi:last-child{grid-column:1/-1}
  .wlx-kpi b{font-size:17px}
  .wlx-filters{margin-left:0;width:100%}
  .wlx-search{width:100%;flex:1 1 100%}
  .wlx-filters .wlx-select{flex:1 1 30%}
  .wlx-detail{width:100%}
  .wlx-fields{grid-template-columns:minmax(0,1fr)}
  .wlx-movers{grid-template-columns:minmax(0,1fr)}
  .wlx-qa{grid-template-columns:minmax(0,1fr)}
  .wlx-dprice{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media (prefers-reduced-motion:reduce){.mcc-cell.loading{animation:none}}
`;
