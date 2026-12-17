/*
 * Trading & Portfolio styles (scoped to .pf). SHELRICKTECK palette of the brief:
 * background #0A0E16, secondary #10151F, cards #141A26, borders #1A2130,
 * gold #E0B45C, positive #2ECC8F, negative #F0616D. Colour is never the only
 * signal: every state also carries text. Tables scroll horizontally on small screens.
 */
export const PORTFOLIO_CSS = String.raw`
.pf{--mcc-bg:#0A0E16;--mcc-bg2:#10151F;--mcc-card:#141A26;--mcc-line:#1A2130;--mcc-gold:#E0B45C;--mcc-bull:#2ECC8F;--mcc-bear:#F0616D;--mcc-mute:#8B95A7;--mcc-text:#FFFFFF;--mcc-amber:#F2A93B;
  color:var(--mcc-text);background:var(--mcc-bg);border:1px solid var(--mcc-line);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:12px;font-size:13px;line-height:1.45;font-variant-numeric:tabular-nums;min-width:0}
.pf *{box-sizing:border-box}
.pf h2{margin:0;font-size:12.5px;text-transform:uppercase;letter-spacing:.08em;color:var(--mcc-mute);font-weight:700}
.pf .up{color:var(--mcc-bull)} .pf .down{color:var(--mcc-bear)} .pf .warn{color:var(--mcc-amber)}
.pf .mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.pf .num{font-variant-numeric:tabular-nums}
.pf-mute{color:var(--mcc-mute)} .pf-grow{flex:1 1 220px;min-width:0}
.pf-stack{display:flex;flex-direction:column;gap:12px;min-width:0}
.pf-row{display:flex;gap:6px;flex-wrap:wrap;align-items:center} .pf-row.nowrap{flex-wrap:nowrap}
.pf-grid{display:grid;gap:10px;min-width:0} .pf-grid.k4{grid-template-columns:repeat(4,minmax(0,1fr))} .pf-grid.k3{grid-template-columns:repeat(3,minmax(0,1fr))}
.pf-context{display:flex;align-items:center;gap:10px;flex-wrap:wrap;background:var(--mcc-bg2);border:1px solid var(--mcc-line);border-radius:10px;padding:8px 12px}
.pf-acct{font-weight:600}
.pf-mode{display:inline-flex;align-items:center;font-weight:800;letter-spacing:.06em;border-radius:6px;padding:2px 9px;font-size:11.5px;border:1px solid var(--mcc-line)}
.pf-mode.demo{color:var(--mcc-amber);border-color:rgba(242,169,59,.5);background:rgba(242,169,59,.1)}
.pf-mode.real{color:#fff;border-color:var(--mcc-bear);background:rgba(240,97,109,.22)}
.pf-mode.none{color:var(--mcc-mute)}
.pf-pill{display:inline-flex;font-size:10.5px;font-weight:800;letter-spacing:.06em;border-radius:999px;padding:2px 9px;border:1px solid var(--mcc-line);color:var(--mcc-mute)}
.pf-pill.live{color:var(--mcc-bull);border-color:rgba(46,204,143,.5)} .pf-pill.stale,.pf-pill.syncing{color:var(--mcc-amber);border-color:rgba(242,169,59,.5)}
.pf-pill.failed{color:var(--mcc-bear);border-color:rgba(240,97,109,.5)} .pf-pill.readonly,.pf-pill.unavailable{color:var(--mcc-gold);border-color:rgba(224,180,92,.45)}
.pf-card{background:var(--mcc-bg2);border:1px solid var(--mcc-line);border-radius:10px;padding:12px 14px;min-width:0}
.pf-card > header{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:10px}
.pf-sub{margin:3px 0 0;color:var(--mcc-mute);font-size:12px;max-width:80ch}
.pf-actions{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.pf-kpi{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:10px;padding:11px 13px;min-width:0;text-align:left;color:inherit;font:inherit}
.pf-kpi-link{cursor:pointer} .pf-kpi-link:hover{border-color:var(--mcc-gold)}
.pf-kpi-label{font-size:10.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--mcc-mute)}
.pf-kpi-value{font-size:21px;font-weight:700;letter-spacing:-.01em;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pf-kpi-sub{font-size:11.5px;color:var(--mcc-mute);margin-top:4px}
.pf-btn{background:var(--mcc-card);color:var(--mcc-text);border:1px solid var(--mcc-line);border-radius:7px;padding:6px 12px;font:inherit;font-weight:600;cursor:pointer;white-space:nowrap}
.pf-btn:hover:not(:disabled){border-color:var(--mcc-gold)} .pf-btn:disabled{opacity:.5;cursor:default}
.pf-btn.sm{padding:3px 9px;font-size:12px} .pf-btn.primary{background:var(--mcc-gold);color:#0A0E16;border-color:var(--mcc-gold)}
.pf-btn.danger{color:#ffb3b9;border-color:rgba(240,97,109,.5)}
.pf-btn:focus-visible,.pf-chip:focus-visible,.pf-kpi-link:focus-visible,.pf-input:focus-visible{outline:2px solid var(--mcc-gold);outline-offset:1px}
.pf-chip{background:transparent;color:var(--mcc-mute);border:1px solid var(--mcc-line);border-radius:999px;padding:2px 10px;font:inherit;font-size:11.5px;cursor:pointer}
.pf-chip.on{color:#0A0E16;background:var(--mcc-gold);border-color:var(--mcc-gold);font-weight:700}
.pf-input{background:var(--mcc-bg);color:var(--mcc-text);border:1px solid var(--mcc-line);border-radius:7px;padding:5px 8px;font:inherit;min-width:0}
.pf-input.sm{width:88px;padding:2px 6px}
.pf-field{display:flex;flex-direction:column;gap:3px;font-size:11px;color:var(--mcc-mute)}
.pf-filters{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-bottom:8px}
.pf-table-wrap{overflow-x:auto;border:1px solid var(--mcc-line);border-radius:8px}
.pf-table{width:100%;border-collapse:collapse;font-size:12.5px}
.pf-table th{position:sticky;top:0;background:var(--mcc-card);color:var(--mcc-mute);font-size:10.5px;letter-spacing:.06em;text-transform:uppercase;text-align:left;padding:7px 8px;border-bottom:1px solid var(--mcc-line);white-space:nowrap}
.pf-table td{padding:6px 8px;border-bottom:1px solid var(--mcc-line);white-space:nowrap}
.pf-table tr:last-child td{border-bottom:0} .pf-table tr.sel td{background:rgba(224,180,92,.06)}
.pf-table .r{text-align:right}
.pf-side{font-weight:800;font-size:11px;letter-spacing:.05em;border-radius:4px;padding:1px 6px}
.pf-side.buy{color:var(--mcc-bull);background:rgba(46,204,143,.12)} .pf-side.sell{color:var(--mcc-bear);background:rgba(240,97,109,.12)}
.pf-status{font-size:10.5px;font-weight:800;letter-spacing:.05em;border-radius:4px;padding:1px 6px;border:1px solid var(--mcc-line);white-space:nowrap}
.pf-status.good{color:var(--mcc-bull);border-color:rgba(46,204,143,.45)} .pf-status.warn{color:var(--mcc-amber);border-color:rgba(242,169,59,.45)}
.pf-status.bad{color:var(--mcc-bear);border-color:rgba(240,97,109,.45)} .pf-status.info{color:var(--mcc-gold);border-color:rgba(224,180,92,.45)} .pf-status.mute{color:var(--mcc-mute)}
.pf-empty{color:var(--mcc-mute);background:var(--mcc-bg);border:1px dashed var(--mcc-line);border-radius:8px;padding:16px;text-align:center}
.pf-note{color:var(--mcc-mute);font-size:11.5px;margin:8px 0 0} .pf-note.bad{color:#ffb3b9} .pf-note.warn{color:#ffd59a}
.pf-inline{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;padding:6px 0}
.pf-errs{flex-basis:100%;margin:0;padding-left:18px;color:#ffb3b9;font-size:11.5px}
.pf-facts{display:grid;grid-template-columns:minmax(140px,auto) 1fr;gap:5px 16px;margin:0 0 10px}
.pf-facts dt{color:var(--mcc-mute)} .pf-facts dd{margin:0;min-width:0;overflow-wrap:anywhere}
.pf-alerts{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.pf-alerts li{border:1px solid var(--mcc-line);border-left-width:3px;border-radius:6px;padding:6px 10px;background:var(--mcc-bg)}
.pf-alerts li.critical{border-left-color:var(--mcc-bear)} .pf-alerts li.warn{border-left-color:var(--mcc-amber)} .pf-alerts li.info{border-left-color:var(--mcc-mute)}
.pf-alerts li.critical b{color:var(--mcc-bear)} .pf-alerts li.warn b{color:var(--mcc-amber)} .pf-alerts li.info b{color:var(--mcc-mute)}
.pf-bar{position:relative;display:inline-block;width:120px;height:14px;background:var(--mcc-bg);border:1px solid var(--mcc-line);border-radius:4px;overflow:hidden;vertical-align:middle}
.pf-bar i{position:absolute;left:0;top:0;bottom:0;background:rgba(224,180,92,.55)} .pf-bar em{position:relative;display:block;font-style:normal;font-size:10px;line-height:12px;padding-left:4px;color:var(--mcc-text,#fff)}
.pf-list{margin:0;padding-left:18px;color:var(--mcc-mute);display:flex;flex-direction:column;gap:4px}
.pf-curve{margin:0} .pf-curve svg{width:100%;height:180px;display:block;background:var(--mcc-bg);border:1px solid var(--mcc-line);border-radius:8px}
.pf-curve path{fill:none;stroke-width:2;vector-effect:non-scaling-stroke} .pf-curve path.up{stroke:var(--mcc-bull)} .pf-curve path.down{stroke:var(--mcc-bear)}
.pf-curve line.zero{stroke:var(--mcc-line);stroke-dasharray:4 4;vector-effect:non-scaling-stroke}
.pf-curve figcaption{margin-top:6px;font-size:11.5px}
.pf-legacy{margin-top:12px}
.pf-legacy > summary{cursor:pointer;color:var(--text-2,#9eabbe);font-weight:600;padding:6px 0}
@media (max-width:1100px){.pf-grid.k4{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:640px){.pf{padding:8px}.pf-grid.k4,.pf-grid.k3{grid-template-columns:1fr}.pf-kpi-value{font-size:18px}.pf-facts{grid-template-columns:1fr}.pf-facts dt{margin-top:4px}}
@media (prefers-reduced-motion:reduce){.pf *{transition:none!important;animation:none!important}}
`;
