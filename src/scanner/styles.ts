/* Scoped styles of the Market Scanner (prefix .msx). Injected once by mount.tsx. */
export const SCANNER_CSS = `
.msx{--x-bg:#0A0E16;--x-bg2:#10151F;--x-card:#141A26;--x-line:#1A2130;--x-gold:#E0B45C;--x-bull:#2ECC8F;--x-bear:#F0616D;--x-mute:#8B95A7;--x-text:#FFFFFF;
  background:var(--x-bg);color:var(--x-text);border-radius:14px;padding:18px;display:grid;gap:14px;font-variant-numeric:tabular-nums;min-width:0}
.msx *{box-sizing:border-box}
.msx .mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.msx .t-good{color:var(--x-bull)}.msx .t-bad{color:var(--x-bear)}.msx .t-gold,.msx .t-warn{color:var(--x-gold)}.msx .t-muted{color:var(--x-mute)}
.msx .t-bg-good{background:var(--x-bull)}.msx .t-bg-bad{background:var(--x-bear)}.msx .t-bg-gold,.msx .t-bg-warn{background:var(--x-gold)}.msx .t-bg-muted{background:#3A4458}
.msx-head{display:grid;gap:12px;background:var(--x-bg2);border:1px solid var(--x-line);border-radius:12px;padding:16px 18px}
.msx-title h1{margin:0;font-size:20px;letter-spacing:.14em;font-weight:800;color:var(--x-text)}
.msx-title p{margin:4px 0 0;color:var(--x-mute);font-size:13px}
.msx-status{display:flex;flex-wrap:wrap;gap:10px 22px;align-items:center}
.msx-stat{display:grid;gap:2px;min-width:96px}
.msx-stat-k{font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--x-mute)}
.msx-stat-v{font-size:13px;display:flex;align-items:center;gap:6px;white-space:nowrap}
.msx-dot{width:8px;height:8px;border-radius:50%;display:inline-block;background:#3A4458}
.msx-dot.t-good{background:var(--x-bull);box-shadow:0 0 0 3px rgba(46,204,143,.15)}.msx-dot.t-bad{background:var(--x-bear)}.msx-dot.t-gold{background:var(--x-gold)}
.msx-actions{margin-left:auto;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.msx-banner{border:1px solid currentColor;border-radius:10px;padding:8px 12px;font-size:13px;background:rgba(240,97,109,.08)}
.msx-btn{appearance:none;border:1px solid var(--x-line);background:var(--x-card);color:var(--x-text);border-radius:9px;padding:8px 14px;font:600 12px/1.2 inherit;letter-spacing:.06em;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:6px}
.msx-btn:hover{border-color:#2A3446}.msx-btn:focus-visible,.msx-chip:focus-visible,.msx-seg-btn:focus-visible,.msx tr[tabindex]:focus-visible{outline:2px solid var(--x-gold);outline-offset:2px}
.msx-btn:disabled{opacity:.55;cursor:default}
.msx-btn-gold{background:var(--x-gold);border-color:var(--x-gold);color:#141A26}
.msx-btn-gold:hover{background:#E8C273}
.msx-btn-icon{padding:7px 10px;font-size:15px}
.msx-btn-sm{padding:6px 10px;font-size:11px}
.msx-link{background:none;border:0;color:var(--x-gold);cursor:pointer;font:inherit;padding:0}
.msx-toggle{display:inline-flex;align-items:center;gap:8px;cursor:pointer;font-size:12px;font-weight:600;letter-spacing:.04em;user-select:none}
.msx-toggle input{position:absolute;opacity:0;width:1px;height:1px}
.msx-toggle-track{width:34px;height:19px;border-radius:999px;background:#273042;position:relative;transition:background .15s}
.msx-toggle-thumb{position:absolute;top:2px;left:2px;width:15px;height:15px;border-radius:50%;background:#C9D1DE;transition:transform .15s}
.msx-toggle input:checked+.msx-toggle-track{background:var(--x-gold)}
.msx-toggle input:checked+.msx-toggle-track .msx-toggle-thumb{transform:translateX(15px);background:#141A26}
.msx-toggle input:focus-visible+.msx-toggle-track{outline:2px solid var(--x-gold);outline-offset:2px}
.msx-metrics{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px}
.msx-metric{background:var(--x-card);border:1px solid var(--x-line);border-radius:12px;padding:14px 16px;display:grid;gap:4px;min-width:0}
.msx-metric-k{font-size:10px;letter-spacing:.14em;color:var(--x-mute);font-weight:700}
.msx-metric-v{font-size:26px;font-weight:700;line-height:1.1}
.msx-metric-s{font-size:11px;color:var(--x-mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.msx-filters{background:var(--x-bg2);border:1px solid var(--x-line);border-radius:12px;padding:12px 14px;display:grid;gap:10px}
.msx-filter-row{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between}
.msx-chips{display:flex;flex-wrap:wrap;gap:6px}
.msx-chip{border:1px solid var(--x-line);background:var(--x-card);color:#C9D1DE;border-radius:999px;padding:6px 12px;font:600 12px/1 inherit;cursor:pointer}
.msx-chip.sm{padding:5px 10px;font-size:11px}
.msx-chip.on{border-color:var(--x-gold);color:var(--x-gold);background:rgba(224,180,92,.08)}
.msx-chip:disabled{opacity:.4;cursor:default}
.msx-input{background:var(--x-card);border:1px solid var(--x-line);color:var(--x-text);border-radius:8px;padding:7px 10px;font:13px inherit;min-width:0}
.msx-input:focus{outline:none;border-color:var(--x-gold)}
.msx-search{width:220px;max-width:100%}
.msx-filter-grid{display:grid;grid-template-columns:auto auto repeat(5,minmax(110px,1fr));gap:10px 14px;align-items:end}
.msx-field{display:grid;gap:5px;min-width:0}
.msx-field-label{font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--x-mute);font-weight:700}
.msx-seg{display:inline-flex;border:1px solid var(--x-line);border-radius:9px;overflow:hidden;background:var(--x-card);flex-wrap:wrap}
.msx-seg-btn{border:0;background:transparent;color:#C9D1DE;padding:7px 10px;font:600 12px/1 inherit;cursor:pointer;border-right:1px solid var(--x-line)}
.msx-seg-btn:last-child{border-right:0}
.msx-seg-btn.on{background:rgba(224,180,92,.14);color:var(--x-gold)}
.msx-seg-btn.on.t-good{background:rgba(46,204,143,.14);color:var(--x-bull)}.msx-seg-btn.on.t-bad{background:rgba(240,97,109,.14);color:var(--x-bear)}
.msx-range{width:100%;accent-color:var(--x-gold)}
.msx-filter-foot{display:flex;gap:14px;font-size:12px;color:var(--x-mute)}
.msx-context{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:12px;color:var(--x-mute);padding:0 4px}
.msx-context b{color:#C9D1DE;font-weight:600}
.msx-card{background:var(--x-card);border:1px solid var(--x-line);border-radius:12px;padding:14px 16px;min-width:0}
.msx-card-head{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px;flex-wrap:wrap}
.msx-card-title{margin:0;font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:var(--x-mute);font-weight:700}
.msx-table-card{padding:0;overflow:hidden}
.msx-table-wrap{overflow-x:auto}
.msx-table{width:100%;border-collapse:collapse;font-size:13px}
.msx-table th{font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--x-mute);font-weight:700;text-align:left;padding:10px 7px;border-bottom:1px solid var(--x-line);background:var(--x-bg2);white-space:nowrap}
.msx-table td{padding:9px 7px;border-bottom:1px solid var(--x-line);vertical-align:middle;white-space:nowrap}
.msx-table .r{text-align:right}
.msx-table tbody tr{cursor:pointer;transition:background .1s}
.msx-table tbody tr:hover{background:#182032}
.msx-table tbody tr.sel{background:#1B2335;box-shadow:inset 3px 0 0 var(--x-gold)}
.msx-hist-table tbody tr{cursor:default}
.msx-inst-wrap{display:flex;align-items:center;gap:8px}
.msx-pin{background:none;border:0;color:#3A4458;font-size:15px;cursor:pointer;padding:0 2px;line-height:1}.msx-pin.on{color:var(--x-gold)}.msx-pin:focus-visible{outline:2px solid var(--x-gold)}
.msx-inst{display:grid;gap:2px}.msx-inst b{font-size:13px;letter-spacing:.04em}
.msx-inst-sub{font-size:11px;color:var(--x-mute)}
.msx-chg{display:block;font-size:11px}
.msx-vol{font-size:10px;margin-left:6px}
.msx-skel{color:#3A4458;letter-spacing:.2em}
.msx .badge.msx-sig{display:inline-flex;align-items:center;gap:4px;border-radius:7px;padding:3px 8px;font-size:11px;font-weight:700;letter-spacing:.03em;border:1px solid transparent}
.msx .badge.msx-sig.buy{background:rgba(46,204,143,.14);color:var(--x-bull);border-color:rgba(46,204,143,.35)}
.msx .badge.msx-sig.sell{background:rgba(240,97,109,.14);color:var(--x-bear);border-color:rgba(240,97,109,.35)}
.msx .badge.msx-sig.lean-up{color:var(--x-bull);background:transparent;border-color:rgba(46,204,143,.3)}
.msx .badge.msx-sig.lean-dn{color:var(--x-bear);background:transparent;border-color:rgba(240,97,109,.3)}
.msx .badge.msx-sig.wait,.msx .badge.msx-sig.gray{background:#1B2232;color:var(--x-mute);border-color:var(--x-line)}
.msx .msig-retry{margin-left:4px;padding:0 6px;border-radius:5px;border:1px solid var(--x-line);background:transparent;color:var(--x-gold);font-size:10px;cursor:pointer}
.msx-src{font-size:10px;color:var(--x-mute);margin-top:3px;max-width:150px;overflow:hidden;text-overflow:ellipsis}
.msx-conf{display:inline-flex;align-items:center;gap:8px}
.msx-meter{display:inline-block;width:54px;height:5px;border-radius:999px;background:#222B3B;overflow:hidden;vertical-align:middle}
.msx-meter i{display:block;height:100%;border-radius:inherit}
.msx-pill{display:inline-block;border:1px solid currentColor;border-radius:999px;padding:2px 9px;font-size:10px;font-weight:800;letter-spacing:.08em;white-space:nowrap}
.msx-pill.t-muted{border-color:#2A3446}
.msx-empty{padding:26px 16px;text-align:center;color:var(--x-mute);display:grid;gap:4px}
.msx-empty b{color:var(--x-text)}
.msx-opps,.msx-diag{margin-bottom:14px}
.msx-empty-note{margin:0;font-size:12px;color:var(--x-mute);line-height:1.5}
.msx-diag summary{cursor:pointer;list-style:revert}
.msx-diag-grid{display:grid;gap:12px;margin-top:10px}
.msx-diag-grid dl{display:grid;grid-template-columns:minmax(140px,max-content) 1fr;gap:4px 12px;margin:0;font-size:12px}
.msx-diag-grid dt{color:var(--x-mute)}
.msx-diag-grid dd{margin:0}
.msx-diag-notlisted{font-size:11px;color:var(--x-mute)}
.msx-diag-notlisted ul{margin:4px 0 0 16px;padding:0}
@media (max-width:640px){.msx-diag-grid dl{grid-template-columns:1fr}}
.msx-lower{display:grid;grid-template-columns:minmax(0,2.2fr) minmax(260px,1fr);gap:14px;align-items:start}
.msx-hist-stats{font-size:11px;color:var(--x-mute)}
.msx-hist-filters{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px}
.msx-pager{display:flex;gap:10px;align-items:center;justify-content:flex-end;margin-top:8px;font-size:12px;color:var(--x-mute)}
.msx-note{font-size:11px;color:var(--x-mute);margin:8px 0 0;line-height:1.5}
.msx-auto-list{display:grid;gap:12px}
.msx-auto-item p{margin:4px 0 0 42px;font-size:11px;color:var(--x-mute);line-height:1.45}
.msx-overlay{position:fixed;inset:0;background:rgba(5,8,13,.66);z-index:1000;display:flex;justify-content:flex-end}
.msx-panel{width:min(760px,100%);height:100%;overflow-y:auto;background:var(--x-bg);border-left:1px solid var(--x-line);color:var(--x-text);outline:none;
  --x-bg:#0A0E16;--x-bg2:#10151F;--x-card:#141A26;--x-line:#1A2130;--x-gold:#E0B45C;--x-bull:#2ECC8F;--x-bear:#F0616D;--x-mute:#8B95A7}
.msx-panel-head{position:sticky;top:0;z-index:1;background:var(--x-bg2);border-bottom:1px solid var(--x-line);padding:14px 18px;display:flex;justify-content:space-between;gap:12px;align-items:flex-start}
.msx-panel-head h2{margin:0;font-size:18px;letter-spacing:.06em}
.msx-panel-sub{font-size:12px;color:var(--x-mute);font-weight:500;letter-spacing:0}
.msx-panel-meta{font-size:12px;color:#C9D1DE;margin-top:4px}
.msx-panel-body{padding:16px 18px;display:grid;gap:12px}
.msx-panel-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.msx-panel-actions{display:flex;gap:10px;flex-wrap:wrap}
.msx-kv{display:flex;justify-content:space-between;gap:12px;padding:5px 0;border-bottom:1px dashed #1E2636;font-size:12px}
.msx-kv:last-child{border-bottom:0}
.msx-kv-k{color:var(--x-mute)}
.msx-kv-v{text-align:right}
.msx-kv-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 18px}
.msx-just{margin-top:10px;font-size:12px;line-height:1.5}.msx-just p{margin:2px 0 8px;color:#C9D1DE}
.msx-score-top{display:flex;align-items:baseline;gap:6px}
.msx-score-num{font-size:40px;font-weight:800;line-height:1}
.msx-score-of{color:var(--x-mute)}
.msx-score-side{margin-left:auto;font-weight:800;letter-spacing:.1em;color:#C9D1DE}
.msx-overrides,.msx-conflicts{margin:10px 0 0;padding-left:18px;font-size:12px;color:var(--x-gold);line-height:1.5}
.msx-components{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 16px;margin-top:12px}
.msx-comp-head{display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px}
.msx-comp .msx-meter{width:100%}
.msx-comp-detail{font-size:11px;color:var(--x-mute);margin-top:4px;line-height:1.4}
.msx-mtf-table{width:100%;border-collapse:collapse;font-size:12px}
.msx-mtf-table th{font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--x-mute);text-align:left;padding:6px 8px;border-bottom:1px solid var(--x-line)}
.msx-mtf-table td{padding:7px 8px;border-bottom:1px solid var(--x-line)}
.msx-mtf-table .r{text-align:right}
.msx-weights{margin:0;padding-left:18px;font-size:12px;line-height:1.7;color:#C9D1DE}
.msx-settings{width:min(520px,100%)}
@media (max-width:1400px) and (min-width:761px){.msx-table{font-size:12px}.msx-table th,.msx-table td{padding-left:5px;padding-right:5px}.msx-src{max-width:120px}}
@media (max-width:1180px){.msx-metrics{grid-template-columns:repeat(3,minmax(0,1fr))}.msx-filter-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.msx-filter-grid .msx-field:nth-child(-n+2){grid-column:span 3}.msx-lower{grid-template-columns:1fr}}
@media (max-width:760px){
  .msx{padding:12px;border-radius:10px}
  .msx-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}
  .msx-metric:last-child{grid-column:span 2}
  .msx-actions{margin-left:0;width:100%}
  .msx-filter-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.msx-filter-grid .msx-field:nth-child(-n+2){grid-column:span 2}
  .msx-search{width:100%}
  .msx-table thead{display:none}
  .msx-table,.msx-table tbody,.msx-table tr,.msx-table td{display:block;width:100%}
  .msx-table tbody tr{border-bottom:1px solid var(--x-line);padding:8px 12px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px 12px}
  .msx-table td{border:0;padding:4px 0;white-space:normal;text-align:left !important}
  .msx-table td::before{content:attr(data-label);display:block;font-size:9px;letter-spacing:.12em;text-transform:uppercase;color:var(--x-mute)}
  .msx-table td[data-label="Instrument"],.msx-table td[data-label="Signal"],.msx-table td[data-label="Action"]{grid-column:span 2}
  .msx-table td[data-label="Action"]::before{display:none}
  .msx-view{width:100%;justify-content:center}
  .msx-panel-grid,.msx-components,.msx-kv-grid{grid-template-columns:1fr}
}
`;
