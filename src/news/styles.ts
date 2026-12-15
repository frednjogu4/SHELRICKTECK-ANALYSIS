/*
 * News & Economic Intelligence styles. Reuses the shared Command Centre sheet
 * (.mcc-panel, badges, buttons, inputs) and adds the module's layout under
 * .nix. Palette of the brief: #0A0E16 / #10151F / #141A26, border #1A2130,
 * accent #E0B45C, positive #2ECC8F, negative #F0616D, neutral #8B95A7, text
 * #F4F6FA, secondary text #9AA4B5. No gradients; motion only for the skeleton
 * (reduced-motion respected). Below 760 px tables become cards.
 */
export const NEWS_CSS = String.raw`
#view-news.nix-host{--mcc-bg:#0A0E16;--mcc-bg2:#10151F;--mcc-card:#141A26;--mcc-line:#1A2130;--mcc-gold:#E0B45C;--mcc-bull:#2ECC8F;--mcc-bear:#F0616D;--mcc-mute:#8B95A7;--mcc-text:#F4F6FA;--mcc-text2:#9AA4B5;--mcc-amber:#F2A93B;--mcc-info:#5BA8F5}
#view-news.nix-host > .nix-legacy[hidden]{display:none!important}
.nix{gap:10px;min-width:0;overflow-wrap:anywhere}
.nix .num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.nix .t2{color:var(--mcc-text2)}
.nix a{color:var(--mcc-gold)}
.nix a:focus-visible,.nix button:focus-visible,.nix select:focus-visible,.nix input:focus-visible,.nix tr[tabindex]:focus-visible,.nix [role=tab]:focus-visible{outline:2px solid var(--mcc-gold);outline-offset:1px}
.nix select.mcc-input{padding:5px 8px}
.nix-flash{display:flex;justify-content:space-between;align-items:center;gap:10px;border:1px solid var(--mcc-line);border-left:4px solid var(--mcc-gold);background:var(--mcc-card);border-radius:8px;padding:7px 12px;font-size:12.5px}
.nix-flash.t-bad{border-left-color:var(--mcc-bear)} .nix-flash.t-good{border-left-color:var(--mcc-bull)} .nix-flash.t-warn{border-left-color:var(--mcc-amber)}
.nix-demo{border:1px solid var(--mcc-amber);background:rgba(242,169,59,.08);color:var(--mcc-amber);border-radius:8px;padding:8px 12px;font-weight:600;font-size:12.5px}
.nix-tag-demo{display:inline-block;border:1px solid var(--mcc-amber);color:var(--mcc-amber);border-radius:4px;padding:0 5px;font-size:10px;font-weight:700;letter-spacing:.05em;margin-right:6px;vertical-align:1px}

/* A. header */
.nix-header{display:grid;grid-template-columns:minmax(220px,1fr) minmax(0,2.4fr) auto;gap:10px 16px;align-items:center;background:var(--mcc-bg2);border:1px solid var(--mcc-line);border-radius:10px;padding:12px 14px}
.nix-title h1{font-size:19px;letter-spacing:.1em}
.nix-title p{margin:2px 0 0;color:var(--mcc-text2);font-size:12px}
.nix-chips{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:6px}
.nix-chip{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:7px;padding:6px 9px;min-width:0}
.nix-chip .k{display:block;font-size:10.5px;text-transform:uppercase;letter-spacing:.06em;color:var(--mcc-text2)}
.nix-chip .v{display:flex;align-items:center;gap:6px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nix-chip .s{display:block;font-size:11px;color:var(--mcc-text2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nix-actions{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;align-items:center}

/* B. summary */
.nix-summary{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px}
.nix-card{background:var(--mcc-card);border:1px solid var(--mcc-line);border-left:3px solid var(--mcc-line);border-radius:8px;padding:9px 11px;text-align:left;cursor:pointer;display:flex;flex-direction:column;gap:2px;min-width:0}
.nix-card:hover{border-color:var(--mcc-gold)}
.nix-card .k{font-size:11px;color:var(--mcc-text2);text-transform:uppercase;letter-spacing:.05em}
.nix-card .v{font-size:22px;font-weight:700}
.nix-card .n{font-size:11px;color:var(--mcc-text2)}
.nix-card.t-bad{border-left-color:var(--mcc-bear)} .nix-card.t-warn{border-left-color:var(--mcc-amber)} .nix-card.t-gold{border-left-color:var(--mcc-gold)} .nix-card.t-good{border-left-color:var(--mcc-bull)} .nix-card.t-info{border-left-color:var(--mcc-info)}

/* tabs */
.nix-tabs{display:flex;gap:2px;border-bottom:1px solid var(--mcc-line);overflow-x:auto;scrollbar-width:thin}
.nix-tabs button{background:none;border:0;border-bottom:2px solid transparent;padding:8px 12px;cursor:pointer;color:var(--mcc-text2);white-space:nowrap;font-weight:600}
.nix-tabs button[aria-selected=true]{color:var(--mcc-gold);border-bottom-color:var(--mcc-gold)}
.nix-tabs .cnt{font-size:10.5px;color:var(--mcc-mute);margin-left:5px}

/* filters */
.nix-filters{display:flex;flex-direction:column;gap:8px;margin-bottom:10px}
.nix-frow{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.nix-frow .lab{font-size:11px;color:var(--mcc-text2);text-transform:uppercase;letter-spacing:.05em;min-width:64px}
.nix-search{flex:1 1 220px;min-width:160px}
.nix-pills{display:flex;gap:4px;flex-wrap:wrap}
.nix-pill{background:var(--mcc-bg);border:1px solid var(--mcc-line);border-radius:999px;padding:3px 10px;font-size:12px;cursor:pointer;color:var(--mcc-text2)}
.nix-pill[aria-pressed=true]{border-color:var(--mcc-gold);color:var(--mcc-gold);background:rgba(224,180,92,.08)}
.nix-ftoggle{display:none}
.nix-notes{display:flex;flex-direction:column;gap:4px;margin:0 0 8px}
.nix-notes p{margin:0;font-size:11.5px;color:var(--mcc-text2)}
.nix-notes p.warn{color:var(--mcc-amber)}

/* C. calendar table */
.nix-tablewrap{overflow-x:auto;border:1px solid var(--mcc-line);border-radius:8px}
.nix-table{width:100%;border-collapse:collapse;font-size:12.5px}
.nix-table th{position:sticky;top:0;background:var(--mcc-bg2);color:var(--mcc-text2);font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.04em;text-align:left;padding:7px 8px;border-bottom:1px solid var(--mcc-line);white-space:nowrap}
.nix-table td{padding:7px 8px;border-bottom:1px solid var(--mcc-line);vertical-align:top}
.nix-table tbody tr{cursor:pointer}
.nix-table tbody tr:hover,.nix-table tbody tr.sel{background:rgba(224,180,92,.06)}
.nix-table tr.day td{background:var(--mcc-bg2);color:var(--mcc-gold);font-weight:600;font-size:11.5px;cursor:default;padding:5px 8px}
.nix-table tr.past td{opacity:.78}
.nix-table tr.now td:first-child{box-shadow:inset 3px 0 0 var(--mcc-gold)}
.nix-time b{display:block;white-space:nowrap}
.nix-time span{display:block;font-size:10.5px;color:var(--mcc-text2);white-space:nowrap}
.nix-ev{font-weight:600}
.nix-ev small{display:block;color:var(--mcc-text2);font-weight:400}
.nix-imp{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;font-weight:600;white-space:nowrap}
.nix-imp i{width:9px;height:9px;border-radius:2px;display:inline-block}
.nix-imp.High{color:var(--mcc-bear)} .nix-imp.High i{background:var(--mcc-bear)}
.nix-imp.Medium{color:var(--mcc-amber)} .nix-imp.Medium i{background:var(--mcc-amber)}
.nix-imp.Low{color:var(--mcc-mute)} .nix-imp.Low i{background:var(--mcc-mute)}
.nix-imp.Holiday{color:var(--mcc-info)} .nix-imp.Holiday i{background:var(--mcc-info)}
.nix-val.above{color:var(--mcc-bull)} .nix-val.below{color:var(--mcc-bear)}
.nix-na{color:var(--mcc-mute)}
.nix-pager{display:flex;gap:8px;align-items:center;justify-content:flex-end;margin-top:8px;font-size:12px;color:var(--mcc-text2)}
.nix-cards{display:none}

/* D. detail */
.nix-overlay{position:fixed;inset:0;background:rgba(5,8,13,.6);z-index:900;display:flex;justify-content:flex-end}
.nix-drawer{width:min(560px,100%);height:100%;overflow-y:auto;background:var(--mcc-bg2);border-left:1px solid var(--mcc-line);padding:16px;display:flex;flex-direction:column;gap:12px;color:var(--mcc-text)}
.nix-drawer h2{font-size:17px}
.nix-dl{display:grid;grid-template-columns:minmax(110px,auto) 1fr;gap:5px 12px;font-size:12.5px;margin:0}
.nix-dl dt{color:var(--mcc-text2)}
.nix-dl dd{margin:0;min-width:0}
.nix-sec{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:8px;padding:10px 12px}
.nix-sec h3{font-size:12px!important;text-transform:uppercase;letter-spacing:.06em;color:var(--mcc-text2)!important;margin:0 0 6px!important}
.nix-sec p{margin:4px 0;font-size:12.5px}
.nix-sec p + h3{margin-top:12px!important}
.nix-mini{width:100%;border-collapse:collapse;font-size:12px}
.nix-mini th,.nix-mini td{padding:4px 6px;border-bottom:1px solid var(--mcc-line);text-align:left}
.nix-mini th{color:var(--mcc-text2);font-weight:600}

/* E. news */
.nix-feed{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:8px}
.nix-art{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:6px;min-width:0}
.nix-art h3{font-size:14px!important;line-height:1.35;margin:0!important;text-transform:none!important;letter-spacing:0!important;color:var(--mcc-text)!important}
.nix-art p{margin:0;font-size:12.5px;color:var(--mcc-text2)}
.nix-art .meta{display:flex;flex-wrap:wrap;gap:4px 10px;font-size:11px;color:var(--mcc-text2)}
.nix-art .row{display:flex;flex-wrap:wrap;gap:5px;align-items:center}
.nix-art .acts{display:flex;gap:8px;margin-top:auto;flex-wrap:wrap}
.nix-ver.official{color:var(--mcc-bull)!important;border-color:rgba(46,204,143,.35)!important}
.nix-ver.reporting{color:var(--mcc-info)!important;border-color:rgba(91,168,245,.35)!important}
.nix-ver.analysis{color:var(--mcc-gold)!important;border-color:rgba(224,180,92,.4)!important}
.nix-ver.unverified{color:var(--mcc-amber)!important;border-color:rgba(242,169,59,.35)!important}

/* F / G / H grids */
.nix-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:8px}
.nix-box{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:6px;min-width:0}
.nix-box h3{font-size:14px!important;margin:0!important;text-transform:none!important;letter-spacing:0!important;color:var(--mcc-text)!important}
.nix-box .sub{font-size:11.5px;color:var(--mcc-text2)}
.nix-box ul{margin:0;padding-left:16px;font-size:12px}
.nix-box li{margin:2px 0}
.nix-kv{display:grid;grid-template-columns:auto 1fr;gap:3px 10px;font-size:12px}
.nix-kv span:nth-child(odd){color:var(--mcc-text2)}
.nix-tl{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.nix-tl-col{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:8px;padding:8px 10px;min-width:0}
.nix-tl-col h3{font-size:12px!important;text-transform:uppercase;letter-spacing:.06em;color:var(--mcc-text2)!important;margin:0 0 6px!important}
.nix-tl-item{border-left:3px solid var(--mcc-line);padding:4px 8px;margin:4px 0;cursor:pointer;background:none;border-top:0;border-right:0;border-bottom:0;text-align:left;width:100%;color:inherit;font:inherit}
.nix-tl-item.High{border-left-color:var(--mcc-bear)} .nix-tl-item.Medium{border-left-color:var(--mcc-amber)}
.nix-tl-item b{display:block;font-size:12.5px}
.nix-tl-item span{display:block;font-size:11px;color:var(--mcc-text2)}
.nix-vol{display:flex;flex-direction:column;gap:6px;margin-top:10px}
.nix-vol div{background:var(--mcc-card);border:1px solid var(--mcc-line);border-left:3px solid var(--mcc-amber);border-radius:7px;padding:7px 10px;font-size:12.5px}

/* I. history chart */
.nix-chart{width:100%;height:auto;display:block;background:var(--mcc-bg);border:1px solid var(--mcc-line);border-radius:7px}
.nix-legend{display:flex;gap:14px;font-size:11px;color:var(--mcc-text2);margin-top:4px}
.nix-legend i{display:inline-block;width:10px;height:3px;margin-right:5px;vertical-align:middle}

.nix-hist{display:grid;grid-template-columns:minmax(240px,1fr) minmax(0,2fr);gap:8px}

/* settings / alerts */
.nix-form{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px}
.nix-field{display:flex;flex-direction:column;gap:5px;font-size:12.5px}
.nix-field > span{font-size:11px;color:var(--mcc-text2);text-transform:uppercase;letter-spacing:.05em}
.nix-check{display:flex;gap:8px;align-items:center;font-size:12.5px;cursor:pointer}
.nix-check input{accent-color:var(--mcc-gold);width:15px;height:15px}
.nix-prov{width:100%;border-collapse:collapse;font-size:12px}
.nix-prov th,.nix-prov td{padding:5px 7px;border-bottom:1px solid var(--mcc-line);text-align:left;vertical-align:top}
.nix-prov th{color:var(--mcc-text2);font-weight:600}

@media (max-width:1100px){.nix-summary{grid-template-columns:repeat(3,minmax(0,1fr))}.nix-header{grid-template-columns:1fr}.nix-actions{justify-content:flex-start}.nix-tl{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:760px){
  .nix{padding:8px}
  .nix-summary{grid-template-columns:repeat(2,minmax(0,1fr))}
  .nix-card .v{font-size:19px}
  .nix-ftoggle{display:inline-flex}
  .nix-filters.collapsed .nix-frow.opt{display:none}
  .nix-tablewrap{display:none}
  .nix-cards{display:flex;flex-direction:column;gap:6px}
  .nix-ecard{background:var(--mcc-card);border:1px solid var(--mcc-line);border-left:3px solid var(--mcc-line);border-radius:8px;padding:9px 11px;text-align:left;width:100%;color:inherit;font:inherit;cursor:pointer;display:flex;flex-direction:column;gap:4px}
  .nix-ecard.High{border-left-color:var(--mcc-bear)} .nix-ecard.Medium{border-left-color:var(--mcc-amber)}
  .nix-ecard .top{display:flex;justify-content:space-between;gap:8px;font-size:12px;color:var(--mcc-text2)}
  .nix-ecard .vals{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;font-size:12px}
  .nix-ecard .vals span{color:var(--mcc-text2);font-size:10.5px;display:block}
  .nix-dayhead{color:var(--mcc-gold);font-weight:600;font-size:12px;margin-top:6px}
  .nix-feed{grid-template-columns:1fr}
  .nix-tl{grid-template-columns:1fr}
  .nix-hist{grid-template-columns:1fr}
  .nix-dl{grid-template-columns:1fr}
  .nix-dl dt{margin-top:4px}
}
@media (prefers-reduced-motion:reduce){.nix *{transition:none!important;animation:none!important}}
`;
