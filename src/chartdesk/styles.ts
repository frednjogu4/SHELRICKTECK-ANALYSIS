/* Chart Desk styles: scoped to .cd-root, SHELRICKTECK desk palette. Original design. */
export const DESK_CSS = `
.cd-root{--cd-bg:#0A0E16;--cd-bg2:#10151F;--cd-bg3:#141A26;--cd-line:#1A2130;--cd-line2:#253047;--cd-gold:#E0B45C;--cd-bull:#2ECC8F;--cd-bear:#F0616D;--cd-neu:#8B95A7;--cd-text:#F4F6FA;--cd-text2:#9AA4B5;--cd-warn:#E8A13A;
  position:relative;display:flex;flex-direction:column;background:var(--cd-bg);color:var(--cd-text);border:1px solid var(--cd-line);border-radius:12px;height:max(640px,calc(100vh - 96px));overflow:hidden;font-size:13px;font-family:inherit}
.cd-root *{box-sizing:border-box}
.cd-view-head{margin-bottom:10px!important}
.cd-view-head .sub{max-width:980px}
.cd-root button{font:inherit;color:inherit}
.cd-root [data-tone="bull"]{color:var(--cd-bull)}
.cd-root [data-tone="bear"]{color:var(--cd-bear)}
.cd-root [data-tone="neutral"]{color:var(--cd-neu)}
.cd-root [data-tone="warn"]{color:var(--cd-warn)}
.cd-root h4{margin:10px 0 6px;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--cd-text2)}
/* ---- top bar ---- */
.cd-top{position:relative;display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:7px 10px;background:var(--cd-bg2);border-bottom:1px solid var(--cd-line);z-index:5}
.cd-top-right{margin-left:auto;display:flex;gap:6px}
.cd-search{position:relative}
.cd-symbtn{display:flex;align-items:baseline;gap:8px;background:var(--cd-bg3);border:1px solid var(--cd-line2);border-radius:8px;padding:6px 10px;cursor:pointer;max-width:260px}
.cd-symbtn b{font-size:15px;letter-spacing:.02em}
.cd-symbtn span{color:var(--cd-text2);font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cd-symbtn i{font-style:normal;color:var(--cd-gold)}
.cd-pop{position:absolute;top:calc(100% + 6px);left:0;z-index:30;background:var(--cd-bg2);border:1px solid var(--cd-line2);border-radius:10px;box-shadow:0 18px 40px rgba(0,0,0,.5);padding:10px;display:flex;flex-direction:column;gap:8px;width:320px;max-width:calc(100vw - 24px)}
.cd-pop-right{left:auto;right:10px}
.cd-pop.wide{width:380px}
.cd-search-pop{width:380px}
.cd-search-list{max-height:min(60vh,440px);overflow:auto;display:flex;flex-direction:column}
.cd-search-list.small{max-height:220px}
.cd-group{font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:var(--cd-gold);padding:8px 6px 4px}
.cd-search-item{display:grid;grid-template-columns:86px 1fr auto;gap:8px;align-items:center;text-align:left;background:none;border:0;border-radius:6px;padding:6px;cursor:pointer}
.cd-search-item:hover,.cd-search-item[aria-selected="true"]{background:var(--cd-bg3)}
.cd-search-item span{color:var(--cd-text2);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cd-search-item em{font-style:normal;font-size:10px;font-weight:700;letter-spacing:.05em}
.cd-search-item em.ok{color:var(--cd-bull)}
.cd-search-item em.no{color:var(--cd-neu)}
.cd-quote{display:flex;align-items:center;gap:8px;padding:0 6px;min-width:0;flex-wrap:wrap}
.cd-px{font-size:17px;font-variant-numeric:tabular-nums}
.cd-quote span{font-variant-numeric:tabular-nums;font-size:12.5px}
.cd-px.muted{color:var(--cd-text2)}
.cd-tag{font-size:10px!important;color:var(--cd-neu);text-transform:uppercase;letter-spacing:.06em}
.cd-tfs{display:flex;align-items:center;gap:2px;background:var(--cd-bg3);border:1px solid var(--cd-line);border-radius:8px;padding:2px}
.cd-tfs button{background:none;border:0;border-radius:6px;padding:4px 7px;cursor:pointer;color:var(--cd-text2);font-weight:600;font-size:12px}
.cd-tfs button.on{background:var(--cd-gold);color:#1A1405}
.cd-tfs .cd-select{border:0;background:none;padding:3px 4px}
.cd-btn{background:var(--cd-bg3);border:1px solid var(--cd-line2);border-radius:8px;padding:6px 10px;cursor:pointer;font-weight:600;font-size:12.5px;white-space:nowrap}
.cd-btn:hover{border-color:var(--cd-gold)}
.cd-btn.on{border-color:var(--cd-gold);color:var(--cd-gold)}
.cd-btn.sm{padding:4px 8px;font-size:11.5px}
.cd-btn.ghost{background:transparent}
.cd-btn.danger{color:var(--cd-bear)}
.cd-btn:disabled{opacity:.45;cursor:default}
.cd-select,.cd-input{background:var(--cd-bg3);color:var(--cd-text);border:1px solid var(--cd-line2);border-radius:8px;padding:6px 8px;font:inherit;font-size:12.5px;min-width:0}
.cd-input{width:100%}
.cd-select.sm,.cd-input.sm{padding:3px 6px;font-size:11.5px;width:auto;max-width:140px}
.cd-input:focus,.cd-select:focus,.cd-btn:focus-visible,.cd-canvas-wrap:focus-visible{outline:2px solid var(--cd-gold);outline-offset:1px}
.cd-badge{display:inline-block;font-size:10px;font-weight:800;letter-spacing:.06em;border-radius:999px;padding:2px 7px;border:1px solid currentColor;white-space:nowrap;line-height:1.35}
.cd-badge.good{color:var(--cd-bull)}
.cd-badge.warn{color:var(--cd-warn)}
.cd-badge.bad{color:var(--cd-bear)}
.cd-badge.muted{color:var(--cd-neu)}
.cd-check{display:flex;align-items:center;gap:7px;font-size:12.5px;cursor:pointer}
.cd-check input{accent-color:#E0B45C}
.cd-field{display:flex;flex-direction:column;gap:4px;font-size:11.5px;color:var(--cd-text2)}
.cd-note{margin:4px 0;font-size:11.5px;color:var(--cd-text2);line-height:1.45;overflow-wrap:anywhere}
.cd-note.warn{color:var(--cd-warn)}
.cd-disclaimer{margin:10px 0 0;font-size:11px;color:var(--cd-neu);border-top:1px solid var(--cd-line);padding-top:8px}
.cd-empty{padding:14px;color:var(--cd-text2);font-size:12.5px;text-align:center;border:1px dashed var(--cd-line2);border-radius:8px}
.cd-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.cd-row-between{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.cd-x{background:none;border:0;color:var(--cd-text2);cursor:pointer;font-size:14px;padding:2px 6px;border-radius:6px}
.cd-x:hover{color:var(--cd-text);background:var(--cd-bg3)}
.cd-link{background:none;border:0;color:var(--cd-gold);cursor:pointer;font-size:11.5px;padding:0}
.cd-chips{display:flex;flex-wrap:wrap;gap:5px}
.cd-chip{font-size:11px;border:1px solid var(--cd-line2);border-radius:999px;padding:2px 8px;background:var(--cd-bg3)}
.cd-chip.btn{cursor:pointer}
.cd-chip.btn:hover{border-color:var(--cd-gold)}
/* ---- body ---- */
.cd-body{flex:1;display:flex;min-height:0;position:relative}
.cd-left{width:44px;flex:none;display:flex;flex-direction:column;align-items:center;gap:2px;padding:6px 0;background:var(--cd-bg2);border-right:1px solid var(--cd-line);overflow-y:auto}
.cd-left button{width:34px;height:32px;display:grid;place-items:center;background:none;border:0;border-radius:7px;cursor:pointer;color:var(--cd-text2);font-size:15px}
.cd-left button:hover{background:var(--cd-bg3);color:var(--cd-text)}
.cd-left button.on{background:rgba(224,180,92,.16);color:var(--cd-gold)}
.cd-left button:disabled{opacity:.35;cursor:default}
.cd-tool-group{display:flex;flex-direction:column;gap:2px;border-top:1px solid var(--cd-line);padding-top:4px;margin-top:2px}
.cd-center{flex:1;min-width:0;display:flex;flex-direction:column}
.cd-viewbar{display:flex;align-items:center;gap:2px;padding:3px 6px;border-bottom:1px solid var(--cd-line);background:var(--cd-bg);flex-wrap:wrap}
.cd-viewbar button{background:none;border:0;border-radius:6px;padding:3px 7px;cursor:pointer;color:var(--cd-text2);font-size:11.5px;font-weight:600}
.cd-viewbar button:hover{color:var(--cd-text);background:var(--cd-bg3)}
.cd-viewbar button.on{color:var(--cd-gold)}
.cd-viewbar button:disabled{opacity:.4;cursor:default}
.cd-hint{margin-left:8px;font-size:11.5px;color:var(--cd-gold)}
.cd-drawbar{display:flex;align-items:center;gap:6px;padding:4px 8px;border-bottom:1px solid var(--cd-line);background:var(--cd-bg2);flex-wrap:wrap}
.cd-sw{width:18px;height:18px;border-radius:50%;border:2px solid transparent;cursor:pointer;padding:0}
.cd-sw.on{border-color:var(--cd-text)}
.cd-hidden-list{display:flex;gap:5px;align-items:center;padding:3px 8px;font-size:11px;color:var(--cd-text2);flex-wrap:wrap}
.cd-grid{flex:1;min-height:0;display:grid;gap:2px;background:var(--cd-line)}
.cd-grid.g-1{grid-template:1fr/1fr}
.cd-grid.g-2h{grid-template:1fr/1fr 1fr}
.cd-grid.g-2v{grid-template:1fr 1fr/1fr}
.cd-grid.g-4{grid-template:1fr 1fr/1fr 1fr}
.cd-grid.g-6{grid-template:1fr 1fr/repeat(3,1fr)}
.cd-grid.g-8{grid-template:1fr 1fr/repeat(4,1fr)}
.cd-pane{position:relative;display:flex;flex-direction:column;min-width:0;min-height:0;background:var(--cd-bg);outline:1px solid transparent}
.cd-pane.is-active{outline-color:rgba(224,180,92,.55);z-index:1}
.cd-pane:fullscreen{background:var(--cd-bg)}
.cd-pane-head{position:absolute;top:4px;left:6px;right:72px;z-index:2;pointer-events:none;display:flex;flex-direction:column;gap:2px}
.cd-legend-row{display:flex;align-items:center;gap:7px;flex-wrap:wrap;font-size:11.5px;text-shadow:0 0 4px #0A0E16}
.cd-legend-row .cd-badge{pointer-events:auto}
.cd-sym{font-size:13px}
.cd-tf{color:var(--cd-gold);font-weight:700}
.cd-ct{color:var(--cd-text2)}
.cd-ohlc{font-variant-numeric:tabular-nums;color:var(--cd-text2)}
.cd-ohlc b{color:var(--cd-text);font-weight:600}
.cd-ind{font-size:11px}
.cd-canvas-wrap{position:relative;flex:1;min-height:0;overflow:hidden;touch-action:none}
.cd-canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.cd-over{cursor:crosshair}
.cd-ref{touch-action:auto}
.cd-ref iframe{width:100%;height:100%;border:0}
.cd-latest{position:absolute;right:76px;bottom:44px;z-index:3;background:var(--cd-bg3);border:1px solid var(--cd-gold);color:var(--cd-gold);border-radius:999px;padding:3px 10px;font-size:11px;font-weight:700;cursor:pointer}
.cd-foot{position:absolute;left:6px;bottom:22px;z-index:2;display:flex;gap:8px;flex-wrap:wrap;font-size:10.5px;color:var(--cd-neu);pointer-events:none;text-shadow:0 0 4px #0A0E16}
.cd-resize-h{height:5px;cursor:row-resize;background:var(--cd-line);flex:none;touch-action:none}
.cd-resize-v{width:5px;cursor:col-resize;background:var(--cd-line);flex:none;touch-action:none}
.cd-resize-h:hover,.cd-resize-v:hover{background:var(--cd-gold)}
.cd-bottom-wrap{flex:none;min-height:0;display:flex}
.cd-right-wrap{flex:none;min-width:0;display:flex}
/* ---- side panels ---- */
.cd-right,.cd-bottom{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;background:var(--cd-bg2)}
.cd-tabs{display:flex;align-items:center;gap:1px;border-bottom:1px solid var(--cd-line);padding:0 4px;overflow-x:auto;flex:none;scrollbar-width:thin}
.cd-tabs button[role="tab"]{background:none;border:0;border-bottom:2px solid transparent;padding:8px 9px;cursor:pointer;color:var(--cd-text2);font-size:12px;font-weight:600;white-space:nowrap}
.cd-tabs button[role="tab"].on{color:var(--cd-text);border-bottom-color:var(--cd-gold)}
.cd-tabs .cd-x{margin-left:auto}
.cd-right-body{flex:1;overflow:auto;padding:8px 10px}
.cd-bottom-body{flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column}
.cd-sec{display:flex;flex-direction:column;gap:4px}
.cd-kv{display:flex;justify-content:space-between;gap:10px;padding:4px 0;border-bottom:1px dashed var(--cd-line);font-size:12px}
.cd-kv span{color:var(--cd-text2)}
.cd-kv b{text-align:right;font-weight:600;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.cd-item{border:1px solid var(--cd-line);border-left:3px solid var(--cd-neu);border-radius:8px;padding:6px 8px;background:var(--cd-bg3);display:flex;flex-direction:column;gap:3px;color:var(--cd-text)!important}
.cd-item[data-tone="bull"]{border-left-color:var(--cd-bull)}
.cd-item[data-tone="bear"]{border-left-color:var(--cd-bear)}
.cd-item[data-tone="warn"]{border-left-color:var(--cd-warn)}
.cd-item-h{display:flex;justify-content:space-between;gap:8px;align-items:center;font-size:12px}
.cd-item-m{font-size:11px;color:var(--cd-text2)}
.cd-item-e{font-size:11.5px;color:var(--cd-text2);line-height:1.4}
.cd-line{font-size:11.5px;padding:2px 0}
.cd-rules{margin-top:8px;font-size:11.5px;color:var(--cd-text2)}
.cd-rules summary{cursor:pointer;color:var(--cd-gold)}
.cd-rules p{margin:5px 0;line-height:1.45}
.cd-table{width:100%;border-collapse:collapse;font-size:11.5px}
.cd-table th{position:sticky;top:0;background:var(--cd-bg2);text-align:left;font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:var(--cd-text2);padding:5px 6px;border-bottom:1px solid var(--cd-line2)}
.cd-table td{padding:4px 6px;border-bottom:1px solid var(--cd-line);vertical-align:top}
.cd-table.mono td{font-variant-numeric:tabular-nums}
.cd-table tr.past td{opacity:.55}
.cd-ev{color:var(--cd-text2);min-width:240px}
.cd-scroll{flex:1;overflow:auto;padding:6px 10px}
.cd-osc{flex:1;min-height:0;position:relative}
.cd-osc canvas{position:absolute;inset:0;width:100%;height:100%}
.cd-info{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;align-content:start}
/* ---- watchlist ---- */
.cd-watch{position:absolute;top:0;right:0;bottom:0;width:280px;z-index:8;background:var(--cd-bg2);border-left:1px solid var(--cd-line2);padding:8px;display:flex;flex-direction:column;gap:3px;overflow:auto;box-shadow:-12px 0 30px rgba(0,0,0,.4)}
.cd-watch-row{display:grid;grid-template-columns:1fr auto auto;grid-template-rows:auto auto;column-gap:8px;text-align:left;background:none;border:0;border-radius:6px;padding:6px;cursor:pointer;font-size:12px;font-variant-numeric:tabular-nums}
.cd-watch-row em{grid-column:1/-1;font-style:normal;font-size:10px;color:var(--cd-neu)}
.cd-watch-row:hover,.cd-watch-row.on{background:var(--cd-bg3)}
.cd-watch-row:disabled{opacity:.5;cursor:default}
/* ---- footer, modal, flash ---- */
.cd-foot-bar{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:5px 10px;border-top:1px solid var(--cd-line);background:var(--cd-bg2);font-size:10.5px;color:var(--cd-neu)}
.cd-modal-bg{position:fixed;inset:0;z-index:1000;background:rgba(4,6,10,.66);display:grid;place-items:center;padding:16px}
.cd-modal{width:min(520px,100%);max-height:calc(100vh - 32px);display:flex;flex-direction:column;background:var(--cd-bg2);border:1px solid var(--cd-line2);border-radius:12px;box-shadow:0 30px 60px rgba(0,0,0,.6);color:var(--cd-text)}
.cd-modal.wide{width:min(940px,100%)}
.cd-modal-h{display:flex;justify-content:space-between;align-items:center;padding:10px 14px;border-bottom:1px solid var(--cd-line)}
.cd-modal-b{padding:12px 14px;overflow:auto;display:flex;flex-direction:column;gap:8px}
.cd-ind-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);gap:14px}
.cd-ind-list{display:flex;flex-direction:column;max-height:300px;overflow:auto}
.cd-ind-add{display:flex;justify-content:space-between;gap:8px;text-align:left;background:none;border:0;border-radius:6px;padding:5px 6px;cursor:pointer;font-size:12px}
.cd-ind-add:hover{background:var(--cd-bg3)}
.cd-ind-row{border:1px solid var(--cd-line);border-radius:8px;padding:6px 8px;background:var(--cd-bg3);display:flex;flex-direction:column;gap:5px}
.cd-params{display:flex;flex-wrap:wrap;gap:8px}
.cd-params label{display:flex;flex-direction:column;gap:2px;font-size:10.5px;color:var(--cd-text2)}
.cd-params input[type="color"]{width:32px;height:24px;padding:0;border:0;background:none}
.cd-tpl{padding:4px 0;border-bottom:1px dashed var(--cd-line)}
.cd-layouts{display:flex;flex-direction:column;gap:6px}
.cd-layout{border:1px solid var(--cd-line);border-radius:8px;padding:8px;background:var(--cd-bg3)}
.cd-layout.on{border-color:var(--cd-gold)}
.cd-detail{display:flex;flex-direction:column}
.cd-toggles{display:grid;grid-template-columns:1fr 1fr;gap:5px}
.cd-flash{position:absolute;left:50%;bottom:46px;transform:translateX(-50%);z-index:40;background:var(--cd-bg3);border:1px solid var(--cd-line2);border-left:3px solid var(--cd-bull);border-radius:8px;padding:8px 12px;font-size:12.5px;max-width:min(560px,90%);box-shadow:0 10px 30px rgba(0,0,0,.5)}
.cd-flash.warn{border-left-color:var(--cd-warn);bottom:92px}
.cd-flash.bad{border-left-color:var(--cd-bear)}
/* ---- responsive ---- */
@media (max-width:1180px){
  /* tablet: the analysis panel moves below the charts at full width */
  .cd-root{height:auto}
  .cd-body{flex-wrap:wrap}
  .cd-center{flex:1 1 calc(100% - 50px);height:max(560px,calc(100vh - 200px))}
  .cd-right-wrap{width:100%!important;flex:1 1 100%;height:440px;border-top:1px solid var(--cd-line)}
  .cd-resize-v{display:none}
  .cd-info{grid-template-columns:1fr 1fr}
}
@media (max-width:820px){
  .cd-root{height:auto;min-height:calc(100vh - 120px);border-radius:0}
  /* nowrap: in a wrapping column the row takes the widest child's full width, which pushed the drawing tools, tabs and
     Fullscreen outside the phone with no way to scroll to them. */
  .cd-body{flex-direction:column;flex-wrap:nowrap}
  .cd-body>*{min-width:0;max-width:100%}
  .cd-left>*{flex:none}
  .cd-tfs{flex-wrap:wrap}
  .cd-left{width:auto;flex-direction:row;height:auto;overflow-x:auto;border-right:0;border-bottom:1px solid var(--cd-line);padding:3px 4px}
  .cd-tool-group{flex-direction:row;border-top:0;border-left:1px solid var(--cd-line);padding:0 0 0 4px;margin:0 0 0 2px}
  .cd-center{min-height:62vh;height:auto;flex:none}
  .cd-grid.g-2h,.cd-grid.g-4,.cd-grid.g-6,.cd-grid.g-8{grid-template-columns:1fr;grid-template-rows:none;grid-auto-rows:minmax(300px,48vh);overflow:auto}
  .cd-grid.g-2v{grid-auto-rows:minmax(300px,48vh);grid-template-rows:none}
  .cd-right-wrap{width:100%!important;height:auto;min-height:360px;max-height:70vh}
  .cd-bottom-wrap{min-height:200px}
  .cd-quote{order:3;width:100%;padding:0}
  .cd-top-right{margin-left:0}
  .cd-info,.cd-ind-grid,.cd-toggles{grid-template-columns:1fr}
  .cd-watch{width:100%}
  .cd-pane-head{right:8px}
}
`;
