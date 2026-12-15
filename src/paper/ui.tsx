/*
 * Small presentational helpers shared by the Manual Trading Centre and the
 * Settings & Automation Centre (paper simulation screens).
 */
import type React from 'react';
import type { CentreConfig } from './config.ts';
import { PAPER_LABEL } from './types.ts';

export const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const usd = (v: number | null | undefined, sign = false): string => (fin(v) ? `${sign && v > 0 ? '+' : v < 0 ? '−' : ''}USD ${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : 'N/A');
export const px = (v: number | null | undefined, d: number): string => (fin(v) ? v.toFixed(Math.max(0, Math.min(8, d))) : 'N/A');
export const pct = (v: number | null | undefined, d = 2): string => (fin(v) ? `${v.toFixed(d)} %` : 'N/A');
export const tone = (v: number | null | undefined): string => (!fin(v) || v === 0 ? '' : v > 0 ? 'good' : 'bad');

/** Time in the configured display zone (local device time or UTC), always labelled. */
export function when(ms: number | null | undefined, cfg: CentreConfig | null, withDate = true): string {
  if (!fin(ms) || ms <= 0) return 'N/A';
  const utc = cfg?.general.timeDisplay === 'utc';
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  const Y = utc ? d.getUTCFullYear() : d.getFullYear(), M = (utc ? d.getUTCMonth() : d.getMonth()) + 1, D = utc ? d.getUTCDate() : d.getDate();
  const h = utc ? d.getUTCHours() : d.getHours(), m = utc ? d.getUTCMinutes() : d.getMinutes(), s = utc ? d.getUTCSeconds() : d.getSeconds();
  return `${withDate ? `${Y}-${two(M)}-${two(D)} ` : ''}${two(h)}:${two(m)}:${two(s)} ${utc ? 'UTC' : 'local'}`;
}
export function ago(ms: number | null | undefined, now: number): string {
  if (!fin(ms) || ms <= 0) return 'never';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
}

export function PaperBadge({ big }: { big?: boolean }) {
  return <span className={`pp-badge${big ? ' big' : ''}`} title="Simulation only — no broker order, no real money">{big ? 'PAPER TRADING MODE' : PAPER_LABEL}</span>;
}
export function Pill({ t, children, title }: { t?: string | undefined; children: React.ReactNode; title?: string | undefined }) {
  return <span className={`pp-pill ${t ?? ''}`} title={title}>{children}</span>;
}
export const stateTone = (s: string): string => (/^(LIVE|OK|VALID|ON|CONNECTED|READY|OPEN|TARGET_REACHED)$/.test(s) ? 'good' : /^(DELAYED|STALE|PAUSED|LOADING|QUEUED|WAITING|SCANNING|EXPIRED|INSUFFICIENT)$/.test(s) ? 'warn' : /^(OFF|IDLE|CLOSED|N\/A)$/.test(s) ? '' : 'bad');

/** Download a text file (CSV / JSON exports). Data stays on this device. */
export function download(name: string, text: string, type: string): void {
  try {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch { /* downloads unavailable (e.g. tests) */ }
}

/** Simple SVG equity line (no external chart). */
export function Sparkline({ points, height = 120 }: { points: readonly { t: number; v: number }[]; height?: number }) {
  if (points.length < 2) return <div className="pp-empty">The equity curve appears after the first closed paper position.</div>;
  const W = 600, H = height;
  const t0 = (points[0] as { t: number }).t, t1 = (points[points.length - 1] as { t: number }).t;
  const vs = points.map(p => p.v), lo = Math.min(...vs), hi = Math.max(...vs), span = hi - lo || 1;
  const X = (t: number) => (t1 === t0 ? 0 : ((t - t0) / (t1 - t0)) * (W - 8) + 4);
  const Y = (v: number) => H - 6 - ((v - lo) / span) * (H - 12);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ');
  const up = (points[points.length - 1] as { v: number }).v >= (points[0] as { v: number }).v;
  return (
    <svg className="pp-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Simulated equity from USD ${lo.toFixed(2)} to USD ${hi.toFixed(2)}`}>
      <path d={d} fill="none" stroke={up ? '#3FB68B' : '#F0616D'} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export const PAPER_CSS = `
.pp-badge{display:inline-flex;align-items:center;gap:6px;padding:2px 8px;border-radius:999px;border:1px solid rgba(224,180,92,.55);background:rgba(224,180,92,.12);color:#E0B45C;font:700 10.5px/1.6 ui-monospace,Consolas,monospace;letter-spacing:.06em;white-space:nowrap}
.pp-badge.big{padding:5px 12px;font-size:12px;border-width:2px;background:rgba(224,180,92,.16)}
.pp-pill{display:inline-flex;align-items:center;padding:1px 7px;border-radius:999px;border:1px solid #2A3345;color:#9AA4B5;font:600 10.5px/1.7 ui-monospace,Consolas,monospace;white-space:nowrap}
.pp-pill.good{color:#3FB68B;border-color:rgba(63,182,139,.45)}.pp-pill.warn{color:#E0B45C;border-color:rgba(224,180,92,.45)}.pp-pill.bad{color:#F0616D;border-color:rgba(240,97,109,.45)}
.pp-empty{padding:14px;color:#8B95A7;font-size:12.5px;text-align:center}
.pp-spark{width:100%;height:120px;display:block}
.pp-card{background:#10151F;border:1px solid #1A2130;border-radius:10px;padding:12px;min-width:0}
.pp-card h3{margin:0 0 8px;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#9AA4B5;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.pp-card h3 .grow{flex:1}
.pp-kv{display:grid;grid-template-columns:auto 1fr;gap:3px 12px;font-size:12.5px}
.pp-kv dt{color:#8B95A7}.pp-kv dd{margin:0;text-align:right;font-family:ui-monospace,Consolas,monospace;overflow-wrap:anywhere}
.pp-table{width:100%;border-collapse:collapse;font-size:12px}
.pp-table th{position:sticky;top:0;background:#0C1119;text-align:left;color:#8B95A7;font-weight:600;padding:6px 8px;border-bottom:1px solid #1A2130;white-space:nowrap}
.pp-table td{padding:6px 8px;border-bottom:1px solid #151B27;vertical-align:top;font-family:ui-monospace,Consolas,monospace}
.pp-table tr.sel td{background:rgba(224,180,92,.07)}
.pp-scroll{overflow:auto;max-height:420px;border:1px solid #1A2130;border-radius:8px}
.pp-btn{appearance:none;border:1px solid #2A3345;background:#141A26;color:#E6EAF2;border-radius:7px;padding:6px 10px;font:600 12px/1.2 inherit;cursor:pointer;white-space:nowrap}
.pp-btn:hover{border-color:#E0B45C}.pp-btn:disabled{opacity:.45;cursor:not-allowed}
.pp-btn.primary{background:#E0B45C;color:#111;border-color:#E0B45C}.pp-btn.danger{border-color:rgba(240,97,109,.6);color:#F0616D}
.pp-btn.sm{padding:3px 8px;font-size:11px}.pp-btn.on{border-color:#E0B45C;color:#E0B45C;background:rgba(224,180,92,.1)}
.pp-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.pp-field{display:flex;flex-direction:column;gap:3px;font-size:11.5px;color:#8B95A7;min-width:0}
.pp-field input,.pp-field select,.pp-field textarea{background:#0C1119;border:1px solid #2A3345;color:#E6EAF2;border-radius:6px;padding:6px 8px;font:13px ui-monospace,Consolas,monospace;min-width:0;width:100%;box-sizing:border-box}
.pp-field textarea{font-family:inherit;min-height:52px;resize:vertical}
.pp-field .err{color:#F0616D}
.pp-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.pp-grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.pp-note{font-size:11.5px;color:#8B95A7;line-height:1.45}
.pp-warn{border:1px solid rgba(224,180,92,.45);background:rgba(224,180,92,.08);color:#E8D3A6;border-radius:8px;padding:8px 10px;font-size:12px}
.pp-bad{border:1px solid rgba(240,97,109,.5);background:rgba(240,97,109,.08);color:#F6B6BC;border-radius:8px;padding:8px 10px;font-size:12px}
.good{color:#3FB68B}.bad{color:#F0616D}.warn{color:#E0B45C}
.pp-flash{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:1190;max-width:min(560px,calc(100vw - 24px));padding:10px 14px;border-radius:9px;background:#10151F;border:1px solid #2A3345;color:#E6EAF2;font-size:12.5px;box-shadow:0 10px 28px rgba(0,0,0,.45)}
.pp-flash.good{border-color:rgba(63,182,139,.6)}.pp-flash.warn{border-color:rgba(224,180,92,.6)}.pp-flash.bad{border-color:rgba(240,97,109,.6)}
.pp-switch{display:inline-flex;align-items:center;gap:8px;font-size:12.5px;cursor:pointer}
.pp-switch input{width:16px;height:16px;accent-color:#E0B45C}
@media (max-width:720px){.pp-grid2,.pp-grid3{grid-template-columns:1fr}}
`;
