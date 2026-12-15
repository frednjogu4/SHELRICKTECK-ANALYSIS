/*
 * Manual Trading Centre styles (scoped to .mtc inside #view-trade.mtc-host).
 * Same palette as the Command Centre: #0A0E16 / #10151F / #141A26, borders
 * #1A2130, gold #E0B45C, bull #2ECC8F, bear #F0616D, muted #8B95A7.
 * Flat surfaces, no gradients; colour is never the only signal (every state
 * also has text). Motion respects prefers-reduced-motion.
 */
export const MANUAL_CSS = String.raw`
#view-trade.mtc-host{--mcc-bg:#0A0E16;--mcc-bg2:#10151F;--mcc-card:#141A26;--mcc-line:#1A2130;--mcc-gold:#E0B45C;--mcc-bull:#2ECC8F;--mcc-bear:#F0616D;--mcc-mute:#8B95A7;--mcc-text:#FFFFFF;--mcc-amber:#F2A93B;--mcc-info:#5BA8F5}
#view-trade.mtc-host > .view-head{display:none}
.mtc{color:var(--mcc-text);background:var(--mcc-bg);font-size:13px;line-height:1.4;display:flex;flex-direction:column;gap:10px;padding:10px;border-radius:10px;font-variant-numeric:tabular-nums}
.mtc *{box-sizing:border-box}
.mtc h1,.mtc h2,.mtc h3{margin:0;color:var(--mcc-text);font-weight:600}
.mtc button{font:inherit;color:inherit}
.mtc .sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.mtc .up{color:var(--mcc-bull)} .mtc .down{color:var(--mcc-bear)} .mtc .warn{color:var(--mcc-amber)} .mtc .gold{color:var(--mcc-gold)}
.mtc .mute{color:var(--mcc-mute)}
.mtc .num{font-variant-numeric:tabular-nums;font-feature-settings:"tnum"}
.mtc-card{background:var(--mcc-bg2);border:1px solid var(--mcc-line);border-radius:10px;padding:10px 12px;min-width:0}
.mtc-card > header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}
.mtc-card > header h2{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:var(--mcc-mute)}
.mtc-note{color:var(--mcc-mute);font-size:11.5px;margin:6px 0 0}
.mtc-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}

/* account bar */
.mtc-bar{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px 16px;align-items:center;background:var(--mcc-bg2);border:1px solid var(--mcc-line);border-radius:10px;padding:10px 14px}
.mtc-brand .eyebrow{font-size:10px;letter-spacing:.14em;color:var(--mcc-gold);font-weight:600}
.mtc-brand h1{font-size:17px;letter-spacing:.04em}
.mtc-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));gap:6px}
.mtc-metric{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:7px;padding:4px 8px;min-width:0}
.mtc-metric span{display:block;font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--mcc-mute)}
.mtc-metric b{display:block;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mtc-status{display:flex;flex-direction:column;gap:4px;align-items:flex-end}
.mtc-mode{display:inline-flex;align-items:center;gap:6px;font-weight:700;letter-spacing:.06em;border-radius:6px;padding:3px 10px;font-size:12px;border:1px solid var(--mcc-line)}
.mtc-mode.demo{color:var(--mcc-amber);border-color:rgba(242,169,59,.5);background:rgba(242,169,59,.1)}
.mtc-mode.real{color:#fff;border-color:var(--mcc-bear);background:rgba(240,97,109,.22)}
.mtc-mode.none{color:var(--mcc-mute)}
.mtc-realband{background:rgba(240,97,109,.14);border:1px solid rgba(240,97,109,.5);color:#fff;border-radius:8px;padding:6px 12px;font-weight:600;font-size:12.5px;display:flex;gap:8px;align-items:center}
.mtc-blockband{background:var(--mcc-bg2);border:1px solid rgba(242,169,59,.4);color:var(--mcc-text);border-radius:8px;padding:8px 12px;font-size:12.5px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}

/* workstation grid */
.mtc-grid{display:grid;grid-template-columns:minmax(220px,250px) minmax(0,1fr) minmax(300px,340px);gap:10px;align-items:start}
.mtc-col{display:flex;flex-direction:column;gap:10px;min-width:0}

/* watchlist */
.mtc-watch .mcc-input{width:100%;margin-bottom:6px}
.mtc-cats{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px}
.mtc-cats button{background:var(--mcc-bg);border:1px solid var(--mcc-line);border-radius:5px;padding:2px 7px;font-size:11px;color:var(--mcc-mute);cursor:pointer}
.mtc-cats button.on{color:var(--mcc-gold);border-color:rgba(224,180,92,.5)}
.mtc-wl{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px;max-height:620px;overflow:auto}
.mtc-wl li{display:grid;grid-template-columns:18px minmax(0,1fr) auto;gap:6px;align-items:center;border-radius:6px;padding:5px 6px;cursor:pointer;border:1px solid transparent}
.mtc-wl li:hover{background:var(--mcc-card)}
.mtc-wl li.sel{background:var(--mcc-card);border-color:rgba(224,180,92,.45)}
.mtc-wl .sym{font-weight:600;display:flex;gap:6px;align-items:center}
.mtc-wl .sub{font-size:10.5px;color:var(--mcc-mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mtc-wl .px{text-align:right;font-size:12px}
.mtc-wl .px small{display:block;color:var(--mcc-mute);font-size:10.5px}
.mtc-star{background:none;border:0;padding:0;cursor:pointer;color:var(--mcc-mute);font-size:14px;line-height:1}
.mtc-star.on{color:var(--mcc-gold)}
.mtc-tag{font-size:9.5px;font-weight:700;letter-spacing:.04em;border-radius:4px;padding:0 4px;border:1px solid var(--mcc-line);color:var(--mcc-mute)}
.mtc-tag.live{color:var(--mcc-bull);border-color:rgba(46,204,143,.4)}
.mtc-tag.stale,.mtc-tag.closed{color:var(--mcc-amber);border-color:rgba(242,169,59,.4)}
.mtc-tag.bad{color:var(--mcc-bear);border-color:rgba(240,97,109,.4)}

/* quote strip */
.mtc-quote{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:10px;align-items:center}
.mtc-quote h2{font-size:18px;text-transform:none;letter-spacing:.02em;color:var(--mcc-text)}
.mtc-quote .facts{display:flex;flex-wrap:wrap;gap:4px 14px;color:var(--mcc-mute);font-size:11.5px}
.mtc-quote .facts b{color:var(--mcc-text);font-weight:600}
.mtc-ba{display:flex;gap:6px}
.mtc-ba > div{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:7px;padding:4px 10px;text-align:center;min-width:96px}
.mtc-ba span{display:block;font-size:10px;color:var(--mcc-mute);text-transform:uppercase;letter-spacing:.06em}
.mtc-ba b{font-size:16px}

/* ticket */
.mtc-ticket{display:flex;flex-direction:column;gap:8px}
.mtc-side{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.mtc-side button{border:1px solid var(--mcc-line);border-radius:8px;padding:8px 6px;cursor:pointer;background:var(--mcc-bg);text-align:center;font-weight:700;letter-spacing:.04em}
.mtc-side button small{display:block;font-weight:500;font-size:11px;color:var(--mcc-mute)}
.mtc-side button.buy.on{background:rgba(46,204,143,.16);border-color:var(--mcc-bull);color:var(--mcc-bull)}
.mtc-side button.sell.on{background:rgba(240,97,109,.16);border-color:var(--mcc-bear);color:var(--mcc-bear)}
.mtc-fields{display:grid;grid-template-columns:1fr 1fr;gap:6px 8px}
.mtc-field{display:flex;flex-direction:column;gap:2px;min-width:0}
.mtc-field.wide{grid-column:1/-1}
.mtc-field > span{font-size:10.5px;text-transform:uppercase;letter-spacing:.06em;color:var(--mcc-mute);display:flex;justify-content:space-between;gap:6px}
.mtc-field > span em{font-style:normal;text-transform:none;letter-spacing:0;color:var(--mcc-mute)}
.mtc-field .mcc-input{width:100%}
.mtc-field .mcc-input[aria-invalid="true"]{border-color:var(--mcc-bear)}
.mtc-chiprow{display:flex;flex-wrap:wrap;gap:4px}
.mtc-chiprow button{background:var(--mcc-bg);border:1px solid var(--mcc-line);border-radius:5px;padding:2px 8px;font-size:11.5px;cursor:pointer;color:var(--mcc-mute)}
.mtc-chiprow button.on{color:var(--mcc-gold);border-color:rgba(224,180,92,.55)}
.mtc-calc{background:var(--mcc-bg);border:1px solid var(--mcc-line);border-radius:8px;padding:8px 10px;display:grid;grid-template-columns:1fr auto;gap:3px 10px;font-size:12px}
.mtc-calc dt{color:var(--mcc-mute)} .mtc-calc dd{margin:0;text-align:right;font-weight:600}
.mtc-msgs{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:3px;font-size:11.5px}
.mtc-msgs li{display:flex;gap:6px;align-items:flex-start}
.mtc-msgs li.err{color:#ffb3b9} .mtc-msgs li.warn{color:#ffd59a}
.mtc-msgs li::before{content:"•";flex:none}
.mtc-place{border:0;border-radius:9px;padding:11px 10px;font-weight:700;font-size:14px;cursor:pointer;letter-spacing:.03em}
.mtc-place.buy{background:var(--mcc-bull);color:#0A0E16}
.mtc-place.sell{background:var(--mcc-bear);color:#0A0E16}
.mtc-place.blocked{background:var(--mcc-card);color:var(--mcc-mute);border:1px solid var(--mcc-line);cursor:not-allowed}
.mtc-place[disabled]{background:var(--mcc-card);color:var(--mcc-mute);border:1px solid var(--mcc-line);cursor:not-allowed}
.mtc-place:focus-visible,.mtc-side button:focus-visible,.mtc-tabs button:focus-visible,.mtc-act:focus-visible{outline:2px solid var(--mcc-gold);outline-offset:2px}

/* bottom tabs */
.mtc-tabs{display:flex;gap:2px;border-bottom:1px solid var(--mcc-line);margin:-2px -2px 8px;overflow-x:auto}
.mtc-tabs button{background:none;border:0;border-bottom:2px solid transparent;padding:7px 12px;cursor:pointer;color:var(--mcc-mute);font-weight:600;white-space:nowrap}
.mtc-tabs button.on{color:var(--mcc-text);border-bottom-color:var(--mcc-gold)}
.mtc-tabs button .n{background:var(--mcc-card);border-radius:8px;padding:0 6px;margin-left:5px;font-size:11px}
.mtc-table-wrap{overflow:auto;max-height:340px}
.mtc-table{width:100%;border-collapse:collapse;font-size:12px}
.mtc-table th{position:sticky;top:0;background:var(--mcc-bg2);text-align:left;color:var(--mcc-mute);font-weight:600;font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;padding:5px 8px;border-bottom:1px solid var(--mcc-line);white-space:nowrap}
.mtc-table td{padding:6px 8px;border-bottom:1px solid var(--mcc-line);white-space:nowrap}
.mtc-table td.r,.mtc-table th.r{text-align:right}
.mtc-table tr.sel td{background:rgba(224,180,92,.06)}
.mtc-act{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:6px;padding:3px 8px;font-size:11.5px;cursor:pointer;font-weight:600}
.mtc-act:hover{border-color:var(--mcc-gold)}
.mtc-act.danger{color:var(--mcc-bear);border-color:rgba(240,97,109,.4)}
.mtc-inline{display:flex;gap:6px;align-items:end;flex-wrap:wrap;background:var(--mcc-bg);border:1px solid var(--mcc-line);border-radius:8px;padding:8px;margin:4px 0}
.mtc-inline .mcc-input{width:110px}
.mtc-empty{color:var(--mcc-mute);padding:16px 8px;text-align:center;font-size:12.5px}
.mtc-kv{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:6px}
.mtc-kv > div{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:7px;padding:6px 9px}
.mtc-kv span{display:block;font-size:10px;color:var(--mcc-mute);text-transform:uppercase;letter-spacing:.06em}
.mtc-kv b{font-size:14px}
.mtc-meter{height:6px;background:var(--mcc-bg);border:1px solid var(--mcc-line);border-radius:4px;overflow:hidden;margin-top:4px}
.mtc-meter i{display:block;height:100%;background:var(--mcc-bull)}
.mtc-meter i.warn{background:var(--mcc-amber)} .mtc-meter i.bad{background:var(--mcc-bear)}

/* review dialog */
.mtc-modal{position:fixed;inset:0;background:rgba(5,8,13,.72);display:flex;align-items:center;justify-content:center;z-index:1000;padding:16px}
.mtc-dialog{background:var(--mcc-bg2);border:1px solid var(--mcc-line);border-radius:12px;width:min(520px,100%);max-height:92vh;overflow:auto;padding:16px;color:var(--mcc-text);font-size:13px}
.mtc-dialog.real{border-color:var(--mcc-bear);box-shadow:0 0 0 1px rgba(240,97,109,.35)}
.mtc-dialog header{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px}
.mtc-dialog h2{font-size:16px}
.mtc-dialog dl{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;margin:8px 0}
.mtc-dialog dt{color:var(--mcc-mute)} .mtc-dialog dd{margin:0;font-weight:600;text-align:right}
.mtc-dialog dd.t-bad{color:var(--mcc-bear)} .mtc-dialog dd.t-warn{color:var(--mcc-amber)} .mtc-dialog dd.t-good{color:var(--mcc-bull)}
.mtc-dialog .ack{display:flex;gap:8px;align-items:flex-start;background:var(--mcc-bg);border:1px solid var(--mcc-line);border-radius:8px;padding:8px;margin:8px 0}
.mtc-dialog .ack input{accent-color:#E0B45C;margin-top:2px}
.mtc-dialog footer{display:flex;gap:8px;justify-content:flex-end;margin-top:12px;flex-wrap:wrap}
.mtc-stage{display:flex;gap:4px;margin:6px 0 10px;flex-wrap:wrap}
.mtc-stage span{font-size:10.5px;border:1px solid var(--mcc-line);border-radius:4px;padding:1px 6px;color:var(--mcc-mute)}
.mtc-stage span.on{color:var(--mcc-gold);border-color:rgba(224,180,92,.55)}
.mtc-stage span.done{color:var(--mcc-bull);border-color:rgba(46,204,143,.4)}
.mtc-stage span.fail{color:var(--mcc-bear);border-color:rgba(240,97,109,.4)}
.mtc-msg{border-radius:8px;padding:8px 10px;font-size:12.5px;background:var(--mcc-bg);border:1px solid var(--mcc-line)}
.mtc-msg.bad{border-color:rgba(240,97,109,.5)} .mtc-msg.good{border-color:rgba(46,204,143,.5)} .mtc-msg.warn{border-color:rgba(242,169,59,.5)}

/* mobile */
.mtc-mtabs{display:none}
@media (max-width:1180px){
  .mtc-grid{grid-template-columns:minmax(200px,230px) minmax(0,1fr)}
  .mtc-col.right{grid-column:1/-1;display:grid;grid-template-columns:1fr 1fr;align-items:start}
}
@media (max-width:760px){
  .mtc{padding:6px;gap:8px;padding-bottom:64px}
  .mtc-bar{grid-template-columns:1fr auto;padding:8px 10px}
  .mtc-metrics{grid-column:1/-1;grid-template-columns:repeat(3,minmax(0,1fr))}
  .mtc-grid{grid-template-columns:1fr}
  .mtc-col.right{display:flex}
  .mtc[data-mtab="markets"] .mtc-pane:not([data-pane~="markets"]),
  .mtc[data-mtab="chart"] .mtc-pane:not([data-pane~="chart"]),
  .mtc[data-mtab="order"] .mtc-pane:not([data-pane~="order"]),
  .mtc[data-mtab="book"] .mtc-pane:not([data-pane~="book"]){display:none}
  .mtc-mtabs{display:grid;grid-template-columns:repeat(4,1fr);position:fixed;left:0;right:0;bottom:0;z-index:50;background:var(--mcc-bg2);border-top:1px solid var(--mcc-line);padding:4px 4px calc(4px + env(safe-area-inset-bottom))}
  .mtc-mtabs button{background:none;border:0;padding:8px 2px;color:var(--mcc-mute);font-weight:600;font-size:12px;cursor:pointer}
  .mtc-mtabs button.on{color:var(--mcc-gold)}
  body.mtc-mounted[data-view="trade"] .mob-order-bar{display:none!important}
  .mtc-wl{max-height:none}
  .mtc-quote{grid-template-columns:1fr}
  .mtc-ba > div{flex:1}
  .mtc-dialog{padding:12px}
}
@media (prefers-reduced-motion:reduce){.mtc *{transition:none!important;animation:none!important}}
`;
