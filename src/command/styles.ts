/*
 * Market Command Centre styles (scoped to .mcc). Palette of the brief:
 * backgrounds #0A0E16 / #10151F / #141A26, borders #1A2130, gold #E0B45C,
 * bullish #2ECC8F, bearish #F0616D, neutral #8B95A7, text #FFFFFF.
 * No gradients; motion only for the loading skeleton and respects
 * prefers-reduced-motion.
 */
export const COMMAND_CSS = String.raw`
#view-overview.mcc-host,#view-health.mcc-host{--mcc-bg:#0A0E16;--mcc-bg2:#10151F;--mcc-card:#141A26;--mcc-line:#1A2130;--mcc-gold:#E0B45C;--mcc-bull:#2ECC8F;--mcc-bear:#F0616D;--mcc-mute:#8B95A7;--mcc-text:#FFFFFF;--mcc-amber:#F2A93B;--mcc-info:#5BA8F5}
.mcc{color:var(--mcc-text);background:var(--mcc-bg);font-size:13px;line-height:1.4;display:flex;flex-direction:column;gap:12px;padding:12px;border-radius:10px;font-variant-numeric:tabular-nums}
.mcc *{box-sizing:border-box}
.mcc h1,.mcc h2,.mcc h3{margin:0;color:var(--mcc-text);font-weight:600}
.mcc button{font:inherit;color:inherit}
.mcc .sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.mcc .up{color:var(--mcc-bull)} .mcc .down{color:var(--mcc-bear)}
.mcc-mute{color:var(--mcc-mute)}
.mcc-note{color:var(--mcc-mute);font-size:11.5px;margin:8px 0 0}
.mcc-note.wide{grid-column:1/-1}
.mcc-h3{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--mcc-mute)!important;margin:12px 0 6px!important}
.mcc-row{display:flex;gap:8px;flex-wrap:wrap}

/* header */
.mcc-header{display:grid;grid-template-columns:minmax(260px,1.2fr) auto minmax(0,2.4fr) auto;gap:12px 18px;align-items:center;background:var(--mcc-bg2);border:1px solid var(--mcc-line);border-radius:10px;padding:14px 16px}
.mcc-eyebrow{font-size:10.5px;letter-spacing:.14em;color:var(--mcc-gold);font-weight:600}
.mcc-title h1{font-size:20px;letter-spacing:.08em;margin-top:2px}
.mcc-subtitle{margin:2px 0 0;color:var(--mcc-mute);font-size:12px}
.mcc-clock{display:flex;flex-direction:column;border-left:1px solid var(--mcc-line);padding-left:14px}
.mcc-clock b{font-size:20px;letter-spacing:.04em}
.mcc-clock span{color:var(--mcc-mute);font-size:11px}
.mcc-chips{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
.mcc-chip{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:7px;padding:5px 8px;min-width:0}
.mcc-chip-k{display:block;font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--mcc-mute)}
.mcc-chip-v{display:flex;align-items:center;gap:6px;font-weight:600;line-height:1.25;overflow-wrap:anywhere}
.mcc-actions{display:flex;flex-direction:column;gap:6px}
.mcc-dot{display:inline-block;width:8px;height:8px;border-radius:50%;flex:none;background:var(--mcc-mute)}
.mcc-dot.t-good{background:var(--mcc-bull)} .mcc-dot.t-bad{background:var(--mcc-bear)} .mcc-dot.t-warn{background:var(--mcc-amber)} .mcc-dot.t-gold{background:var(--mcc-gold)} .mcc-dot.t-info{background:var(--mcc-info)}

/* buttons, inputs */
.mcc-btn{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:7px;padding:7px 14px;cursor:pointer;font-weight:600;white-space:nowrap}
.mcc-btn:hover{border-color:var(--mcc-gold)}
.mcc-btn.primary{background:var(--mcc-gold);color:#0A0E16;border-color:var(--mcc-gold)}
.mcc-btn.primary:hover{filter:brightness(1.08)}
.mcc-btn.sm{padding:4px 10px;font-size:12px}
.mcc-btn:disabled{opacity:.55;cursor:default}
.mcc-btn:focus-visible,.mcc-link:focus-visible,.mcc-seg button:focus-visible,.mcc-kpi:focus-visible,.mcc-cell:focus-visible,.mcc-nav-link:focus-visible,.mcc-star:focus-visible,.mcc-chart-plot:focus-visible{outline:2px solid var(--mcc-gold);outline-offset:1px}
.mcc-link{background:none;border:0;padding:0;color:var(--mcc-gold);cursor:pointer;text-align:left}
.mcc-link:hover{text-decoration:underline}
.mcc-input{background:var(--mcc-bg);border:1px solid var(--mcc-line);border-radius:7px;color:var(--mcc-text);padding:6px 9px;font:inherit;min-width:0}
.mcc-seg{display:inline-flex;border:1px solid var(--mcc-line);border-radius:7px;overflow:hidden;flex-wrap:wrap}
.mcc-seg button{background:var(--mcc-bg);border:0;border-right:1px solid var(--mcc-line);padding:5px 9px;cursor:pointer;color:var(--mcc-mute);font-size:12px}
.mcc-seg button:last-child{border-right:0}
.mcc-seg button.on{background:var(--mcc-card);color:var(--mcc-gold);font-weight:600}
.mcc-seg button:disabled{opacity:.5;cursor:default}

/* badges */
.mcc-badge{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--mcc-line);border-radius:5px;padding:1px 7px;font-size:11px;font-weight:600;white-space:nowrap;color:var(--mcc-mute)}
.mcc-badge.t-good{color:var(--mcc-bull);border-color:rgba(46,204,143,.35);background:rgba(46,204,143,.08)}
.mcc-badge.t-bad{color:var(--mcc-bear);border-color:rgba(240,97,109,.35);background:rgba(240,97,109,.08)}
.mcc-badge.t-warn{color:var(--mcc-amber);border-color:rgba(242,169,59,.35);background:rgba(242,169,59,.08)}
.mcc-badge.t-gold{color:var(--mcc-gold);border-color:rgba(224,180,92,.4)}
.mcc-badge.t-info{color:var(--mcc-info);border-color:rgba(91,168,245,.35)}

/* KPI tiles */
.mcc-kpis{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px}
.mcc-kpi{display:flex;flex-direction:column;gap:2px;text-align:left;background:var(--mcc-card);border:1px solid var(--mcc-line);border-left:3px solid var(--mcc-mute);border-radius:9px;padding:10px 12px;cursor:pointer;min-width:0}
.mcc-kpi:hover{border-color:var(--mcc-gold)}
.mcc-kpi.t-good{border-left-color:var(--mcc-bull)} .mcc-kpi.t-bad{border-left-color:var(--mcc-bear)} .mcc-kpi.t-warn{border-left-color:var(--mcc-amber)} .mcc-kpi.t-gold{border-left-color:var(--mcc-gold)}
.mcc-kpi-label{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--mcc-mute)}
.mcc-kpi-row{display:flex;align-items:baseline;gap:8px}
.mcc-kpi-value{font-size:24px;font-weight:700}
.mcc-kpi-delta{font-size:11.5px;color:var(--mcc-mute)} .mcc-kpi-delta.up{color:var(--mcc-bull)} .mcc-kpi-delta.down{color:var(--mcc-bear)}
.mcc-kpi-pct{font-size:12px;color:var(--mcc-text);opacity:.85;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mcc-kpi-note{font-size:11px;color:var(--mcc-mute);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

/* panels and layout */
.mcc-panel{background:var(--mcc-bg2);border:1px solid var(--mcc-line);border-radius:10px;min-width:0;display:flex;flex-direction:column}
.mcc-panel-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;padding:10px 14px;border-bottom:1px solid var(--mcc-line)}
.mcc-panel-head h2{font-size:13px;text-transform:uppercase;letter-spacing:.07em}
.mcc-sub{color:var(--mcc-mute);font-size:11.5px;margin-top:2px}
.mcc-panel-body{padding:12px 14px;min-width:0;flex:1}
.mcc-stamp{font-size:11px;color:var(--mcc-mute)}
.mcc-grid-main{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1.25fr);gap:12px}
.mcc-grid-2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.mcc-empty{display:flex;flex-direction:column;gap:4px;align-items:flex-start;padding:16px;color:var(--mcc-mute);background:var(--mcc-card);border:1px dashed var(--mcc-line);border-radius:8px}
.mcc-empty b{color:var(--mcc-text)}
.mcc-skel{display:flex;flex-direction:column;gap:8px;padding:6px 0}
.mcc-skel i{display:block;height:12px;border-radius:4px;background:var(--mcc-card);animation:mcc-pulse 1.4s ease-in-out infinite}
.mcc-skel i:nth-child(2n){width:80%} .mcc-skel i:nth-child(3n){width:60%}
@keyframes mcc-pulse{50%{opacity:.45}}
@media (prefers-reduced-motion:reduce){.mcc-skel i{animation:none}}

/* tables */
.mcc-table-wrap{overflow:auto;max-width:100%}
.mcc-table{width:100%;border-collapse:collapse;font-size:12.5px}
.mcc-table th,.mcc-table td{padding:6px 7px;border-bottom:1px solid var(--mcc-line);text-align:left;vertical-align:middle;white-space:nowrap}
.mcc-table thead th{font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;color:var(--mcc-mute);font-weight:600;position:sticky;top:0;background:var(--mcc-bg2);z-index:1}
.mcc-table .c-num{text-align:right}
.mcc-table tbody tr:hover{background:var(--mcc-card)}
.mcc-table tr.grp th{background:var(--mcc-bg);color:var(--mcc-gold);font-size:10.5px;letter-spacing:.1em;text-transform:uppercase;padding:5px 7px}
.mcc-table tr.sel{background:rgba(224,180,92,.07);box-shadow:inset 3px 0 0 var(--mcc-gold)}
.mcc-table tr.nodata{opacity:.6}
.mcc-table .c-sym b{display:block} .mcc-table .c-sym small,.mcc-table th small,.mcc-table td small{display:block;color:var(--mcc-mute);font-weight:400;font-size:10.5px}
.mcc-table .stale{color:var(--mcc-mute)}
.mcc-table .c-rsi.hot{color:var(--mcc-bear)} .mcc-table .c-rsi.cold{color:var(--mcc-bull)}
.mcc-watch .mcc-table tbody tr{cursor:pointer}
.mcc-watch .mcc-table-wrap{max-height:620px}
.mcc-watch-tools{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px}
.mcc-watch-tools input[type=search]{flex:1 1 140px}
.mcc-star{background:none;border:0;cursor:pointer;color:var(--mcc-mute);font-size:15px;padding:0 2px}
.mcc-star.on{color:var(--mcc-gold)}

/* chart */
.mcc-chart-stats{display:flex;flex-wrap:wrap;gap:4px 14px}
.mcc-chart-stats b{color:var(--mcc-text)}
.mcc-chart-bar{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px}
.mcc-chart-toggles{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px}
.mcc-chart-toggles label{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--mcc-line);border-radius:5px;padding:2px 7px;font-size:11px;color:var(--mcc-mute);cursor:pointer}
.mcc-chart-toggles label.on{color:var(--mcc-text);border-color:rgba(224,180,92,.45)}
.mcc-chart-toggles input{accent-color:#E0B45C;margin:0}
.mcc-ohlc{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:11.5px;color:var(--mcc-mute);min-height:18px}
.mcc-ohlc b{color:var(--mcc-text)} .mcc-ohlc .k-e20{color:#E0B45C} .mcc-ohlc .k-e50{color:#5BA8F5} .mcc-ohlc .k-e200{color:#B58CF0}
.mcc-chart-plot{background:var(--mcc-bg);border:1px solid var(--mcc-line);border-radius:8px;margin-top:4px;min-height:240px;touch-action:pan-y}
.mcc-chart-svg{display:block;cursor:crosshair;user-select:none}
.mcc-axis{font-size:10px;fill:#8B95A7;font-family:inherit}
.mcc-axis.live{fill:#0A0E16;font-weight:700}
.mcc-chart-foot{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 12px;font-size:11px;color:var(--mcc-mute);margin-top:6px}

/* briefing */
.mcc-brief-top{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-bottom:10px}
.mcc-brief-top>div{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:8px;padding:7px 9px;display:flex;flex-direction:column;gap:3px}
.mcc-brief .k{display:block;font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;color:var(--mcc-mute)}
.mcc-brief-key{background:var(--mcc-card);border-left:3px solid var(--mcc-gold);padding:8px 10px;border-radius:6px;margin:0 0 10px}
.mcc-brief-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 14px}
.mcc-brief-block h3{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--mcc-gold);margin:6px 0 3px}
.mcc-brief-block ul{margin:0;padding-left:16px} .mcc-brief-block li{margin:2px 0} .mcc-brief-block li .mcc-link{font:inherit;line-height:inherit;vertical-align:top} .mcc-brief-block p{margin:0}
.mcc-brief-risk{margin-top:10px;border:1px solid rgba(240,97,109,.35);background:rgba(240,97,109,.06);border-radius:8px;padding:8px 10px}
.mcc-brief-risk b{color:var(--mcc-bear)} .mcc-brief-risk ul{margin:4px 0 0;padding-left:16px}

/* sentiment */
.mcc-senti-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px}
.mcc-senti{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:9px;padding:10px;display:flex;flex-direction:column;gap:8px;min-width:0}
.mcc-senti header{display:flex;justify-content:space-between;align-items:center;gap:6px}
.mcc-senti h3{font-size:13px}
.mcc-senti-bar{display:flex;height:7px;border-radius:4px;overflow:hidden;background:var(--mcc-bg)}
.mcc-senti-bar .b{background:var(--mcc-bull)} .mcc-senti-bar .n{background:#3A4456} .mcc-senti-bar .s{background:var(--mcc-bear)}
.mcc-senti dl,.mcc-session dl,.mcc-opp-grid{margin:0;display:grid;grid-template-columns:1fr 1fr;gap:4px 8px}
.mcc-senti dl div,.mcc-session dl div,.mcc-opp-grid div{min-width:0}
.mcc-senti dt,.mcc-session dt,.mcc-opp-grid dt{font-size:10px;text-transform:uppercase;letter-spacing:.05em;color:var(--mcc-mute)}
.mcc-senti dd,.mcc-session dd,.mcc-opp-grid dd{margin:0;font-weight:600;font-size:12px;overflow-wrap:anywhere}
.mcc-senti footer,.mcc-session footer{font-size:10.5px;color:var(--mcc-mute)}

/* opportunities */
.mcc-opps{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px}
.mcc-opp{background:var(--mcc-card);border:1px solid var(--mcc-line);border-left:3px solid var(--mcc-mute);border-radius:9px;padding:10px;display:flex;flex-direction:column;gap:8px}
.mcc-opp.buy{border-left-color:var(--mcc-bull)} .mcc-opp.sell{border-left-color:var(--mcc-bear)}
.mcc-opp header{display:flex;align-items:center;gap:8px} .mcc-opp .sym{font-weight:700;font-size:14px}
.mcc-opp-why{margin:0;font-size:12px;color:var(--mcc-mute)}
.mcc-opp footer{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:10.5px}
.mcc-noopp{display:flex;flex-direction:column;gap:6px;align-items:flex-start;padding:18px;border:1px dashed var(--mcc-line);border-radius:9px;background:var(--mcc-card)}
.mcc-noopp b{color:var(--mcc-gold);letter-spacing:.08em}
.mcc-noopp span,.mcc-noopp details{color:var(--mcc-mute);font-size:12px}
.mcc-noopp ul,.mcc-opps details ul{margin:4px 0 0;padding-left:16px}

/* matrix */
.mcc-mtable,.mcc-dtable,.mcc-rtable{width:100%;border-collapse:collapse;font-size:12.5px}
.mcc-mtable th,.mcc-mtable td{padding:4px;border-bottom:1px solid var(--mcc-line);text-align:center}
.mcc-mtable th[scope=row]{text-align:left}
.mcc-mtable thead th{font-size:10.5px;color:var(--mcc-mute);font-weight:600}
.mcc-mtable tr.sel{background:rgba(224,180,92,.06)}
.mcc-mtable td.al{font-size:11.5px;color:var(--mcc-mute);white-space:nowrap}
.mcc-mtable td.al.up{color:var(--mcc-bull)} .mcc-mtable td.al.down{color:var(--mcc-bear)}
.mcc-cell{display:inline-flex;align-items:center;justify-content:center;width:34px;height:24px;border-radius:5px;border:1px solid var(--mcc-line);background:var(--mcc-bg);cursor:pointer;font-weight:700;font-size:12px;color:var(--mcc-mute)}
i.mcc-cell{width:12px;height:12px;cursor:default;vertical-align:-2px;margin-right:4px}
.mcc-cell.bull{background:rgba(46,204,143,.18);border-color:rgba(46,204,143,.5);color:var(--mcc-bull)}
.mcc-cell.bear{background:rgba(240,97,109,.18);border-color:rgba(240,97,109,.5);color:var(--mcc-bear)}
.mcc-cell.stale{opacity:.55;border-style:dashed}
.mcc-cell.neutral{background:rgba(139,149,167,.14);border-color:rgba(139,149,167,.4);color:var(--mcc-mute)}
.mcc-cell.conflict{background:rgba(242,169,59,.16);border-color:rgba(242,169,59,.5);color:var(--mcc-amber)}
.mcc-legend{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:11px;color:var(--mcc-mute);margin-top:8px}
.mcc-mdetail{margin-top:10px;background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:8px;padding:8px 10px}
.mcc-mdetail header{display:flex;gap:10px;align-items:center;margin-bottom:6px} .mcc-mdetail header button:last-child{margin-left:auto}
.mcc-dtable th,.mcc-dtable td{padding:4px 6px;border-bottom:1px solid var(--mcc-line);text-align:left;white-space:nowrap;font-size:12px}
.mcc-dtable thead th{font-size:10.5px;color:var(--mcc-mute)}

/* risk */
.mcc-risk-head{display:flex;justify-content:space-between;align-items:baseline;gap:10px;background:var(--mcc-card);border:1px solid var(--mcc-line);border-left:4px solid var(--mcc-mute);border-radius:8px;padding:10px 12px;margin-bottom:8px}
.mcc-risk-head b{font-size:17px;letter-spacing:.06em}
.mcc-risk-head span{color:var(--mcc-mute);font-size:12px}
.mcc-risk-head.t-good{border-left-color:var(--mcc-bull)} .mcc-risk-head.t-good b{color:var(--mcc-bull)}
.mcc-risk-head.t-warn{border-left-color:var(--mcc-amber)} .mcc-risk-head.t-warn b{color:var(--mcc-amber)}
.mcc-risk-head.t-bad{border-left-color:var(--mcc-bear)} .mcc-risk-head.t-bad b{color:var(--mcc-bear)}
.mcc-rtable th,.mcc-rtable td{padding:5px 6px;border-bottom:1px solid var(--mcc-line);text-align:left;font-size:12px;vertical-align:top}
.mcc-rtable th{font-weight:600;white-space:nowrap;cursor:help} .mcc-rtable td{color:var(--mcc-mute)}
.mcc-rtable td.pts{text-align:right;font-weight:700;white-space:nowrap}
.mcc-rtable tr.hit td.pts{color:var(--mcc-amber)} .mcc-rtable tr.hit td{color:var(--mcc-text)}
.mcc details summary{cursor:pointer;color:var(--mcc-gold)}
.mcc details ul{margin:4px 0 0;padding-left:16px}

/* calendar and news */
.mcc-cal-tools{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px}
.mcc-caltable td,.mcc-caltable th{white-space:normal}
.mcc-caltable .c-time{white-space:nowrap} .mcc-caltable .c-time b{display:block}
.mcc-caltable .c-cur small{display:block;color:var(--mcc-mute);font-size:11px} .mcc-caltable .c-rel{min-width:104px;max-width:150px} .mcc-caltable .c-rel small{color:var(--mcc-mute);font-size:11px;line-height:1.35}
.mcc-caltable tr.ph-past{opacity:.55} .mcc-caltable tr.ph-aside{background:rgba(240,97,109,.06)}
.mcc-soon{color:var(--mcc-amber)!important}
.mcc-cal .mcc-table-wrap{max-height:340px}
.mcc-news{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.mcc-news li{border-bottom:1px solid var(--mcc-line);padding-bottom:6px}
.mcc-news a{color:var(--mcc-text);text-decoration:none} .mcc-news a:hover{color:var(--mcc-gold)}
.mcc-news small{display:block;color:var(--mcc-mute);font-size:11px}

/* sessions */
.mcc-sessions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.mcc-session{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:9px;padding:10px;display:flex;flex-direction:column;gap:8px}
.mcc-session.open{border-color:rgba(46,204,143,.4)}
.mcc-session header{display:flex;justify-content:space-between;align-items:center}
.mcc-count{color:var(--mcc-gold)}

/* health */
.mcc-htable td,.mcc-htable th{white-space:normal}
.mcc-htable th[scope=row]{min-width:180px}
.mcc-hstate{display:inline-flex;align-items:center;gap:6px;font-weight:600;white-space:nowrap}
.mcc-hstate.t-good{color:var(--mcc-bull)} .mcc-hstate.t-bad{color:var(--mcc-bear)} .mcc-hstate.t-warn{color:var(--mcc-amber)} .mcc-hstate.t-muted{color:var(--mcc-mute)}
.mcc-htable .c-err{color:var(--mcc-mute);font-size:11.5px;max-width:280px}

/* health summary on the Command Centre */
.mcc-hsum{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between}
.mcc-hsum-list{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:4px 18px;flex:1 1 420px}
.mcc-hsum-list li{display:flex;justify-content:space-between;gap:10px;padding:5px 0;border-bottom:1px solid var(--mcc-line);min-width:0}
.mcc-hsum-list li>span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mcc-page-head{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between}

/* quick nav */
.mcc-nav{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px}
.mcc-nav-link{display:flex;flex-direction:column;gap:2px;text-align:left;background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:8px;padding:9px 11px;cursor:pointer}
.mcc-nav-link:hover{border-color:var(--mcc-gold)} .mcc-nav-link b{color:var(--mcc-text)} .mcc-nav-link span{color:var(--mcc-mute);font-size:11px}

/* adopted legacy blocks (portfolio, best pick, provider) */
.mcc-legacy-block{margin-top:10px;font-size:12px}
.mcc-adopt .kpi{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:8px}
.mcc-adopt .grid.c4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}

/* settings dialog */
.mcc-modal{position:fixed;inset:0;background:rgba(5,8,13,.72);display:flex;align-items:center;justify-content:center;z-index:200;padding:16px}
.mcc-dialog{background:var(--mcc-bg2,#10151F);border:1px solid var(--mcc-line,#1A2130);border-radius:12px;padding:16px;max-width:520px;width:100%;max-height:90vh;overflow:auto;color:#fff}
.mcc-dialog header{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}
.mcc-dialog h2{font-size:15px;margin:0}

/* Main operating evidence (separate from the generic release policy) */
.mcc-operating{background:var(--mcc-bg2);border:1px solid rgba(224,180,92,.4);border-radius:12px;padding:16px;min-width:0;scroll-margin-top:88px}
.mcc-op-head{display:flex;justify-content:space-between;gap:16px;align-items:center;margin-bottom:14px}
.mcc-op-kicker{display:flex;gap:6px;align-items:center;color:var(--mcc-gold);font-size:10px;font-weight:700;letter-spacing:.13em}
.mcc-op-kicker i{width:6px;height:6px;border-radius:50%;background:var(--mcc-gold)}
.mcc-op-head h2{font-size:22px;letter-spacing:-.02em;margin-top:3px}
.mcc-op-head p{color:var(--mcc-mute);margin:4px 0 0;font-size:12px}
.mcc-op-head p strong{color:var(--mcc-gold)}
.mcc-op-head-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end}
.mcc-op-main{color:var(--mcc-gold)!important;border-color:rgba(224,180,92,.45)}
.mcc-op-stop{color:var(--mcc-bear)!important;border-color:rgba(240,97,109,.45)}
.mcc-op-stop:hover{border-color:var(--mcc-bear)}
.mcc-op-badge{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--mcc-line);border-radius:4px;padding:3px 6px;font-size:9px;font-weight:700;letter-spacing:.04em;white-space:nowrap;color:var(--mcc-mute);line-height:1.15}
.mcc-op-badge.tone-good{color:var(--mcc-bull);border-color:rgba(46,204,143,.35);background:rgba(46,204,143,.08)}
.mcc-op-badge.tone-bad{color:var(--mcc-bear);border-color:rgba(240,97,109,.4);background:rgba(240,97,109,.08)}
.mcc-op-badge.tone-warn{color:var(--mcc-gold);border-color:rgba(224,180,92,.35);background:rgba(224,180,92,.07)}
.mcc-op-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.mcc-op-state{min-width:0;border:1px solid var(--mcc-line);border-radius:7px;padding:8px 9px;background:var(--mcc-card)}
.mcc-op-state>div{display:flex;gap:5px;align-items:center;justify-content:space-between;min-width:0}
.mcc-op-state>div>span:first-child{font-size:11px;color:var(--mcc-text);font-weight:600}
.mcc-op-state small,.mcc-op-features small,.mcc-op-models small{display:block;color:var(--mcc-mute);font-size:9px;line-height:1.3;margin-top:3px;overflow-wrap:anywhere}
.mcc-op-details{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:15px;margin-top:13px}
.mcc-op-details h3{font-size:11px;margin-bottom:6px;text-transform:uppercase;letter-spacing:.07em}
.mcc-op-diagnostic{margin:4px 0}.mcc-op-diagnostic small{display:block;color:var(--mcc-mute);font-size:9px;line-height:1.3;margin:2px 0;overflow-wrap:anywhere}
.mcc-op-binding{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px;color:var(--mcc-mute);font-size:11px}.mcc-op-binding label{display:flex;align-items:center;gap:6px}
.mcc-op-features{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 8px}
.mcc-op-features>div,.mcc-op-models>div{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 5px;align-items:center;padding:3px 0;border-bottom:1px solid var(--mcc-line);font-size:11px;min-width:0}
.mcc-op-features small,.mcc-op-models small{grid-column:1/-1;margin:0}
.mcc-op-models>div{grid-template-columns:minmax(0,1fr) auto}
.mcc-op-note{color:var(--mcc-mute);font-size:10px;margin:3px 0}
.mcc-op-error{margin:0 0 10px;padding:7px 9px;border:1px solid rgba(240,97,109,.4);border-radius:6px;background:rgba(240,97,109,.08);color:var(--mcc-bear);font-size:11px}
.mcc-op-failures{list-style:none;padding:0;margin:6px 0 0;color:var(--mcc-bear);font-size:10px}
.mcc-op-failures li{margin:3px 0;overflow-wrap:anywhere}
.mcc-op-footer{display:flex;gap:6px 14px;flex-wrap:wrap;border-top:1px solid var(--mcc-line);margin-top:11px;padding-top:7px;color:var(--mcc-mute);font-size:10px}
@media (max-width:1199px){.mcc-op-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:720px){.mcc-operating{padding:12px}.mcc-op-details{grid-template-columns:1fr}.mcc-op-head h2{font-size:20px}}
@media (max-width:420px){.mcc-operating{padding:10px}.mcc-op-head{gap:8px;align-items:flex-start}.mcc-op-head h2{font-size:18px}.mcc-op-grid,.mcc-op-features{grid-template-columns:1fr}}

/* Market Execution / status and integrity (inline; no trading controls) */
.mcc-execution{background:var(--mcc-bg2);border:1px solid var(--mcc-line);border-radius:12px;padding:16px;min-width:0;scroll-margin-top:88px}
.mcc-execution:focus{outline:2px solid var(--mcc-gold);outline-offset:2px}
.mcc-execution-head{display:flex;justify-content:space-between;gap:16px;align-items:center;margin-bottom:14px}
.mcc-execution-kicker{display:flex;align-items:center;gap:6px;color:var(--mcc-gold);font-size:10px;font-weight:700;letter-spacing:.14em}
.mcc-execution-kicker>span{width:6px;height:6px;border-radius:50%;background:var(--mcc-gold)}
.mcc-execution-head h2{margin-top:3px;font-size:22px;line-height:1.15;letter-spacing:-.02em}
.mcc-execution-head p{margin:4px 0 0;color:var(--mcc-mute);font-size:12px}
.mcc-execution-mode{display:flex;flex-direction:column;align-items:flex-end;gap:4px;white-space:nowrap}
.mcc-execution-mode>span{font-size:9px;letter-spacing:.08em;color:var(--mcc-mute)}
.mcc-execution-mode strong{display:flex;align-items:center;gap:6px;color:var(--mcc-gold);background:rgba(224,180,92,.08);border:1px solid rgba(224,180,92,.35);border-radius:6px;padding:4px 8px;font-size:11px;letter-spacing:.04em}
.mcc-execution-mode svg{width:15px;height:15px}
.mcc-mode-pill .mcc-mode-active{font-style:normal;font-size:8px;font-weight:800;letter-spacing:.06em;background:var(--mcc-bull);color:#08130d;border-radius:3px;padding:1px 4px}
.mcc-mode-pill.state-unverified{color:var(--mcc-mute);border-color:var(--mcc-line);background:var(--mcc-bg)}
.mcc-mode-pill.state-error{color:var(--mcc-bear);border-color:rgba(240,97,109,.45);background:rgba(240,97,109,.08)}
.mcc-summary{display:flex;gap:10px;align-items:center;border:1px solid var(--mcc-line);border-left:3px solid var(--mcc-gold);background:var(--mcc-bg);border-radius:8px;padding:8px 12px;margin-bottom:10px;color:var(--mcc-gold)}
.mcc-summary.tone-good{border-left-color:var(--mcc-bull);color:var(--mcc-bull)}
.mcc-summary.tone-bad{border-left-color:var(--mcc-bear);color:var(--mcc-bear)}
.mcc-summary-dot{width:8px;height:8px;border-radius:50%;background:currentColor;flex:none}
.mcc-summary-text{min-width:0}
.mcc-summary-text strong{color:var(--mcc-text);font-size:12px;line-height:1.35}
.mcc-summary-text p{color:var(--mcc-mute);font-size:10.5px;line-height:1.35;margin:2px 0 0}
.mcc-summary-chip{margin-left:auto;flex:none;font-size:9px;font-weight:700;letter-spacing:.05em;color:var(--mcc-gold);border:1px solid rgba(224,180,92,.35);background:rgba(224,180,92,.07);border-radius:4px;padding:3px 7px;white-space:nowrap}
@media (max-width:640px){.mcc-summary-chip{margin-left:0}}
.mcc-integrity-card[data-state=error]{border-color:rgba(240,97,109,.45)}
.mcc-integrity-card[data-state=degraded]{border-color:rgba(224,180,92,.4)}
.mcc-integrity-card[data-state=unavailable]{border-color:rgba(240,97,109,.3)}
.mcc-row-detail{display:block;color:var(--mcc-mute);font-size:9.5px;line-height:1.3;margin-top:3px;text-align:right;overflow-wrap:anywhere}
.mcc-integrity-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.mcc-integrity-card{display:flex;flex-direction:column;min-width:0;background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:8px;padding:10px 12px;gap:8px}
.mcc-integrity-card header{display:grid;grid-template-columns:24px minmax(0,1fr) auto;gap:5px;align-items:center;min-width:0;min-height:30px}
.mcc-integrity-icon{display:grid;place-items:center;width:24px;height:24px;border-radius:6px;background:rgba(224,180,92,.08);color:var(--mcc-gold)}
.mcc-integrity-icon svg{width:15px;height:15px}
.mcc-integrity-card h3{font-size:12px;line-height:1.2;white-space:normal}
.mcc-integrity-card dl,.mcc-integrity-card dd,.mcc-integrity-diagnostics dl,.mcc-integrity-diagnostics dd,.mcc-integrity-permissions dl,.mcc-integrity-permissions dd,.mcc-integrity-legend dl,.mcc-integrity-legend dd{margin:0}
.mcc-integrity-card dl{display:grid;gap:5px}
.mcc-integrity-row{display:flex;justify-content:space-between;gap:5px;align-items:center;min-width:0}
.mcc-integrity-row dt{color:var(--mcc-mute);font-size:11px;min-width:0}
.mcc-integrity-row dd{font-size:10px;text-align:right;min-width:0;overflow-wrap:anywhere}
.mcc-integrity-card p{color:var(--mcc-mute);font-size:10.5px;line-height:1.35;margin:0;min-height:28px;overflow-wrap:anywhere}
.mcc-integrity-badge{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--mcc-line);border-radius:4px;padding:2px 4px;color:var(--mcc-mute);font-size:9px;font-weight:700;letter-spacing:.025em;white-space:nowrap;line-height:1.15}
.mcc-integrity-badge i{width:5px;height:5px;border-radius:50%;background:currentColor;flex:none}
.mcc-integrity-badge.state-verified{color:var(--mcc-bull);border-color:rgba(46,204,143,.28);background:rgba(46,204,143,.07)}
.mcc-integrity-badge.state-available,.mcc-integrity-badge.state-degraded{color:var(--mcc-gold);border-color:rgba(224,180,92,.3);background:rgba(224,180,92,.06)}
.mcc-integrity-badge.state-error{color:var(--mcc-bear);border-color:rgba(240,97,109,.35);background:rgba(240,97,109,.08)}
.mcc-integrity-badge.state-disabled{color:var(--mcc-mute);background:var(--mcc-bg)}
.mcc-integrity-permissions{margin-top:12px;padding:9px 10px;background:var(--mcc-bg);border:1px solid var(--mcc-line);border-radius:8px}
.mcc-integrity-permission-title{display:flex;justify-content:space-between;gap:8px;align-items:center;margin-bottom:7px}
.mcc-integrity-permission-title h3,.mcc-integrity-diagnostics h3{color:var(--mcc-text);font-size:11px;font-weight:650}
.mcc-integrity-permission-title>span{font-size:10px;color:var(--mcc-mute)}
.mcc-integrity-permissions dl{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px 10px}
.mcc-integrity-permissions dl>div{display:flex;justify-content:space-between;gap:4px;align-items:center;min-width:0}
.mcc-integrity-permissions dt{color:var(--mcc-mute);font-size:10px}
.mcc-integrity-diagnostics{margin-top:12px}
.mcc-integrity-diagnostics dl{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px 10px;margin-top:6px}
.mcc-integrity-diagnostics dl>div{min-width:0;padding-right:8px;border-right:1px solid var(--mcc-line)}
.mcc-integrity-diagnostics dl>div:nth-child(4n){padding-right:0;border:0}
.mcc-integrity-diagnostics dl>div:last-child{padding-right:0;border:0}
.mcc-integrity-diagnostics dt{color:var(--mcc-mute);font-size:10px;margin-bottom:3px;line-height:1.2}
.mcc-integrity-diagnostics dd{font-size:11px;overflow-wrap:anywhere;min-width:0}
.mcc-integrity-diagnostics dd small{display:block;color:var(--mcc-mute);font-size:9px;margin-top:2px}
.mcc-integrity-diagnostics code,.mcc-integrity-build code{font:10px ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--mcc-text);overflow-wrap:anywhere}
.mcc-integrity-unknown{color:var(--mcc-mute);font-size:10px}
.mcc-integrity-build{color:var(--mcc-mute);font-size:10px;margin:7px 0 0;overflow-wrap:anywhere}
.mcc-integrity-build code{color:var(--mcc-mute)}
.mcc-integrity-legend{display:flex;gap:10px;margin-top:10px;padding-top:8px;border-top:1px solid var(--mcc-line);align-items:flex-start}
.mcc-integrity-legend>span{color:var(--mcc-mute);font-size:10px;white-space:nowrap;padding-top:1px}
.mcc-integrity-legend dl{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:5px 8px;width:100%}
.mcc-integrity-legend dt{font-size:9px;font-weight:700;letter-spacing:.02em;color:var(--mcc-mute);white-space:nowrap}
.mcc-integrity-legend dt.state-verified{color:var(--mcc-bull)}.mcc-integrity-legend dt.state-available,.mcc-integrity-legend dt.state-degraded{color:var(--mcc-gold)}.mcc-integrity-legend dt.state-error{color:var(--mcc-bear)}
.mcc-integrity-legend dd{font-size:10px;color:var(--mcc-mute);line-height:1.2}
.mcc-integrity-extra{margin-top:8px;font-size:11px}
.mcc-integrity-details>summary{color:var(--mcc-gold);cursor:pointer}
.mcc-integrity-details .mcc-hsum{margin-top:8px}
.mcc-integrity-details .mcc-legacy-block{margin-top:8px}
@media (max-width:1199px){.mcc-integrity-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.mcc-integrity-permissions dl{grid-template-columns:repeat(3,minmax(0,1fr))}.mcc-integrity-diagnostics dl{grid-template-columns:repeat(3,minmax(0,1fr))}.mcc-integrity-diagnostics dl>div:nth-child(3n){padding-right:0;border:0}.mcc-integrity-legend dl{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media (max-width:720px){.mcc-execution{padding:12px;scroll-margin-top:150px}.mcc-execution-head h2{font-size:20px}.mcc-integrity-permissions dl{grid-template-columns:repeat(2,minmax(0,1fr))}.mcc-integrity-diagnostics dl{grid-template-columns:repeat(2,minmax(0,1fr))}.mcc-integrity-diagnostics dl>div:nth-child(3n){padding-right:8px;border-right:1px solid var(--mcc-line)}.mcc-integrity-diagnostics dl>div:nth-child(2n){padding-right:0;border:0}.mcc-integrity-legend dl{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (max-width:640px){.mcc-integrity-grid{grid-template-columns:1fr}.mcc-integrity-card{padding:10px}.mcc-integrity-card p{min-height:0}.mcc-integrity-legend dl{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:420px){.mcc-execution{padding:10px}.mcc-execution-head{gap:8px}.mcc-execution-head h2{font-size:18px}.mcc-execution-head p{font-size:11px}.mcc-execution-mode>span{font-size:8px}.mcc-execution-mode strong{font-size:10px;padding:4px 6px}.mcc-integrity-permission-title{align-items:flex-start;flex-direction:column;gap:2px}.mcc-integrity-permissions dl{grid-template-columns:1fr}.mcc-integrity-diagnostics dl{grid-template-columns:1fr}.mcc-integrity-diagnostics dl>div{padding:0 0 6px!important;border:0!important;border-bottom:1px solid var(--mcc-line)!important}.mcc-integrity-diagnostics dl>div:last-child{padding-bottom:0!important;border:0!important}.mcc-integrity-legend{gap:7px}.mcc-integrity-legend>span{font-size:9px}}

/* responsive */
@media (max-width:1560px){.mcc-header{grid-template-columns:minmax(240px,1fr) auto auto}.mcc-chips{grid-column:1/-1;grid-row:2;grid-template-columns:repeat(6,minmax(0,1fr))}.mcc-actions{flex-direction:row}.mcc-senti-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (max-width:1180px){.mcc-grid-main{grid-template-columns:1fr}.mcc-kpis{grid-template-columns:repeat(3,minmax(0,1fr))}.mcc-watch .mcc-table-wrap{max-height:none}}
@media (max-width:960px){.mcc-grid-2{grid-template-columns:1fr}.mcc-chips{grid-template-columns:repeat(3,minmax(0,1fr))}.mcc-header{grid-template-columns:1fr auto}.mcc-clock{border-left:0;padding-left:0}.mcc-actions{grid-column:1/-1;grid-row:auto}.mcc-adopt .grid.c4{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:720px){.mcc{padding:8px;gap:10px}.mcc-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.mcc-senti-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.mcc-brief-top{grid-template-columns:repeat(2,minmax(0,1fr))}.mcc-brief-grid{grid-template-columns:1fr}.mcc-sessions{grid-template-columns:1fr}
  .mcc-table .c-bid,.mcc-table .c-ask,.mcc-table .c-act,.mcc-caltable .c-country,.mcc-caltable .c-rel{display:none}
  .mcc-panel-head{flex-wrap:wrap}.mcc-panel-titles{flex:1 1 100%;min-width:0}
  .mcc-header{grid-template-columns:1fr}.mcc-chips{grid-template-columns:repeat(2,minmax(0,1fr))}.mcc-title h1{font-size:17px}.mcc-panel-body{padding:10px}}
@media (max-width:420px){.mcc-senti-grid{grid-template-columns:1fr}.mcc-table .c-rsi{display:none}.mcc-kpi-value{font-size:20px}}

/* Professional MCC hierarchy: compact overview, chart-first workspace, progressive disclosure. */
.mcc{gap:14px;padding:16px;max-width:100%;background:var(--mcc-bg)}
.mcc-header{grid-template-columns:minmax(250px,1.15fr) auto minmax(260px,1.7fr) auto;gap:12px 16px;padding:16px 18px;border-radius:12px}
.mcc-title h1{font-size:19px;letter-spacing:.055em}
.mcc-subtitle{font-size:11.5px}
.mcc-chips{grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
.mcc-chip{padding:6px 9px;border-radius:8px}
.mcc-chip-k{font-size:9px;letter-spacing:.075em}
.mcc-chip-v{font-size:11.5px}
.mcc-kpis{grid-template-columns:repeat(5,minmax(0,1fr));gap:9px}
.mcc-kpi{padding:11px 12px;border-radius:10px;gap:3px}
.mcc-kpi-label{font-size:10px;letter-spacing:.065em}
.mcc-kpi-value{font-size:22px}
.mcc-kpi-pct,.mcc-kpi-note{font-size:10.5px}
.mcc-grid-main{grid-template-columns:minmax(0,1.35fr) minmax(340px,.85fr);align-items:stretch;gap:14px}
.mcc-grid-main>.area-chart{grid-column:1;grid-row:1}
.mcc-grid-main>.area-watch{grid-column:2;grid-row:1}
.mcc-grid-2{gap:14px}
.mcc-panel{border-radius:11px;overflow:hidden}
.mcc-panel-head{padding:12px 15px;align-items:center}
.mcc-panel-head h2{font-size:12px;letter-spacing:.065em}
.mcc-panel-body{padding:13px 15px}
.mcc-watch .mcc-table-wrap{max-height:560px}
.mcc-table th,.mcc-table td{padding:7px 8px}
.mcc-chart-plot{min-height:300px}
.mcc-accordion{border:1px solid var(--mcc-line);border-radius:11px;background:var(--mcc-bg2);overflow:hidden}
.mcc-accordion>summary{list-style:none;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 16px;cursor:pointer;user-select:none}
.mcc-accordion>summary::-webkit-details-marker{display:none}
.mcc-accordion>summary:after{content:"+";color:var(--mcc-gold);font-size:20px;font-weight:400;line-height:1;margin-left:8px}
.mcc-accordion[open]>summary:after{content:"−"}
.mcc-accordion>summary>span:first-child{display:flex;flex-direction:column;gap:2px;min-width:0}
.mcc-accordion>summary b{font-size:12px;font-weight:650;letter-spacing:.035em;color:var(--mcc-text)}
.mcc-accordion>summary small{font-size:11px;color:var(--mcc-mute);font-weight:400}
.mcc-accordion-hint{font-size:9px;text-transform:uppercase;letter-spacing:.1em;color:var(--mcc-gold);border:1px solid rgba(224,180,92,.25);border-radius:5px;padding:3px 7px;white-space:nowrap}
.mcc-accordion-content{display:flex;flex-direction:column;gap:13px;padding:0 13px 14px;border-top:1px solid var(--mcc-line)}
.mcc-accordion-content>.mcc-grid-2{padding-top:13px}
.mcc-system-content{padding-top:13px}
.mcc-system-accordion{margin-top:2px}
.mcc-accordion:focus-within>summary{outline:2px solid rgba(224,180,92,.55);outline-offset:-2px}
.mcc-accordion>summary:hover{background:rgba(255,255,255,.018)}
.mcc-accordion .mcc-panel{min-width:0}
.mcc-execution,.mcc-operating{border-radius:10px}
.mcc-modal{z-index:10000}
@media(max-width:1180px){
  .mcc-header{grid-template-columns:minmax(220px,1fr) auto}
  .mcc-chips{grid-column:1/-1;grid-row:2;grid-template-columns:repeat(3,minmax(0,1fr))}
  .mcc-actions{grid-column:2;grid-row:1}
  .mcc-clock{grid-column:1;grid-row:2}
  .mcc-grid-main{grid-template-columns:minmax(0,1fr)}
  .mcc-grid-main>.area-chart,.mcc-grid-main>.area-watch{grid-column:1;grid-row:auto}
  .mcc-grid-main>.area-chart{order:0}
  .mcc-grid-main>.area-watch{order:1}
}
@media(max-width:760px){
  .mcc{padding:9px;gap:10px}
  .mcc-header{grid-template-columns:minmax(0,1fr) auto;padding:12px;gap:10px}
  .mcc-title h1{font-size:16px}
  .mcc-clock{grid-column:1/-1;grid-row:2;border-left:0;border-top:1px solid var(--mcc-line);padding:8px 0 0;flex-direction:row;align-items:baseline;gap:9px}
  .mcc-clock b{font-size:17px}
  .mcc-chips{grid-column:1/-1;grid-row:3;grid-template-columns:repeat(2,minmax(0,1fr))}
  .mcc-actions{grid-column:2;grid-row:1;flex-direction:row}
  .mcc-actions .mcc-btn{padding:6px 9px}
  .mcc-kpis{grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
  .mcc-kpi{padding:9px}
  .mcc-kpi-value{font-size:20px}
  .mcc-grid-2{grid-template-columns:minmax(0,1fr)}
  .mcc-brief-top{grid-template-columns:repeat(2,minmax(0,1fr))}
  .mcc-senti-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .mcc-accordion>summary{padding:11px 12px}
  .mcc-accordion-content{padding:0 9px 10px}
}
@media(max-width:420px){
  .mcc-title h1{font-size:14px}
  .mcc-eyebrow{font-size:9px}
  .mcc-chips{grid-template-columns:minmax(0,1fr)}
  .mcc-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}
  .mcc-accordion-hint{display:none}
}
`;
