/*
 * Sniper Alert Centre styles. Reuses the shared Command Centre sheet (.mcc-*)
 * and the News module layout classes (.nix-*), and adds the alert-specific
 * pieces under .sac. Palette of the brief: #0A0E16 / #10151F / #141A26, border
 * #1A2130, gold #E0B45C, positive #2ECC8F, negative #F0616D, warning #F0B45C,
 * neutral #8B95A7, text #F4F6FA, secondary text #9AA4B5. Compact; motion only
 * for the skeleton (reduced-motion respected). Below 760 px tables become cards.
 */
export const ALERTS_CSS = String.raw`
#view-sniper.sac-host{--mcc-bg:#0A0E16;--mcc-bg2:#10151F;--mcc-card:#141A26;--mcc-line:#1A2130;--mcc-gold:#E0B45C;--mcc-bull:#2ECC8F;--mcc-bear:#F0616D;--mcc-mute:#8B95A7;--mcc-text:#F4F6FA;--mcc-text2:#9AA4B5;--mcc-amber:#F0B45C;--mcc-info:#5BA8F5}
#view-sniper.sac-host > .view-head{display:none}
.sac{margin-bottom:14px}
.sac .nix-chip .v{white-space:normal;overflow-wrap:break-word;line-height:1.25;font-size:12.5px}
.sac .nix-chip .s{white-space:normal;line-height:1.3}
.sac .sac-sample{color:var(--mcc-amber);font-weight:700;font-size:11px;letter-spacing:.04em;white-space:nowrap}
.sac .sac-dir{min-width:40px;text-align:center}
.sac .mcc-badge.sac-st-EXPIRED,.sac .mcc-badge.sac-st-ARCHIVED,.sac .mcc-badge.sac-st-RESOLVED{text-decoration:none;opacity:.85}
.sac .sac-st-INVALIDATED{font-weight:700}
.sac-banner{border:1px solid var(--mcc-line);border-left:4px solid var(--mcc-amber);background:var(--mcc-card);border-radius:8px;padding:7px 12px;font-size:12.5px;display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.sac-banner.t-bad{border-left-color:var(--mcc-bear)} .sac-banner.t-info{border-left-color:var(--mcc-info)}
.sac-notice{font-size:11.5px;color:var(--mcc-text2);margin:0}

/* C. priority + engines */
.sac-top{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(280px,1fr);gap:8px}
.sac-prio{background:var(--mcc-card);border:1px solid var(--mcc-line);border-left:4px solid var(--mcc-line);border-radius:10px;padding:12px 14px;display:flex;flex-direction:column;gap:8px;min-width:0}
.sac-prio.c-buy{border-left-color:var(--mcc-bull)} .sac-prio.c-sell{border-left-color:var(--mcc-bear)} .sac-prio.c-wait{border-left-color:var(--mcc-gold)}
.sac-prio.c-invalidated{border-left-color:var(--mcc-bear)} .sac-prio.c-expired{border-left-color:var(--mcc-mute)} .sac-prio.c-warning{border-left-color:var(--mcc-amber)}
.sac-prio .head{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.sac-prio .inst{font-size:20px;font-weight:700;letter-spacing:.02em}
.sac-prio .cls{font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
.sac-prio .cls.c-buy{color:var(--mcc-bull)} .sac-prio .cls.c-sell{color:var(--mcc-bear)} .sac-prio .cls.c-invalidated{color:var(--mcc-bear)} .sac-prio .cls.c-expired{color:var(--mcc-mute)} .sac-prio .cls.c-wait{color:var(--mcc-gold)} .sac-prio .cls.c-warning{color:var(--mcc-amber)}
.sac-prio .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:6px 12px;font-size:12.5px}
.sac-prio .grid span{display:block;font-size:10.5px;color:var(--mcc-text2);text-transform:uppercase;letter-spacing:.05em}
.sac-prio .why{font-size:12.5px;margin:0}
.sac-prio .acts{display:flex;gap:6px;flex-wrap:wrap}
.sac-levels{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
.sac-levels div{background:var(--mcc-bg2);border:1px solid var(--mcc-line);border-radius:6px;padding:5px 8px;font-size:12px}
.sac-levels span{display:block;font-size:10px;color:var(--mcc-text2);text-transform:uppercase;letter-spacing:.05em}
.sac-engines{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:6px;min-width:0}
.sac-engines h3{font-size:12px!important;text-transform:uppercase;letter-spacing:.06em;color:var(--mcc-text2)!important;margin:0!important}
.sac-eng{display:grid;grid-template-columns:auto 1fr;gap:2px 8px;align-items:start;font-size:12px;border-top:1px solid var(--mcc-line);padding-top:6px}
.sac-eng:first-of-type{border-top:0;padding-top:0}
.sac-eng b{display:flex;gap:6px;align-items:center}
.sac-eng small{grid-column:2;color:var(--mcc-text2);font-size:11px}

/* D. feed */
.sac-feed td.sac-msg{max-width:360px}
.sac-feed td.sac-msg small{display:block;color:var(--mcc-text2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sac-feed tr.unseen td:first-child{box-shadow:inset 3px 0 0 var(--mcc-gold)}
.sac-feed tr.ended td{opacity:.72}
.sac-feed tr.ended td:nth-child(7){opacity:1}
.sac-ecard.unseen{border-left-color:var(--mcc-gold)!important}
.sac-ecard.ended{opacity:.75}

/* E. detail */
.sac-factors td:nth-child(2){font-variant-numeric:tabular-nums}
.sac-res{font-weight:700;font-size:11px;letter-spacing:.04em;white-space:nowrap}
.sac-res.pass{color:var(--mcc-bull)} .sac-res.fail{color:var(--mcc-bear)} .sac-res.unavailable{color:var(--mcc-mute)} .sac-res.info{color:var(--mcc-info)}
.sac-tl{list-style:none;margin:0;padding:0;border-left:2px solid var(--mcc-line)}
.sac-tl li{position:relative;padding:3px 0 8px 14px;font-size:12px}
.sac-tl li::before{content:"";position:absolute;left:-6px;top:7px;width:10px;height:10px;border-radius:50%;background:var(--mcc-bg2);border:2px solid var(--mcc-mute)}
.sac-tl li.t-good::before{border-color:var(--mcc-bull)} .sac-tl li.t-bad::before{border-color:var(--mcc-bear)} .sac-tl li.t-gold::before{border-color:var(--mcc-gold)} .sac-tl li.t-warn::before{border-color:var(--mcc-amber)} .sac-tl li.t-info::before{border-color:var(--mcc-info)}
.sac-tl li b{font-size:12.5px}
.sac-tl li .m{color:var(--mcc-text2);font-size:11px}
.sac-tl li p{margin:2px 0 0}

/* G. notifications / I. analytics */
.sac-metrics{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:6px}
.sac-metric{background:var(--mcc-card);border:1px solid var(--mcc-line);border-radius:8px;padding:8px 10px}
.sac-metric span{display:block;font-size:10.5px;color:var(--mcc-text2);text-transform:uppercase;letter-spacing:.05em}
.sac-metric b{font-size:18px}
.sac-metric small{display:block;font-size:11px;color:var(--mcc-text2)}
.sac-bars{display:flex;align-items:flex-end;gap:3px;height:70px;border-bottom:1px solid var(--mcc-line);padding-top:6px}
.sac-bars i{flex:1 1 0;background:var(--mcc-gold);opacity:.75;min-height:1px;border-radius:2px 2px 0 0}
.sac-legacy{margin-top:4px}
.sac-legacy > summary{cursor:pointer;color:var(--mcc-text2);font-size:12.5px;padding:6px 0}

@media (max-width:1100px){.sac-top{grid-template-columns:1fr}}
@media (max-width:760px){.sac-levels{grid-template-columns:repeat(2,minmax(0,1fr))}.sac-prio .inst{font-size:18px}}
`;
