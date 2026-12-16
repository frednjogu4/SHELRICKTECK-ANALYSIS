/* Pro Scalper styles (SHELRICKTECK institutional palette). Scoped under .ps2. */
export const PROSCALPER_CSS = `
.ps-mode{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:0 0 12px}
.ps-mode .ps-mode-label{color:#a0a8b7;font-size:12px;margin-right:4px}
.ps-mode button{appearance:none;border:1px solid rgba(255,255,255,.12);background:#141a26;color:#f4f6fa;border-radius:8px;padding:6px 12px;font:inherit;font-size:12.5px;cursor:pointer}
.ps-mode button[aria-pressed="true"]{border-color:#e0b45c;color:#e0b45c;background:rgba(224,180,92,.08)}
.ps-mode button:focus-visible{outline:2px solid #e0b45c;outline-offset:2px}
.ps2{--bg:#0a0e16;--bg2:#10151f;--card:#141a26;--raised:#1a2130;--line:rgba(255,255,255,.07);--line2:rgba(255,255,255,.13);--gold:#e0b45c;--bull:#2ecc8f;--bear:#f0616d;--neutral:#a0a8b7;--warn:#f0b84a;--text:#f4f6fa;--dim:#a0a8b7;--faint:#6b7587;
  color:var(--text);background:var(--bg);border:1px solid var(--line);border-radius:16px;font-size:13px;line-height:1.45;min-width:0;display:flex;flex-direction:column}
.ps2 *{box-sizing:border-box}
.ps2 .mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums}
.ps2 .t-bull{color:var(--bull)}.ps2 .t-bear{color:var(--bear)}.ps2 .t-neutral{color:var(--neutral)}.ps2 .t-gold{color:var(--gold)}.ps2 .t-warn{color:var(--warn)}.ps2 .t-muted{color:var(--faint)}.ps2 .t-dim{color:var(--dim)}
.ps2 button,.ps2 select,.ps2 input{font:inherit}
.ps2 :focus-visible{outline:2px solid var(--gold);outline-offset:2px}
.ps2 .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.ps2-top{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;padding:12px 16px;background:var(--bg2);border-bottom:1px solid var(--line);border-radius:16px 16px 0 0}
.ps2-brand b{display:block;font-size:15px;letter-spacing:.2px}.ps2-brand span{color:var(--dim);font-size:11px}
.ps2-field{display:flex;flex-direction:column;gap:2px;font-size:11px;color:var(--dim)}
.ps2-field select,.ps2-input,.ps2-num select,.ps2-num input{background:var(--card);border:1px solid var(--line2);border-radius:8px;color:var(--text);padding:6px 9px;font-size:13px;min-width:0}
.ps2-price{display:flex;align-items:baseline;gap:8px}.ps2-price .big{font-size:20px;font-weight:650}
.ps2-seg{display:inline-flex;border:1px solid var(--line2);border-radius:9px;overflow:hidden;flex-wrap:wrap}
.ps2-seg button{appearance:none;border:0;border-right:1px solid var(--line);background:var(--card);color:var(--dim);padding:5px 10px;cursor:pointer;font-size:12.5px}
.ps2-seg button:last-child{border-right:0}
.ps2-seg button[aria-pressed="true"]{background:rgba(224,180,92,.12);color:var(--gold)}
.ps2-meta{display:flex;gap:12px;flex-wrap:wrap}
.ps2-meta .ps2-kv{display:flex;flex-direction:column;gap:0}
.ps2-kv{display:flex;justify-content:space-between;gap:10px;padding:3px 0;margin:0;min-width:0}
.ps2-kv dt{color:var(--dim);font-size:11.5px;white-space:nowrap}.ps2-kv dd{margin:0;text-align:right;min-width:0;overflow-wrap:anywhere}
.ps2-meta .ps2-kv dd{text-align:left;font-size:12px}
.ps2-kvs{margin:0;display:grid;grid-template-columns:1fr;gap:0 18px}.ps2-kvs.two{grid-template-columns:repeat(2,minmax(0,1fr))}
.ps2-kvs .ps2-kv{border-bottom:1px dashed var(--line)}
.ps2-status{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:650;letter-spacing:.4px;border:1px solid currentColor;border-radius:999px;padding:2px 9px}
.ps2-status i{width:7px;height:7px;border-radius:50%;background:currentColor}
.ps2-badge{display:inline-block;font-size:10.5px;font-weight:650;letter-spacing:.3px;padding:2px 7px;border-radius:6px;background:rgba(255,255,255,.05);border:1px solid var(--line2)}
.ps2-badge.t-bull{background:rgba(46,204,143,.1);border-color:rgba(46,204,143,.35)}.ps2-badge.t-bear{background:rgba(240,97,109,.1);border-color:rgba(240,97,109,.35)}.ps2-badge.t-gold{background:rgba(224,180,92,.1);border-color:rgba(224,180,92,.35)}.ps2-badge.t-warn{background:rgba(240,184,74,.1);border-color:rgba(240,184,74,.35)}
.ps2-btn{appearance:none;border:1px solid var(--gold);background:rgba(224,180,92,.1);color:var(--gold);border-radius:8px;padding:6px 12px;cursor:pointer;font-size:12.5px}
.ps2-btn.ghost{border-color:var(--line2);background:var(--card);color:var(--text)}
.ps2-btn.danger{border-color:var(--bear);background:rgba(240,97,109,.12);color:var(--bear)}
.ps2-btn:disabled{opacity:.45;cursor:not-allowed}
.ps2-note{margin:10px 16px 0;padding:8px 12px;border:1px solid rgba(224,180,92,.35);background:rgba(224,180,92,.07);border-radius:9px;font-size:12.5px}
.ps2-tabs{display:flex;gap:2px;padding:10px 16px 0;border-bottom:1px solid var(--line);overflow-x:auto}
.ps2-tabs button{appearance:none;border:0;background:transparent;color:var(--dim);padding:8px 12px;border-bottom:2px solid transparent;cursor:pointer;white-space:nowrap;font-size:13px}
.ps2-tabs button[aria-selected="true"]{color:var(--gold);border-bottom-color:var(--gold)}
.ps2-tabs .n{margin-left:6px;color:var(--faint);font-size:11px}
.ps2-body{padding:14px 16px 16px;min-width:0}
.ps2-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;min-width:0}
.ps2-grid.three{grid-template-columns:repeat(3,minmax(0,1fr))}
.ps2-wide{grid-column:1/-1;min-width:0}
.ps2-row{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center}
.ps2-sticky{position:sticky;top:0;z-index:2;background:var(--bg);padding:6px 0}
.ps2-grow{flex:1}
.ps2-card{background:var(--card);border:1px solid var(--line);border-radius:12px;min-width:0;display:flex;flex-direction:column}
.ps2-card-head{display:flex;align-items:center;gap:8px;padding:9px 12px;border-bottom:1px solid var(--line)}
.ps2-card-head h3{margin:0;font-size:13px;font-weight:650;letter-spacing:.2px}
.ps2-card-body{padding:10px 12px;min-width:0}
.ps2-card h4{margin:12px 0 4px;font-size:11.5px;color:var(--dim);text-transform:uppercase;letter-spacing:.6px}
.ps2-signal .ps2-card-body{background:linear-gradient(180deg,rgba(224,180,92,.04),transparent 60%)}
.ps2-sig-top{display:flex;align-items:center;justify-content:space-between;gap:12px}
.ps2-dir{font-size:38px;font-weight:750;letter-spacing:1px;line-height:1.1}
.ps2-dir.t-muted{font-size:24px}
.ps2-sig-conf{text-align:right}.ps2-sig-conf span{font-size:40px;font-weight:700;display:block;line-height:1}.ps2-sig-conf small{color:var(--dim)}
.ps2-headline{margin:8px 0 10px;color:var(--text);font-size:13px}
.ps2-confbar{position:relative;height:12px;border-radius:6px;background:var(--raised);overflow:hidden;margin:2px 0 10px}
.ps2-confbar .fill{height:100%;background:currentColor}.ps2-confbar i{position:absolute;top:0;bottom:0;width:1px;background:rgba(255,255,255,.25)}
.ps2-table{width:100%;border-collapse:collapse;font-size:12.5px}
.ps2-table th,.ps2-table td{text-align:left;padding:5px 7px;border-bottom:1px solid var(--line);vertical-align:top}
.ps2-table thead th{color:var(--dim);font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.4px;white-space:nowrap}
.ps2-table.compact th,.ps2-table.compact td{padding:4px 6px}
.ps2-table tr.sel{background:rgba(224,180,92,.06)}
.ps2-table tr.grp th{background:var(--raised);color:var(--gold);font-size:11px;text-transform:uppercase;letter-spacing:.5px}
.ps2-table small{display:block;color:var(--faint);font-size:10.5px}
.ps2-table.matrix th[scope=row] b{display:block}
.ps2-scroll{overflow-x:auto;min-width:0}
.ps2-small{color:var(--dim);font-size:11.5px}
.ps2-empty{color:var(--dim);padding:18px;text-align:center}
.ps2-why{margin:4px 0;padding-left:18px}.ps2-why li{margin:3px 0}
.ps2-why.bad li::marker{color:var(--bear)}.ps2-why.warn li::marker{color:var(--warn)}
.ps2-gates{list-style:none;margin:4px 0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 12px}
.ps2-gates li{font-size:12px}.ps2-gates li b{display:inline-block;width:38px;font-size:10.5px}
.ps2-gates li.ok b{color:var(--bull)}.ps2-gates li.no b{color:var(--bear)}.ps2-gates li.na b{color:var(--faint)}
.ps2-gates small{display:block;color:var(--faint);font-size:10.5px;margin-left:38px}
.ps2-chart{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:8px 10px;min-width:0}
.ps2-chart.ps2-full{position:fixed;inset:0;z-index:9999;border-radius:0;display:flex;flex-direction:column;background:var(--bg)}
.ps2-chart-bar{display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px}
.ps2-layers{display:flex;flex-wrap:wrap;gap:4px 12px;margin:8px 0 4px;font-size:12px;color:var(--dim)}
.ps2-layers label{display:inline-flex;gap:4px;align-items:center;cursor:pointer}.ps2-layers label.dis{opacity:.45;cursor:not-allowed}
.ps2-chart-legend{font-size:11.5px;color:var(--dim);margin:2px 0 4px;min-height:16px}
.ps2-chart-wrap{position:relative;height:440px;min-width:0}
.ps2-full .ps2-chart-wrap{flex:1;height:auto}
.ps2-canvas{position:absolute;left:0;top:0;display:block}.ps2-over{cursor:crosshair;touch-action:none}
.ps2-nocanvas{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}
.ps2-hint{color:var(--faint);font-size:11px;margin-top:4px}
.ps2-pressure{display:flex;height:22px;border-radius:6px;overflow:hidden;font-size:11px;font-weight:650;margin:4px 0}
.ps2-pressure .b{background:rgba(46,204,143,.25);color:var(--bull);display:flex;align-items:center;padding-left:6px}
.ps2-pressure .s{flex:1;background:rgba(240,97,109,.22);color:var(--bear);display:flex;align-items:center;justify-content:flex-end;padding-right:6px}
.ps2-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 12px}
.ps2-num{display:flex;flex-direction:column;gap:2px;font-size:11.5px;color:var(--dim);margin:3px 0}
.ps2-num small{color:var(--faint);font-size:10.5px}
.ps2-check{display:flex;gap:6px;align-items:center;font-size:12.5px;margin:5px 0;cursor:pointer}
.ps2-errs{border:1px solid rgba(240,97,109,.4);background:rgba(240,97,109,.08);border-radius:9px;padding:8px 12px;font-size:12.5px}
.ps2-errs ul{margin:4px 0 0;padding-left:18px}
.ps2-confirm{display:inline-flex;gap:8px;align-items:center;flex-wrap:wrap;color:var(--warn);font-size:12.5px}
.ps2-method{margin:0}.ps2-method div{padding:7px 0;border-bottom:1px solid var(--line)}.ps2-method dt{color:var(--gold);font-weight:650;font-size:12.5px}.ps2-method dd{margin:2px 0 0;color:var(--dim);font-size:12.5px}
.ps2-foot{padding:10px 16px 14px;color:var(--faint);font-size:11px;border-top:1px solid var(--line)}
details summary{cursor:pointer;color:var(--dim);font-size:12px;margin:6px 0}
.ps2-board-sum{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}
.ps2-chip{display:inline-flex;gap:5px;align-items:baseline;border:1px solid currentColor;border-radius:999px;padding:3px 10px;font-size:12px}
.ps2-chip b{font-size:15px}.ps2-chip.lean{border-style:dashed}
.ps2-board-tools{margin:0 0 8px}
.ps2-board th[scope=row]{white-space:nowrap}.ps2-board th[scope=row] small{white-space:normal}
.ps2-board tbody tr.ps2-click{cursor:pointer}.ps2-board tbody tr.ps2-click:hover{background:rgba(255,255,255,.03)}
.ps2-link{appearance:none;border:0;background:none;color:var(--text);font-weight:650;font-size:13px;padding:0;cursor:pointer;text-decoration:underline;text-decoration-color:rgba(255,255,255,.25)}
.ps2-dirpill{display:inline-block;font-weight:750;letter-spacing:.4px;font-size:12px;padding:3px 9px;border-radius:7px;border:1px solid var(--line2);white-space:nowrap}
.ps2-dirpill.conf.t-bull{background:var(--bull);color:#06140d;border-color:var(--bull)}.ps2-dirpill.conf.t-bear{background:var(--bear);color:#1a0508;border-color:var(--bear)}
.ps2-dirpill.lean.t-bull{background:rgba(46,204,143,.1);border:1px dashed var(--bull)}.ps2-dirpill.lean.t-bear{background:rgba(240,97,109,.1);border:1px dashed var(--bear)}
.ps2-tgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px;margin:0 0 10px}
.ps2-tcard{background:var(--raised);border:1px solid var(--line2);border-left:3px solid var(--line2);border-radius:10px;padding:10px 12px;cursor:pointer;display:flex;flex-direction:column;gap:4px;min-width:0}
.ps2-tcard:hover{border-color:var(--gold)}.ps2-tcard.sel{box-shadow:0 0 0 1px var(--gold) inset}
.ps2-tcard.t-bull{border-left-color:var(--bull)}.ps2-tcard.t-bear{border-left-color:var(--bear)}
.ps2-tcard header{display:flex;align-items:baseline;gap:6px;min-width:0}.ps2-tcard header .ps2-link{white-space:nowrap;flex:none}.ps2-tcard header .ps2-tbadge{flex:none}.ps2-tcard header small{color:var(--dim);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ps2-tbadge{font-size:10.5px;font-weight:700;letter-spacing:.4px;padding:2px 7px;border-radius:6px;border:1px solid currentColor;white-space:nowrap}
.ps2-tlabel{font-size:10.5px;letter-spacing:.6px;color:var(--dim);margin-top:4px}
.ps2-tsig{font-size:26px;font-weight:800;letter-spacing:.5px;display:flex;align-items:baseline;gap:8px}.ps2-tsig small{font-size:11.5px;font-weight:600}
.ps2-tconf{display:flex;justify-content:space-between;align-items:baseline;font-size:10.5px;letter-spacing:.6px;color:var(--dim)}.ps2-tconf b{font-size:17px;color:var(--text);letter-spacing:0}
.ps2-tbar{height:5px;border-radius:99px;background:rgba(255,255,255,.07);overflow:hidden}.ps2-tbar i{display:block;height:100%;border-radius:99px;background:var(--dim)}
.ps2-tbar i.t-bull{background:var(--bull)}.ps2-tbar i.t-bear{background:var(--bear)}.ps2-tbar i.t-neutral{background:var(--gold)}
.ps2-treason{font-size:11.5px;color:var(--dim);margin:4px 0 0;line-height:1.4;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.ps2-tcard footer{display:flex;flex-direction:column;gap:2px;font-size:11px;color:var(--dim);border-top:1px solid var(--line2);padding-top:6px;margin-top:auto}
.ps2-why-cell{font-size:11.5px;color:var(--dim);max-width:340px}
@media (max-width:1100px){.ps2-grid.three{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:820px){.ps2-grid,.ps2-grid.three{grid-template-columns:minmax(0,1fr)}.ps2-kvs.two,.ps2-gates,.ps2-form{grid-template-columns:minmax(0,1fr)}.ps2-chart-wrap{height:340px}.ps2-dir{font-size:30px}.ps2-sig-conf span{font-size:32px}}
`;
