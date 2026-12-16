/* Settings & Control Centre styles (SHELRICKTECK palette). Scoped under .cc. */
export const CONTROL_CENTRE_CSS = `
html.cc-reduce-motion *,html.cc-reduce-motion *::before,html.cc-reduce-motion *::after{animation-duration:0s!important;animation-iteration-count:1!important;transition-duration:0s!important;scroll-behavior:auto!important}
html.cc-text-large{font-size:112.5%}
html.cc-text-large body{font-size:15.5px}
#view-settings.cc-mode>.view-head,#view-settings.cc-mode>#settingsSubnav,#view-settings.cc-mode>.split{display:none!important}
.cc{--cc-bg:#0a0e16;--cc-bg2:#10151f;--cc-card:#141a26;--cc-raised:#1a2130;--cc-line:rgba(255,255,255,.07);--cc-line2:rgba(255,255,255,.12);--cc-gold:#e0b45c;--cc-good:#2ecc8f;--cc-warn:#f0b84a;--cc-bad:#f0616d;--cc-text:#f4f6fa;--cc-dim:#9aa4b5;--cc-faint:#6b7587;
  color:var(--cc-text);background:var(--cc-bg);border:1px solid var(--cc-line);border-radius:16px;overflow:hidden;font-size:14px;line-height:1.45;min-width:0}
.cc *{box-sizing:border-box}
.cc .mono{font-family:var(--mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-variant-numeric:tabular-nums}
.cc-sr{position:absolute!important;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.cc-top{background:var(--cc-bg2);border-bottom:1px solid var(--cc-line);padding:18px 20px 14px;position:relative}
.cc-titlebar{display:flex;gap:16px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap}
.cc-titlebar h2{margin:0;font-size:20px;font-weight:650;letter-spacing:.01em}
.cc-sub{margin:4px 0 0;color:var(--cc-dim);font-size:13px;max-width:720px}
.cc-search{display:flex;align-items:center;gap:8px;background:var(--cc-card);border:1px solid var(--cc-line2);border-radius:10px;padding:0 12px;min-width:min(320px,100%);color:var(--cc-dim)}
.cc-search:focus-within{border-color:var(--cc-gold)}
.cc-search input{background:transparent;border:0;outline:0;color:var(--cc-text);padding:10px 0;width:100%;font:inherit}
.cc-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:14px}
.cc-grow{flex:1 1 auto}
.cc-btn{appearance:none;border:1px solid var(--cc-line2);background:var(--cc-raised);color:var(--cc-text);border-radius:9px;padding:7px 14px;font:inherit;font-size:13px;font-weight:550;cursor:pointer;min-height:34px;transition:border-color .15s,background .15s}
.cc-btn:hover:not(:disabled){border-color:var(--cc-gold)}
.cc-btn:focus-visible,.cc-navbtn:focus-visible,.cc-chip:focus-visible,.cc-link:focus-visible,.cc-card-toggle:focus-visible{outline:2px solid var(--cc-gold);outline-offset:2px}
.cc-btn:disabled{opacity:.45;cursor:not-allowed}
.cc-btn.primary{background:var(--cc-gold);border-color:var(--cc-gold);color:#151006}
.cc-btn.primary:hover:not(:disabled){filter:brightness(1.06)}
.cc-btn.ghost{background:transparent}
.cc-btn.danger{background:rgba(240,97,109,.14);border-color:rgba(240,97,109,.55);color:#ffb3ba}
.cc-confirm{display:inline-flex;gap:6px;flex-wrap:wrap}
.cc-pending{margin-top:12px;background:rgba(224,180,92,.07);border:1px solid rgba(224,180,92,.35);border-radius:10px;padding:8px 12px}
.cc-pending summary{cursor:pointer;color:var(--cc-gold);font-size:13px}
.cc-pending table{margin-top:8px}
.cc-body{display:grid;grid-template-columns:248px minmax(0,1fr);min-height:640px}
.cc-nav{background:var(--cc-bg2);border-right:1px solid var(--cc-line);padding:12px 10px;display:flex;flex-direction:column;gap:2px;position:sticky;top:0;align-self:start;max-height:100vh;overflow:auto}
.cc-navbtn{display:flex;align-items:center;gap:10px;width:100%;text-align:left;background:transparent;border:0;border-radius:9px;color:var(--cc-dim);padding:8px 10px;font:inherit;font-size:13px;cursor:pointer;position:relative}
.cc-navbtn:hover{background:var(--cc-card);color:var(--cc-text)}
.cc-navbtn.on{background:var(--cc-raised);color:var(--cc-text);box-shadow:inset 3px 0 0 var(--cc-gold)}
.cc-navbtn.on .cc-icon{color:var(--cc-gold)}
.cc-navbtn.dim{opacity:.4}
.cc-dot{width:7px;height:7px;border-radius:50%;background:var(--cc-gold);margin-left:auto}
.cc-main{padding:20px;min-width:0;display:flex;flex-direction:column;gap:16px}
.cc-section-head h2{margin:0;font-size:18px;font-weight:650}
.cc-section-head p{margin:4px 0 0;color:var(--cc-dim);font-size:13px;max-width:860px}
.cc-card{background:var(--cc-card);border:1px solid var(--cc-line);border-radius:14px;padding:14px 16px;min-width:0}
.cc-card-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.cc-card-title,.cc-card-toggle{display:flex;align-items:center;gap:8px;color:var(--cc-text)}
.cc-card-title .cc-icon,.cc-card-toggle .cc-icon{color:var(--cc-gold)}
.cc-card-toggle{background:transparent;border:0;padding:0;font:inherit;cursor:pointer}
.cc-card h3{margin:0;font-size:14.5px;font-weight:620}
.cc-chev{display:inline-flex;transition:transform .15s;color:var(--cc-dim)}
.cc-chev.open{transform:rotate(90deg)}
.cc-card-sub{margin:6px 0 0;color:var(--cc-dim);font-size:12.5px}
.cc-card-body{margin-top:10px;min-width:0}
.cc-row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:10px 0;border-top:1px solid var(--cc-line);flex-wrap:wrap}
.cc-row:first-child{border-top:0}
.cc-row-text{flex:1 1 260px;min-width:0}
.cc-row-label{font-weight:550;display:flex;align-items:center;gap:6px}
.cc-row-hint{color:var(--cc-dim);font-size:12.5px;margin-top:2px}
.cc-row-ctl{display:flex;align-items:center;gap:8px;flex-wrap:wrap;max-width:100%}
.cc-row-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px}
.cc-tip{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;border:1px solid var(--cc-line2);color:var(--cc-dim);font-size:10px;cursor:help}
.cc-input{background:var(--cc-bg2);border:1px solid var(--cc-line2);color:var(--cc-text);border-radius:8px;padding:7px 10px;font:inherit;font-size:13px;min-height:34px;max-width:100%}
.cc-input:focus{outline:0;border-color:var(--cc-gold)}
select.cc-input{padding-right:28px}
.cc-num{display:inline-flex;align-items:center;gap:6px}
.cc-unit{color:var(--cc-dim);font-size:12px}
.cc-switch{position:relative;display:inline-flex;align-items:center;cursor:pointer}
.cc-switch input{position:absolute;opacity:0;width:44px;height:24px;margin:0;cursor:pointer}
.cc-switch i{width:44px;height:24px;border-radius:12px;background:var(--cc-raised);border:1px solid var(--cc-line2);position:relative;transition:background .15s}
.cc-switch i::after{content:"";position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#c9cfda;transition:transform .15s}
.cc-switch input:checked+i{background:rgba(46,204,143,.35);border-color:var(--cc-good)}
.cc-switch input:checked+i::after{transform:translateX(20px);background:var(--cc-good)}
.cc-switch input:focus-visible+i{outline:2px solid var(--cc-gold);outline-offset:2px}
.cc-switch input:disabled+i{opacity:.4}
.cc-pill{display:inline-flex;align-items:center;gap:4px;border-radius:999px;padding:2px 9px;font-size:11.5px;font-weight:650;letter-spacing:.02em;background:rgba(255,255,255,.06);color:var(--cc-dim);border:1px solid var(--cc-line);white-space:nowrap}
.cc-pill.good{background:rgba(46,204,143,.12);color:var(--cc-good);border-color:rgba(46,204,143,.35)}
.cc-pill.warn{background:rgba(240,184,74,.12);color:var(--cc-warn);border-color:rgba(240,184,74,.35)}
.cc-pill.bad{background:rgba(240,97,109,.12);color:var(--cc-bad);border-color:rgba(240,97,109,.35)}
.cc-pill.info{background:rgba(224,180,92,.12);color:var(--cc-gold);border-color:rgba(224,180,92,.35)}
.cc-chips{display:flex;flex-wrap:wrap;gap:6px}
.cc-chip{background:var(--cc-bg2);border:1px solid var(--cc-line2);color:var(--cc-dim);border-radius:999px;padding:5px 12px;font:inherit;font-size:12.5px;cursor:pointer}
.cc-chip.on{background:rgba(224,180,92,.15);border-color:var(--cc-gold);color:var(--cc-gold)}
.cc-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px}
.cc-tile{background:var(--cc-card);border:1px solid var(--cc-line);border-radius:12px;padding:12px 14px;border-left:3px solid var(--cc-line2);min-width:0}
.cc-tile.good{border-left-color:var(--cc-good)}.cc-tile.warn{border-left-color:var(--cc-warn)}.cc-tile.bad{border-left-color:var(--cc-bad)}
.cc-tile-k{color:var(--cc-dim);font-size:11.5px;text-transform:uppercase;letter-spacing:.06em}
.cc-tile-v{font-size:17px;font-weight:650;margin-top:4px;overflow-wrap:anywhere}
.cc-tile.good .cc-tile-v{color:var(--cc-good)}.cc-tile.warn .cc-tile-v{color:var(--cc-warn)}.cc-tile.bad .cc-tile-v{color:var(--cc-bad)}
.cc-tile-f{color:var(--cc-faint);font-size:12px;margin-top:4px;overflow-wrap:anywhere}
.cc-health{margin:0 0 8px;color:var(--cc-dim)}.cc-health.good b{color:var(--cc-good)}.cc-health.warn b{color:var(--cc-warn)}
.cc-table-wrap{overflow-x:auto;max-width:100%}
.cc-table{width:100%;border-collapse:collapse;font-size:12.5px}
.cc-table th{text-align:left;color:var(--cc-dim);font-weight:600;padding:7px 8px;border-bottom:1px solid var(--cc-line2);white-space:nowrap}
.cc-table td{padding:7px 8px;border-bottom:1px solid var(--cc-line);vertical-align:top;overflow-wrap:anywhere}
.cc-table td.bad,.cc .bad{color:var(--cc-bad)}
.cc-detail{color:var(--cc-dim);max-width:420px}
.cc-logs{max-height:560px;overflow:auto}
.cc-kv{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:8px 18px;margin:0}
.cc-kv div{display:flex;justify-content:space-between;gap:10px;border-bottom:1px dashed var(--cc-line);padding:6px 0;min-width:0}
.cc-kv dt{color:var(--cc-dim);flex:0 0 auto}
.cc-kv dd{margin:0;text-align:right;overflow-wrap:anywhere;min-width:0}
.cc-note{margin:8px 0 0;color:var(--cc-dim);font-size:12.5px;background:var(--cc-bg2);border:1px solid var(--cc-line);border-radius:9px;padding:8px 10px}
.cc-note.warn{color:#f6d38f;border-color:rgba(240,184,74,.35);background:rgba(240,184,74,.07)}
.cc-faint{color:var(--cc-faint);font-size:12px}
.cc-empty{color:var(--cc-faint);font-size:13px;margin:6px 0}
.cc-preview{color:var(--cc-dim);margin:10px 0 0}
.cc-results{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.cc-link{display:flex;justify-content:space-between;gap:12px;width:100%;text-align:left;background:var(--cc-bg2);border:1px solid var(--cc-line);color:var(--cc-text);border-radius:9px;padding:10px 12px;font:inherit;cursor:pointer}
.cc-link:hover{border-color:var(--cc-gold)}
.cc-link span{color:var(--cc-dim);font-size:12.5px}
.cc-events{margin:0;padding-left:18px;color:var(--cc-dim);font-size:12.5px;display:grid;gap:4px}
.cc-sessions{display:flex;flex-wrap:wrap;gap:10px}
.cc-session{background:var(--cc-bg2);border:1px solid var(--cc-line);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:6px;min-width:120px}
.cc-session.now{border-color:rgba(224,180,92,.4)}.cc-session.now span{color:var(--cc-dim);font-size:12px}
.cc-grid-preview{display:grid;gap:4px;width:180px;height:100px;margin:6px 0 4px;padding:4px;background:var(--cc-bg2);border:1px solid var(--cc-line);border-radius:8px}
.cc-grid-preview span{background:var(--cc-raised);border:1px solid var(--cc-line2);border-radius:4px;display:flex;align-items:center;justify-content:center;color:var(--cc-dim);font-size:11px}
.cc-grid-preview.g1{grid-template-columns:1fr}.cc-grid-preview.g2h{grid-template-columns:1fr 1fr}.cc-grid-preview.g2v{grid-template-rows:1fr 1fr}
.cc-grid-preview.g4{grid-template-columns:1fr 1fr}.cc-grid-preview.g6{grid-template-columns:repeat(3,1fr)}.cc-grid-preview.g8{grid-template-columns:repeat(4,1fr)}
.cc-embed{display:flex;flex-direction:column;gap:12px;min-width:0}
.cc-embed .pp-card{background:var(--cc-card);border:1px solid var(--cc-line);border-radius:14px}
.cc-legacy-slot{display:flex;flex-direction:column;gap:12px;min-width:0}
.cc-legacy-slot>.card,.cc-legacy-slot>section,.cc-legacy-slot>div{margin:0!important;max-width:100%;min-width:0}
.cc-legacy-slot>.card{background:var(--cc-bg2);border:1px solid var(--cc-line)}
.cc-toast{position:fixed;right:20px;bottom:20px;z-index:80;max-width:min(520px,calc(100vw - 40px));background:var(--cc-raised);border:1px solid var(--cc-line2);border-left:4px solid var(--cc-good);border-radius:12px;padding:12px 14px;display:flex;gap:10px;align-items:flex-start;box-shadow:0 12px 32px rgba(0,0,0,.45);color:var(--cc-text);font-size:13px}
.cc-toast.warn{border-left-color:var(--cc-warn)}.cc-toast.bad{border-left-color:var(--cc-bad)}
.cc-x{background:transparent;border:0;color:var(--cc-dim);cursor:pointer;padding:2px}
@media (max-width:900px){
  .cc-body{grid-template-columns:minmax(0,1fr)}
  .cc-nav{position:static;flex-direction:row;overflow-x:auto;max-height:none;border-right:0;border-bottom:1px solid var(--cc-line);padding:8px;scrollbar-width:thin}
  .cc-navbtn{width:auto;white-space:nowrap;flex:0 0 auto}
  .cc-navbtn.on{box-shadow:inset 0 -2px 0 var(--cc-gold)}
  .cc-main{padding:14px}
  .cc-top{padding:14px}
}
@media (max-width:560px){
  .cc-kv{grid-template-columns:minmax(0,1fr)}
  .cc-tiles{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
  .cc-row-ctl{width:100%}
  .cc-actions .cc-grow{display:none}
}
.cc-nowrap{white-space:nowrap}
`;
