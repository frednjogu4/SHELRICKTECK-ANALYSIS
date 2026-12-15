/* Strategy Builder styles — scoped under .sb-app. Palette from the redesign brief. */
export const STRATEGY_CSS = `
.sb-app{--sb-bg:#0A0E16;--sb-bg2:#10151F;--sb-card:#141A26;--sb-border:#1A2130;--sb-gold:#E0B45C;--sb-bull:#2ECC8F;--sb-bear:#F0616D;--sb-neutral:#8B95A7;--sb-text:#E6EAF2;--sb-warn:#E8A33D;
  background:var(--sb-bg);color:var(--sb-text);border:1px solid var(--sb-border);border-radius:14px;padding:14px;margin:0 0 18px;font-size:13px;line-height:1.45;font-variant-numeric:tabular-nums}
.sb-app *{box-sizing:border-box}
.sb-app button{font:inherit;cursor:pointer}
.sb-app :focus-visible{outline:2px solid var(--sb-gold);outline-offset:2px}
.sb-head{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;justify-content:space-between;background:var(--sb-bg2);border:1px solid var(--sb-border);border-radius:12px;padding:12px 14px}
.sb-title{font-weight:800;letter-spacing:.08em;font-size:15px;margin:0;color:var(--sb-text)}
.sb-title span{color:var(--sb-gold)}
.sb-meta{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center}
.sb-kv{display:flex;flex-direction:column;min-width:0}
.sb-kv small{color:var(--sb-neutral);font-size:10.5px;text-transform:uppercase;letter-spacing:.06em}
.sb-kv b{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:260px}
.sb-price{color:var(--sb-gold);font-size:16px}
.sb-actions{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.sb-btn{background:var(--sb-card);color:var(--sb-text);border:1px solid var(--sb-border);border-radius:8px;padding:6px 11px}
.sb-btn:hover{border-color:var(--sb-gold)}
.sb-btn[aria-pressed=true]{border-color:var(--sb-gold);color:var(--sb-gold)}
.sb-btn.primary{background:var(--sb-gold);color:#151007;border-color:var(--sb-gold);font-weight:700}
.sb-btn:disabled{opacity:.55;cursor:default}
.sb-select{background:var(--sb-card);color:var(--sb-text);border:1px solid var(--sb-border);border-radius:8px;padding:5px 8px}
.sb-note{margin:10px 0 0;padding:8px 12px;border-radius:10px;border:1px solid var(--sb-border);background:var(--sb-bg2);color:var(--sb-neutral);font-size:12px}
.sb-note.warn{border-color:#5a4521;color:#f0cf8f}
.sb-note.bad{border-color:#5a2730;color:#f6a3aa}
.sb-sample{display:inline-block;background:#3b2d10;color:var(--sb-gold);border:1px dashed var(--sb-gold);border-radius:6px;padding:1px 7px;font-weight:800;font-size:11px;letter-spacing:.06em}
.sb-tabs{display:flex;gap:4px;margin:12px 0 10px;border-bottom:1px solid var(--sb-border);flex-wrap:wrap}
.sb-tab{background:none;border:0;border-bottom:2px solid transparent;color:var(--sb-neutral);padding:7px 12px;font-weight:600}
.sb-tab[aria-selected=true]{color:var(--sb-gold);border-bottom-color:var(--sb-gold)}
.sb-grid2{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:12px}
.sb-card{background:var(--sb-card);border:1px solid var(--sb-border);border-radius:12px;padding:12px 14px;min-width:0}
.sb-card h3{margin:0 0 8px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--sb-neutral);display:flex;justify-content:space-between;gap:8px;align-items:center}
.sb-card h4{margin:10px 0 6px;font-size:12px;color:var(--sb-neutral)}
.sb-big{font-size:22px;font-weight:800;letter-spacing:.03em}
.sb-bull{color:var(--sb-bull)}.sb-bear{color:var(--sb-bear)}.sb-neu{color:var(--sb-neutral)}.sb-gold{color:var(--sb-gold)}.sb-warnc{color:var(--sb-warn)}
.sb-bar{display:flex;height:9px;border-radius:5px;overflow:hidden;background:var(--sb-bg2);margin:6px 0}
.sb-bar i{display:block;height:100%}
.sb-bar .b{background:var(--sb-bull)}.sb-bar .s{background:var(--sb-bear)}.sb-bar .n{background:#3a4354}
.sb-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px;margin-top:8px}
.sb-stat{background:var(--sb-bg2);border:1px solid var(--sb-border);border-radius:9px;padding:7px 9px}
.sb-stat small{display:block;color:var(--sb-neutral);font-size:10.5px;text-transform:uppercase;letter-spacing:.05em}
.sb-stat b{font-size:14px}
.sb-why{margin:8px 0 0;padding-left:18px;color:#c4cbd8}
.sb-why li{margin:2px 0}
.sb-tfgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px;margin-top:12px}
.sb-tf{background:var(--sb-card);border:1px solid var(--sb-border);border-radius:12px;padding:11px 12px;cursor:pointer;text-align:left;color:inherit;width:100%;display:block}
.sb-tf:hover{border-color:#2b3548}
.sb-tf[aria-pressed=true]{border-color:var(--sb-gold);box-shadow:0 0 0 1px var(--sb-gold) inset}
.sb-tfhead{display:flex;justify-content:space-between;align-items:baseline;gap:6px}
.sb-tfname{font-weight:800;font-size:15px;color:var(--sb-gold)}
.sb-role{color:var(--sb-neutral);font-size:11px;margin:1px 0 6px;min-height:30px}
.sb-rows{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;font-size:12px}
.sb-rows dt{color:var(--sb-neutral)}
.sb-rows dd{margin:0;text-align:right;overflow-wrap:anywhere;min-width:0}
.sb-pill{display:inline-block;border-radius:999px;padding:1px 8px;font-size:11px;font-weight:700;border:1px solid currentColor;white-space:nowrap}
.sb-table{width:100%;border-collapse:collapse;font-size:12px}
.sb-table th{color:var(--sb-neutral);font-weight:600;text-align:left;padding:5px 7px;border-bottom:1px solid var(--sb-border);white-space:nowrap}
.sb-table td{padding:5px 7px;border-bottom:1px solid #151b28;vertical-align:top}
.sb-table tr.sb-click{cursor:pointer}
.sb-table tr.sb-click:hover td{background:#182032}
.sb-table tr[aria-selected=true] td{background:#1d2438}
.sb-scroll{overflow-x:auto;max-width:100%}
.sb-chartbar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:8px}
.sb-chk{display:inline-flex;gap:5px;align-items:center;background:var(--sb-bg2);border:1px solid var(--sb-border);border-radius:7px;padding:3px 8px;font-size:11.5px;cursor:pointer}
.sb-chk input{accent-color:#E0B45C}
.sb-svg{width:100%;height:auto;display:block;background:var(--sb-bg2);border-radius:10px;border:1px solid var(--sb-border)}
.sb-empty{color:var(--sb-neutral);padding:14px;text-align:center;border:1px dashed var(--sb-border);border-radius:10px}
.sb-comp{display:grid;grid-template-columns:minmax(150px,1.2fr) 70px 90px minmax(0,2fr);gap:4px 10px;align-items:start;padding:6px 0;border-bottom:1px solid #151b28;font-size:12px}
.sb-comp .w{color:var(--sb-neutral)}
.sb-comp .x{color:#b9c1cf}
.sb-form{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:9px 14px}
.sb-field{display:flex;flex-direction:column;gap:3px;font-size:12px;color:var(--sb-neutral)}
.sb-field input{background:var(--sb-bg2);color:var(--sb-text);border:1px solid var(--sb-border);border-radius:7px;padding:5px 8px;font:inherit}
.sb-field input[aria-invalid=true]{border-color:var(--sb-bear)}
.sb-sum{font-size:12px;margin-top:4px}
.sb-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px}
.sb-detail{margin-top:12px;display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px}
@media (max-width:900px){.sb-grid2{grid-template-columns:1fr}.sb-comp{grid-template-columns:1fr 60px 80px}.sb-comp .x{grid-column:1/-1}}
@media (max-width:520px){.sb-app{padding:9px;border-radius:10px}.sb-tfgrid{grid-template-columns:1fr}.sb-kv b{max-width:150px}.sb-detail{grid-template-columns:1fr}}
`;
