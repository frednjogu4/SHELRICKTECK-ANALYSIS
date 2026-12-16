/* Market State Intelligence Centre styles (SHELRICKTECK institutional palette). Scoped under .ms2. */
export const MARKET_STATE_CSS = `
.ms-mode{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:0 0 12px}
.ms-mode .ms-mode-label{color:#9aa4b5;font-size:12px;margin-right:4px}
.ms-mode button{appearance:none;border:1px solid rgba(255,255,255,.12);background:#141a26;color:#f4f6fa;border-radius:8px;padding:6px 12px;font:inherit;font-size:12.5px;cursor:pointer}
.ms-mode button[aria-pressed="true"]{border-color:#e0b45c;color:#e0b45c;background:rgba(224,180,92,.08)}
.ms-mode button:focus-visible{outline:2px solid #e0b45c;outline-offset:2px}
.ms2{--bg:#0a0e16;--bg2:#10151f;--card:#141a26;--raised:#1a2130;--line:rgba(255,255,255,.07);--line2:rgba(255,255,255,.12);--gold:#e0b45c;--bull:#2ecc8f;--bear:#f0616d;--neutral:#a0a8b7;--warn:#f0b84a;--text:#f4f6fa;--dim:#9aa4b5;--faint:#6b7587;
  color:var(--text);background:var(--bg);border:1px solid var(--line);border-radius:16px;padding:0 0 14px;font-size:13.5px;line-height:1.45;min-width:0}
.ms2 *{box-sizing:border-box}
.ms2 .mono{font-family:var(--mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-variant-numeric:tabular-nums}
.ms2 .t-bull{color:var(--bull)}.ms2 .t-bear{color:var(--bear)}.ms2 .t-neutral{color:var(--neutral)}.ms2 .t-gold{color:var(--gold)}.ms2 .t-warn{color:var(--warn)}.ms2 .t-muted{color:var(--faint)}
.ms2-top{background:var(--bg2);border-bottom:1px solid var(--line);padding:16px 18px 12px;border-radius:16px 16px 0 0}
.ms2-titlebar{display:flex;gap:14px;justify-content:space-between;align-items:flex-start;flex-wrap:wrap}
.ms2-titlebar h2{margin:0;font-size:19px;font-weight:650;letter-spacing:.01em}
.ms2-sub{margin:4px 0 0;color:var(--dim);font-size:12.5px;max-width:760px}
.ms2-controls{display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap}
.ms2-field{display:flex;flex-direction:column;gap:4px;font-size:11.5px;color:var(--dim)}
.ms2-field select{background:var(--card);color:var(--text);border:1px solid var(--line2);border-radius:9px;padding:8px 10px;font-size:13px;min-width:220px}
.ms2-btn{appearance:none;border:1px solid var(--line2);background:var(--raised);color:var(--text);border-radius:9px;padding:7px 13px;font:inherit;font-size:12.5px;font-weight:550;cursor:pointer;min-height:34px}
.ms2-btn:hover:not(:disabled){border-color:var(--gold)}
.ms2-btn:disabled{opacity:.5;cursor:not-allowed}
.ms2-btn.primary{background:var(--gold);border-color:var(--gold);color:#151006}
.ms2-btn.ghost{background:transparent}
.ms2-btn.danger{background:rgba(240,97,109,.14);border-color:rgba(240,97,109,.55);color:#ffb3ba}
.ms2 button:focus-visible,.ms2 select:focus-visible,.ms2 input:focus-visible,.ms2 summary:focus-visible{outline:2px solid var(--gold);outline-offset:2px}
.ms2-feedline{display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:10px;color:var(--dim);font-size:12px;align-items:center}
.ms2-status{display:inline-flex;align-items:center;gap:6px;font-weight:650;font-size:11px;letter-spacing:.04em;border:1px solid currentColor;border-radius:999px;padding:2px 8px;white-space:nowrap}
.ms2-status i{width:7px;height:7px;border-radius:50%;background:currentColor;display:inline-block}
.ms2-status.t-bull i{box-shadow:0 0 0 3px rgba(46,204,143,.18)}
.ms2-overview{display:grid;grid-template-columns:minmax(220px,300px) 1fr;gap:12px;margin:14px 14px 0}
.ms2-state{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px}
.ms2-state-label{color:var(--dim);font-size:11px;text-transform:uppercase;letter-spacing:.08em}
.ms2-state-badge{font-size:28px;font-weight:750;letter-spacing:.06em;margin:6px 0 8px;padding:8px 12px;border-radius:12px;border:1px solid currentColor;text-align:center;background:rgba(255,255,255,.02)}
.ms2-reasons{margin:0;padding-left:18px;color:var(--dim);font-size:12.5px}
.ms2-conf{margin-top:8px;color:var(--dim);font-size:12px}
.ms2-ov-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px;margin:0}
.ms2-kv{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 10px;min-width:0}
.ms2-kv dt{color:var(--dim);font-size:11px;text-transform:uppercase;letter-spacing:.05em;margin-bottom:3px}
.ms2-kv dd{margin:0;font-weight:600;overflow-wrap:anywhere}
.ms2-kvs{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:6px;margin:0 0 10px}
.ms2-kvs .ms2-kv{background:var(--raised)}
.ms2-summary{grid-template-columns:1fr}
.ms2-summary .ms2-kv{display:flex;gap:12px;align-items:baseline;justify-content:space-between}
.ms2-summary .ms2-kv dt{margin:0}
.ms2-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(440px,100%),1fr));gap:12px;margin:12px 14px 0}
.ms2-card{background:var(--card);border:1px solid var(--line);border-radius:14px;min-width:0;margin:12px 14px 0}
.ms2-grid .ms2-card{margin:0}
.ms2-grid .ms2-card.wide{grid-column:1/-1}
.ms2-card-head{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.ms2-card-head h3{margin:0;font-size:13.5px;font-weight:650;letter-spacing:.02em}
.ms2-icon{width:16px;height:16px;color:var(--gold);flex:0 0 auto}
.ms2-grow{flex:1 1 auto}
.ms2-card-body{padding:10px 12px 12px;min-width:0}
.ms2-muted{color:var(--dim);font-size:12px}
.ms2-subhead{color:var(--dim);font-size:11px;text-transform:uppercase;letter-spacing:.07em;margin:10px 0 6px;display:flex;gap:10px;align-items:center}
.ms2-badge{display:inline-block;padding:2px 8px;border-radius:999px;border:1px solid currentColor;font-size:11px;font-weight:700;letter-spacing:.04em;white-space:nowrap;background:rgba(255,255,255,.02)}
.ms2-tablewrap{overflow-x:auto;-webkit-overflow-scrolling:touch;max-width:100%}
.ms2-table{width:100%;border-collapse:collapse;font-size:12.5px}
.ms2-table th,.ms2-table td{padding:6px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:middle;white-space:nowrap}
.ms2-table thead th{color:var(--dim);font-size:10.5px;text-transform:uppercase;letter-spacing:.06em;font-weight:600;background:var(--bg2);position:sticky;top:0}
.ms2-table.compact td,.ms2-table.compact th{padding:5px 7px}
.ms2-matrix tbody tr{cursor:pointer}
.ms2-matrix tbody tr:hover{background:rgba(255,255,255,.025)}
.ms2-matrix tbody tr.sel{background:rgba(224,180,92,.08);box-shadow:inset 3px 0 0 var(--gold)}
.ms2-tfbtn{appearance:none;background:transparent;border:1px solid var(--line2);color:var(--text);border-radius:7px;padding:3px 9px;font:inherit;font-weight:700;cursor:pointer}
.ms2-tfbtn[aria-pressed="true"]{border-color:var(--gold);color:var(--gold)}
.ms2-derived{display:block;color:var(--faint);font-size:10px;font-weight:500}
.ms2-meter{position:relative;height:16px;min-width:90px;background:var(--bg2);border:1px solid var(--line);border-radius:6px;overflow:hidden}
.ms2-meter-fill{height:100%;background:currentColor;opacity:.55}
.ms2-meter span{position:absolute;right:6px;top:0;font-size:10.5px;line-height:14px;color:var(--text)}
.ms2-meters{display:grid;gap:5px}
.ms2-meterrow{display:grid;grid-template-columns:38px 1fr 90px;gap:8px;align-items:center;font-size:12px}
.ms2-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}
.ms2-chip{appearance:none;border:1px solid var(--line2);background:var(--raised);color:var(--text);border-radius:8px;padding:5px 11px;font:inherit;font-size:12px;font-weight:650;cursor:pointer}
.ms2-chip.on{border-color:var(--gold);color:var(--gold);background:rgba(224,180,92,.08)}
.ms2-toggle{display:inline-flex;gap:6px;align-items:center;border:1px solid var(--line2);border-radius:8px;padding:4px 9px;font-size:11.5px;color:var(--dim);cursor:pointer;background:var(--bg2)}
.ms2-toggle.on{color:var(--text);border-color:rgba(224,180,92,.5)}
.ms2-toggle input{accent-color:#e0b45c;margin:0}
.ms2-inline{display:inline-flex;gap:6px;align-items:center;font-size:12px;color:var(--dim);margin:4px 0}
.ms2-inline.small{font-size:11px;text-transform:none;letter-spacing:0}
.ms2-chart{display:flex;flex-direction:column;gap:6px}
.ms2-chart-legend{font-size:11.5px;color:var(--dim);min-height:16px;overflow-wrap:anywhere}
.ms2-chart-wrap{position:relative;height:min(560px,62vh);min-height:320px;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--bg)}
.ms2-canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.ms2-over{cursor:crosshair;touch-action:none}
.ms2-nocanvas{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:20px}
.ms2-hint{font-size:11px;color:var(--faint)}
.ms2-empty{color:var(--dim);padding:18px;text-align:center;border:1px dashed var(--line2);border-radius:10px;margin:14px}
.ms2-card .ms2-empty{margin:6px 0}
.ms2-list{margin:0;padding-left:18px;display:grid;gap:4px;font-size:12.5px}
.ms2-list.cols{grid-template-columns:repeat(auto-fill,minmax(170px,1fr));padding-left:0;list-style:none}
.ms2-scroll{max-height:220px;overflow:auto}
.ms2-votes{list-style:none;padding:0;margin:8px 0 0;display:grid;gap:3px;font-size:12px}
.ms2-votes b{display:inline-block;width:26px}
.ms2-event{border:1px solid currentColor;border-radius:10px;padding:8px 10px;background:rgba(255,255,255,.02)}
.ms2-event .ms2-muted{color:var(--dim)}
.ms2-pair{display:flex;gap:8px;margin-bottom:8px}
.ms2-pressure{display:flex;height:24px;border-radius:8px;overflow:hidden;font-size:11.5px;font-weight:700;margin-bottom:8px}
.ms2-pressure .b{background:rgba(46,204,143,.28);color:var(--bull);padding:3px 8px;white-space:nowrap;overflow:hidden}
.ms2-pressure .s{background:rgba(240,97,109,.28);color:var(--bear);padding:3px 8px;text-align:right;white-space:nowrap;overflow:hidden}
.ms2-regime{font-size:20px;font-weight:700;color:var(--gold);margin-bottom:4px}
.ms2-two{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.ms2-dirrow{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}
.ms2-dir{display:inline-flex;flex-direction:column;align-items:center;border:1px solid currentColor;border-radius:9px;padding:4px 9px;font-size:10.5px;font-weight:650;min-width:64px}
.ms2-dir b{font-size:13px;color:var(--text)}
.ms2-qa{margin:0;padding-left:20px;display:grid;gap:10px}
.ms2-qa p{margin:3px 0}
.ms2-refs{font-size:11px;color:var(--faint);display:inline-flex;gap:6px;flex-wrap:wrap;align-items:center}
.ms2-link{appearance:none;border:0;background:none;color:var(--gold);cursor:pointer;font:inherit;font-size:11px;padding:0;text-decoration:underline}
.ms2-alerts li{list-style:none}
.ms2-alerts{padding-left:0}
.ms2-confirm{display:inline-flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12px;margin-top:8px}
.ms2-card-body>.ms2-btn{margin-top:8px}
.ms2-details{margin-top:10px;border:1px solid var(--line);border-radius:10px;padding:8px 10px;background:var(--bg2)}
.ms2-details summary{cursor:pointer;display:flex;gap:8px;align-items:center;font-weight:600}
.ms2-details[open] summary{margin-bottom:8px}
.ms2-formgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px}
.ms2-formgrid label{display:flex;flex-direction:column;gap:4px;font-size:11.5px;color:var(--dim)}
.ms2-formgrid input{background:var(--card);color:var(--text);border:1px solid var(--line2);border-radius:8px;padding:6px 8px}
.ms2-errs{color:var(--bear);font-size:12px;margin:8px 0}
.ms2-actions{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}
.ms2-foot{color:var(--faint);font-size:11.5px;margin:14px 16px 0}
@media (max-width:860px){.ms2-overview{grid-template-columns:1fr}.ms2-two{grid-template-columns:1fr}.ms2-field select{min-width:0;width:100%}.ms2-controls{width:100%}.ms2-controls .ms2-field{flex:1 1 auto}}
@media (max-width:520px){.ms2-ov-grid{grid-template-columns:1fr 1fr}.ms2-top{padding:12px}.ms2-titlebar h2{font-size:17px}.ms2-card,.ms2-overview,.ms2-grid{margin-left:8px;margin-right:8px}.ms2-chart-wrap{height:380px}.ms2-state-badge{font-size:22px}.ms2-meterrow{grid-template-columns:34px 1fr 76px}}
@media (prefers-reduced-motion:reduce){.ms2 *{transition:none!important;animation:none!important}}
`;
