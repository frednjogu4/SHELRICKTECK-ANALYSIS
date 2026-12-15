/* Timeframe Strength Matrix styles: scoped to .sd .sdm, using the Sniper Entry palette variables. */
export const MATRIX_CSS = `
.sd .sd-matrix{grid-column:1/-1}
.sd .sdm{display:flex;flex-direction:column;gap:10px;min-width:0}
.sd .sdm-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:10px}
.sd .sdm-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sd .sdm-btn{background:var(--sd-gold);color:#1a1405;border:0;border-radius:8px;padding:8px 12px;font-weight:700;font-size:12.5px;cursor:pointer}
.sd .sdm-btn:disabled{opacity:.55;cursor:default}
.sd .sdm-meta{margin:0;font-size:12px;color:var(--sd-text3);overflow-wrap:anywhere}
.sd .sdm-empty{margin:0;padding:18px;border:1px dashed var(--sd-line2);border-radius:10px;color:var(--sd-text2);font-size:13px;text-align:center}
.sd .sdm-warnline{margin:0;padding:8px 10px;border-radius:8px;background:rgba(232,161,58,.08);border:1px solid rgba(232,161,58,.3);color:#F2C27A;font-size:12px;overflow-wrap:anywhere}
.sd .sdm-pill{display:inline-block;font-size:10.5px;font-weight:800;letter-spacing:.06em;border-radius:999px;padding:3px 8px;border:1px solid currentColor;white-space:nowrap;line-height:1.3}
.sd .sdm-bull,.sd .sdm-t-bull{color:var(--sd-green)}
.sd .sdm-bear,.sd .sdm-t-bear{color:var(--sd-red)}
.sd .sdm-warn,.sd .sdm-t-warn{color:var(--sd-amber)}
.sd .sdm-gold{color:var(--sd-gold)}
.sd .sdm-neu,.sd .sdm-t-neu{color:#8B95A7}
.sd .sdm-muted{color:var(--sd-text3);font-weight:500}
.sd .sdm-summary{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.sd .sdm-cell{background:var(--sd-bg2);border:1px solid var(--sd-line);border-radius:10px;padding:9px 11px;display:flex;flex-direction:column;gap:4px;min-width:0}
.sd .sdm-cell b{font-size:15px;overflow-wrap:anywhere}
.sd .sdm-wide{grid-column:span 2}
.sd .sdm-full{grid-column:1/-1}
.sd .sdm-posture{grid-column:span 2}
.sd .sdm-nowrap{white-space:nowrap}
.sd .sdm-cell .sdm-pill{align-self:flex-start}
.sd .sdm-break small,.sd .sdm-data small{display:block;margin-top:3px;white-space:nowrap}
.sd .sdm-k{font-size:10px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--sd-text3)}
.sd .sdm-big{font-size:20px!important;letter-spacing:.02em}
.sd .sdm-why{margin:2px 0 0;padding-left:18px;font-size:12px;color:var(--sd-text2)}
.sd .sdm-bar{display:flex;height:7px;border-radius:999px;overflow:hidden;background:var(--sd-elev);min-width:70px}
.sd .sdm-bar i{display:block;height:100%}
.sd .sdm-bar .b{background:var(--sd-green)}
.sd .sdm-bar .n{background:#3A4356}
.sd .sdm-bar .s{background:var(--sd-red)}
.sd .sdm-bar-na{background:repeating-linear-gradient(45deg,var(--sd-elev) 0 6px,transparent 6px 12px)}
.sd .sdm-scroll{overflow-x:auto;border:1px solid var(--sd-line);border-radius:10px;max-width:100%}
.sd .sdm-table{width:100%;border-collapse:collapse;font-size:12.5px;min-width:900px}
.sd .sdm-table th,.sd .sdm-table td{padding:8px 8px;border-bottom:1px solid var(--sd-line);text-align:left;vertical-align:middle}
.sd .sdm-table thead th{font-size:10px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--sd-text3);background:var(--sd-bg2);white-space:nowrap}
.sd .sdm-table tbody tr[data-sdm-row]:hover{background:rgba(224,180,92,.05)}
.sd .sdm-table tr.sdm-open{background:rgba(224,180,92,.07)}
.sd .sdm-tf{background:var(--sd-elev);color:var(--sd-gold);border:1px solid var(--sd-line2);border-radius:7px;padding:4px 9px;font-weight:800;font-size:12.5px;cursor:pointer;min-width:46px}
.sd .sdm-tf[aria-expanded="true"]{border-color:var(--sd-gold)}
.sd .sdm-w{display:block;margin-top:3px;font-size:10.5px;color:var(--sd-text3)}
.sd .sdm-barcell{min-width:100px}
.sd .sdm-table .sdm-pill{letter-spacing:.03em;padding:3px 6px}
.sd .sdm-cov small{display:block;margin-top:3px;white-space:nowrap}
.sd .sdm-barcell small{display:block;margin-top:4px}
.sd .sdm-reasonrow td{font-size:11.5px;color:var(--sd-text3);padding-top:0}
.sd .sdm-detailrow td{background:var(--sd-bg2)}
.sd .sdm-detail{display:flex;flex-direction:column;gap:6px;font-size:12.5px;color:var(--sd-text2)}
.sd .sdm-detail p{margin:0;overflow-wrap:anywhere}
.sd .sdm-comp{width:100%;border-collapse:collapse;font-size:12px}
.sd .sdm-comp caption{text-align:left;color:var(--sd-text3);font-size:11.5px;padding-bottom:4px}
.sd .sdm-comp th,.sd .sdm-comp td{padding:6px 8px;border-bottom:1px solid var(--sd-line);text-align:left;vertical-align:top}
.sd .sdm-comp small{color:var(--sd-text3)}
.sd .sdm-foot{margin:0;font-size:11.5px;color:var(--sd-text3);line-height:1.5}
.sd .sdm-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.sd .sdm-scroll:focus-visible,.sd .sdm-tf:focus-visible,.sd .sdm-btn:focus-visible{outline:2px solid var(--sd-gold);outline-offset:2px}
@media (max-width:900px){.sd .sdm-summary{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:520px){.sd .sdm-summary{gap:6px}.sd .sdm-wide,.sd .sdm-posture{grid-column:1/-1}.sd .sdm-cell{padding:8px 9px}.sd .sdm-cell b{font-size:14px}.sd .sdm-big{font-size:17px!important}}
`;
