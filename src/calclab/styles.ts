/* Calculator Lab styles (SHELRICKTECK institutional palette). Scoped under .cl2. */
export const CALCLAB_CSS = `
.cl-mode{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:0 0 12px}
.cl-mode .cl-mode-label{color:#9aa4b5;font-size:12px;margin-right:4px}
.cl-mode button{appearance:none;border:1px solid rgba(255,255,255,.12);background:#141a26;color:#f4f6fa;border-radius:8px;padding:6px 12px;font:inherit;font-size:12.5px;cursor:pointer}
.cl-mode button[aria-pressed="true"]{border-color:#e0b45c;color:#e0b45c;background:rgba(224,180,92,.08)}
.cl-mode button:focus-visible{outline:2px solid #e0b45c;outline-offset:2px}
.cl2{--bg:#0a0e16;--bg2:#10151f;--card:#141a26;--raised:#1a2130;--line:rgba(255,255,255,.07);--line2:rgba(255,255,255,.13);--gold:#e0b45c;--bull:#2ecc8f;--bear:#f0616d;--neutral:#a0a8b7;--warn:#f0b84a;--text:#f4f6fa;--dim:#9aa4b5;--faint:#6b7587;
  color:var(--text);background:var(--bg);border:1px solid var(--line);border-radius:16px;font-size:13.5px;line-height:1.45;min-width:0;display:grid;grid-template-columns:236px minmax(0,1fr);min-height:640px}
.cl2 *{box-sizing:border-box}
.cl2 .mono{font-family:var(--mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-variant-numeric:tabular-nums}
.cl2 .t-bull{color:var(--bull)}.cl2 .t-bear{color:var(--bear)}.cl2 .t-neutral{color:var(--neutral)}.cl2 .t-gold{color:var(--gold)}.cl2 .t-warn{color:var(--warn)}.cl2 .t-muted{color:var(--faint)}
.cl2 button{font:inherit}
.cl2 :focus-visible{outline:2px solid var(--gold);outline-offset:2px}
.cl2-side{background:var(--bg2);border-right:1px solid var(--line);border-radius:16px 0 0 16px;padding:14px 10px;display:flex;flex-direction:column;gap:10px;min-width:0}
.cl2-brand{padding:2px 6px 6px}
.cl2-brand b{display:block;font-size:15px;letter-spacing:.2px}
.cl2-brand span{color:var(--dim);font-size:11.5px}
.cl2-search{width:100%;background:var(--card);border:1px solid var(--line2);border-radius:9px;color:var(--text);padding:8px 10px;font:inherit;font-size:13px}
.cl2-nav{display:flex;flex-direction:column;gap:2px;overflow:auto}
.cl2-nav button{appearance:none;display:flex;align-items:center;gap:9px;width:100%;text-align:left;border:0;background:transparent;color:var(--dim);border-radius:8px;padding:7px 8px;cursor:pointer;font-size:12.8px}
.cl2-nav button:hover{background:var(--card);color:var(--text)}
.cl2-nav button[aria-current="page"]{background:rgba(224,180,92,.1);color:var(--gold)}
.cl2-nav .n{margin-left:auto;color:var(--faint);font-size:11px}
.cl2-nav .sep{height:1px;background:var(--line);margin:6px 4px}
.cl2-ico{width:16px;height:16px;flex:0 0 16px;stroke:currentColor;fill:none;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.cl2-main{min-width:0;padding:16px 18px 20px;display:flex;flex-direction:column;gap:14px}
.cl2-head{display:flex;align-items:flex-start;gap:12px;flex-wrap:wrap}
.cl2-head h2{margin:0;font-size:18px;font-weight:650;letter-spacing:.1px}
.cl2-head p{margin:3px 0 0;color:var(--dim);font-size:12.5px;max-width:760px}
.cl2-head .sp{flex:1}
.cl2-badge{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line2);border-radius:999px;padding:3px 9px;font-size:11px;letter-spacing:.4px;color:var(--dim);white-space:nowrap}
.cl2-badge.gold{border-color:rgba(224,180,92,.45);color:var(--gold)}
.cl2-badge.warn{border-color:rgba(240,184,74,.45);color:var(--warn)}
.cl2-badge.bull{border-color:rgba(46,204,143,.45);color:var(--bull)}
.cl2-badge.bear{border-color:rgba(240,97,109,.45);color:var(--bear)}
.cl2-btn{appearance:none;border:1px solid var(--line2);background:var(--card);color:var(--text);border-radius:8px;padding:6px 11px;cursor:pointer;font-size:12.5px;display:inline-flex;align-items:center;gap:6px}
.cl2-btn:hover{border-color:rgba(224,180,92,.5)}
.cl2-btn.primary{border-color:rgba(224,180,92,.6);color:var(--gold);background:rgba(224,180,92,.08)}
.cl2-btn.danger{border-color:rgba(240,97,109,.5);color:var(--bear)}
.cl2-btn:disabled{opacity:.45;cursor:not-allowed}
.cl2-btn[aria-pressed="true"]{border-color:var(--gold);color:var(--gold)}
.cl2-card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px;min-width:0}
.cl2-card h3{margin:0 0 8px;font-size:12px;font-weight:600;letter-spacing:.7px;text-transform:uppercase;color:var(--dim);display:flex;align-items:center;gap:8px}
.cl2-card h3 .sp{flex:1}
.cl2-grid{display:grid;gap:12px}
.cl2-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.cl2-tile{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 12px}
.cl2-tile span{display:block;color:var(--faint);font-size:11px;letter-spacing:.4px;text-transform:uppercase}
.cl2-tile b{display:block;font-size:18px;margin-top:3px;font-weight:620}
.cl2-tile small{color:var(--dim);font-size:11.5px}
.cl2-cats{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px}
.cl2-cat{appearance:none;text-align:left;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px;color:var(--text);cursor:pointer;display:flex;gap:10px;align-items:flex-start}
.cl2-cat:hover{border-color:rgba(224,180,92,.45)}
.cl2-cat .cl2-ico{color:var(--gold);width:20px;height:20px;flex-basis:20px;margin-top:1px}
.cl2-cat b{display:block;font-size:13px}
.cl2-cat small{color:var(--dim);font-size:11.5px}
.cl2-list{display:flex;flex-direction:column}
.cl2-list>button,.cl2-list>div{appearance:none;display:flex;align-items:center;gap:10px;background:transparent;border:0;border-top:1px solid var(--line);color:var(--text);padding:8px 2px;text-align:left;cursor:pointer;min-width:0}
.cl2-list>:first-child{border-top:0}
.cl2-list .meta{color:var(--faint);font-size:11.5px;margin-left:auto;white-space:nowrap;flex:0 10 auto;min-width:40px;overflow:hidden;text-overflow:ellipsis;text-align:right}
.cl2-list .nm{flex:0 1 auto}
.cl2-list .nm{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cl2-empty{color:var(--faint);font-size:12.5px;padding:6px 0}
.cl2-work{display:grid;grid-template-columns:minmax(280px,360px) minmax(0,1fr);gap:14px;align-items:start}
.cl2-form{display:flex;flex-direction:column;gap:10px}
.cl2-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.cl2-field label{font-size:12px;color:var(--dim)}
.cl2-field .help{font-size:11.2px;color:var(--faint)}
.cl2-field input,.cl2-field select,.cl2-field textarea{width:100%;background:var(--bg2);border:1px solid var(--line2);border-radius:8px;color:var(--text);padding:7px 9px;font:inherit;font-size:13px}
.cl2-field textarea{min-height:104px;resize:vertical;font-family:var(--mono,ui-monospace,Menlo,monospace);font-size:12.3px}
.cl2-field input[aria-invalid="true"]{border-color:rgba(240,97,109,.7)}
.cl2-adv{border-top:1px dashed var(--line2);padding-top:8px}
.cl2-adv>button{appearance:none;background:transparent;border:0;color:var(--dim);cursor:pointer;padding:0;font-size:12px}
.cl2-actions{display:flex;flex-wrap:wrap;gap:6px}
.cl2-errors{border:1px solid rgba(240,97,109,.45);background:rgba(240,97,109,.06);border-radius:10px;padding:9px 12px;color:#ffb3ba;font-size:12.8px}
.cl2-errors ul{margin:4px 0 0;padding-left:18px}
.cl2-pending{border:1px solid var(--line2);border-radius:10px;padding:10px 12px;color:var(--dim)}
.cl2-head-res{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap}
.cl2-head-res .lbl{color:var(--dim);font-size:12px;text-transform:uppercase;letter-spacing:.6px}
.cl2-head-res .val{font-size:26px;font-weight:650}
.cl2-head-res .unit{color:var(--dim)}
.cl2-rows{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px;margin-top:10px}
.cl2-row{background:var(--raised);border:1px solid var(--line);border-radius:9px;padding:7px 10px;min-width:0}
.cl2-row span{display:block;color:var(--faint);font-size:11px}
.cl2-row b{display:block;font-size:14px;font-weight:600;overflow-wrap:anywhere}
.cl2-row small{display:block;color:var(--dim);font-size:11px;overflow-wrap:anywhere}
.cl2-sec{border-top:1px solid var(--line);padding:8px 0}
.cl2-sec>button{appearance:none;width:100%;display:flex;align-items:center;gap:8px;background:transparent;border:0;color:var(--dim);cursor:pointer;padding:2px 0;font-size:11.5px;letter-spacing:.8px;text-transform:uppercase;font-weight:600}
.cl2-sec>button .sp{flex:1}
.cl2-sec ol,.cl2-sec ul{margin:6px 0 0;padding-left:18px;color:var(--text);font-size:12.6px}
.cl2-sec li{margin:2px 0}
.cl2-kv{display:grid;grid-template-columns:minmax(120px,40%) 1fr;gap:3px 12px;margin-top:6px;font-size:12.6px}
.cl2-kv dt{color:var(--dim)}.cl2-kv dd{margin:0;overflow-wrap:anywhere}
.cl2-table{width:100%;border-collapse:collapse;font-size:12.4px;margin-top:6px}
.cl2-table th{color:var(--faint);font-weight:500;text-align:left;border-bottom:1px solid var(--line2);padding:5px 6px;white-space:nowrap}
.cl2-table td{border-bottom:1px solid var(--line);padding:5px 6px}
.cl2-scroll{overflow:auto;max-width:100%}
.cl2-chart{width:100%;height:auto;display:block;background:var(--bg2);border:1px solid var(--line);border-radius:10px;margin-top:10px}
.cl2-chart text{font-family:var(--mono,ui-monospace,Menlo,monospace);font-size:10px;fill:#9aa4b5}
.cl2-legend{display:flex;flex-wrap:wrap;gap:10px;margin-top:6px;font-size:11.5px;color:var(--dim)}
.cl2-legend i{display:inline-block;width:10px;height:3px;border-radius:2px;margin-right:5px;vertical-align:middle}
.cl2-note{color:var(--faint);font-size:11.5px}
.cl2-src{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
.cl2-src .cl2-badge{white-space:normal;max-width:100%;overflow-wrap:anywhere;border-radius:10px}
.cl2-toast{position:sticky;bottom:8px;align-self:flex-end;background:var(--raised);border:1px solid rgba(224,180,92,.45);color:var(--text);border-radius:9px;padding:7px 12px;font-size:12.5px}
.cl2-confirm{border:1px solid rgba(240,97,109,.5);background:rgba(240,97,109,.06);border-radius:10px;padding:9px 12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.cl2-hist-tools{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.cl2-hist-tools input[type=search]{flex:1;min-width:180px;background:var(--bg2);border:1px solid var(--line2);border-radius:8px;color:var(--text);padding:7px 9px;font:inherit}
.cl2-cmp{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.cl2-star{appearance:none;background:transparent;border:0;color:var(--faint);cursor:pointer;font-size:16px;line-height:1;padding:2px}
.cl2-star[aria-pressed="true"]{color:var(--gold)}
@media (max-width:1100px){.cl2-work{grid-template-columns:minmax(0,1fr)}}
@media (max-width:820px){
  .cl2{grid-template-columns:minmax(0,1fr)}
  .cl2-side{border-right:0;border-bottom:1px solid var(--line);border-radius:16px 16px 0 0}
  .cl2-nav{flex-direction:row;overflow-x:auto;padding-bottom:4px}
  .cl2-nav button{white-space:nowrap;width:auto}
  .cl2-nav .n,.cl2-nav .sep{display:none}
  .cl2-main{padding:12px}
  .cl2-cmp{grid-template-columns:minmax(0,1fr)}
}
`;
