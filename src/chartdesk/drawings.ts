/*
 * Drawings: model, validation, per instrument / timeframe storage, import and
 * export. A drawing is data only — kind, anchor points (time, price), colour,
 * width and a short plain-text label. Imported files are parsed with
 * JSON.parse and re-validated field by field; text is stripped of control
 * characters and angle brackets and is only ever drawn with canvas fillText.
 * Nothing in a drawing or an import can run code or reach the network.
 */
import type { DrawKind, Drawing, Pt, TfId } from './types.ts';
import { STORAGE_KEYS, TF_IDS } from './types.ts';

export const DRAW_KINDS: readonly DrawKind[] = ['trend', 'hline', 'vline', 'ray', 'extended', 'rect', 'circle', 'arrow', 'text', 'fibRetracement', 'fibExtension', 'fibFan', 'fibChannel', 'structure', 'liquidity'];
export const DRAW_LABEL: Readonly<Record<DrawKind, string>> = {
  trend: 'Trend line', hline: 'Horizontal line', vline: 'Vertical line', ray: 'Ray', extended: 'Extended line', rect: 'Rectangle', circle: 'Circle', arrow: 'Arrow', text: 'Text',
  fibRetracement: 'Fib retracement', fibExtension: 'Fib extension', fibFan: 'Fib fan', fibChannel: 'Fib channel', structure: 'Structure marker', liquidity: 'Liquidity marker'
};
export const DRAW_POINTS: Readonly<Record<DrawKind, number>> = {
  trend: 2, hline: 1, vline: 1, ray: 2, extended: 2, rect: 2, circle: 2, arrow: 2, text: 1,
  fibRetracement: 2, fibExtension: 3, fibFan: 2, fibChannel: 3, structure: 1, liquidity: 1
};
export const FIB_RETRACE: readonly number[] = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
export const FIB_EXTEND: readonly number[] = [0, 0.618, 1, 1.272, 1.618, 2, 2.618];
export const FIB_FAN: readonly number[] = [0.382, 0.5, 0.618];
export const FIB_CHANNEL: readonly number[] = [0, 0.618, 1, 1.618];
export const STRUCTURE_LABELS: readonly string[] = ['BOS', 'CHOCH', 'HH', 'HL', 'LH', 'LL'];
export const LIQUIDITY_LABELS: readonly string[] = ['BSL', 'SSL', 'EQH', 'EQL', 'Sweep'];

export const MAX_PER_KEY = 200;
export const MAX_KEYS = 80;
export const MAX_TEXT = 80;
export const MAX_IMPORT_BYTES = 200_000;

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const cleanText = (raw: unknown): string => String(raw ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
export const cleanColor = (raw: unknown, d = '#E0B45C'): string => (typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw) ? raw.toUpperCase() : d);
const cleanId = (raw: unknown): string => (typeof raw === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(raw) ? raw : '');

/** Validate one drawing; null when it cannot be trusted. */
export function sanitizeDrawing(raw: unknown, now: number): Drawing | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const kind = typeof r.kind === 'string' && (DRAW_KINDS as readonly string[]).includes(r.kind) ? r.kind as DrawKind : null;
  if (!kind) return null;
  const pts: Pt[] = [];
  for (const p of Array.isArray(r.pts) ? r.pts.slice(0, 3) : []) {
    const o = p && typeof p === 'object' ? p as Record<string, unknown> : {};
    const t = Number(o.t), price = Number(o.p);
    if (!fin(t) || !fin(price) || t < 0 || t > 4102444800 || Math.abs(price) > 1e9) return null;
    pts.push({ t: Math.round(t), p: price });
  }
  if (pts.length !== DRAW_POINTS[kind]) return null;
  let text = cleanText(r.text);
  if (kind === 'structure' && !STRUCTURE_LABELS.includes(text)) text = 'BOS';
  if (kind === 'liquidity' && !LIQUIDITY_LABELS.includes(text)) text = 'BSL';
  const width = fin(r.width) ? Math.min(6, Math.max(1, Math.round(r.width))) : 2;
  const id = cleanId(r.id) || newDrawingId();
  return {
    id, kind, pts, color: cleanColor(r.color), width, text, hidden: r.hidden === true, locked: r.locked === true,
    createdAt: fin(r.createdAt) ? r.createdAt : now, updatedAt: fin(r.updatedAt) ? r.updatedAt : now
  };
}

let seq = 0;
export function newDrawingId(): string { seq = (seq + 1) % 1e6; return `d${Date.now().toString(36)}${seq.toString(36)}`; }

export type DrawingDoc = { readonly v: 1; readonly byKey: Readonly<Record<string, readonly Drawing[]>> };
export const EMPTY_DRAWINGS: DrawingDoc = { v: 1, byKey: {} };

const keyOk = (k: string): boolean => /^[A-Z0-9]{2,16}\|([A-Z0-9]{2,3}|ALL)$/.test(k) && (k.endsWith('|ALL') || TF_IDS.includes(k.split('|')[1] as TfId));

/** Storage key of a chart's drawings: per instrument and timeframe, or per instrument when drawings are synced. */
export function drawingKey(symbol: string, tf: TfId, synced: boolean): string { return `${symbol}|${synced ? 'ALL' : tf}`; }

export function sanitizeDrawingDoc(raw: unknown, now: number): DrawingDoc {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  const by = r && r.byKey && typeof r.byKey === 'object' && !Array.isArray(r.byKey) ? r.byKey as Record<string, unknown> : {};
  const out: Record<string, Drawing[]> = {};
  for (const k of Object.keys(by).slice(0, MAX_KEYS)) {
    if (!keyOk(k) || k === '__proto__') continue;
    const list = Array.isArray(by[k]) ? (by[k] as unknown[]).map(d => sanitizeDrawing(d, now)).filter((d): d is Drawing => !!d) : [];
    const seen = new Set<string>();
    out[k] = list.filter(d => (seen.has(d.id) ? false : (seen.add(d.id), true))).slice(0, MAX_PER_KEY);
  }
  return { v: 1, byKey: out };
}

export function loadDrawings(storage: Pick<Storage, 'getItem'> | null, now: number): DrawingDoc {
  try { return sanitizeDrawingDoc(JSON.parse(storage?.getItem(STORAGE_KEYS.drawings) ?? 'null'), now); } catch { return EMPTY_DRAWINGS; }
}
export function saveDrawings(storage: Pick<Storage, 'setItem'> | null, doc: DrawingDoc): string | null {
  try { storage?.setItem(STORAGE_KEYS.drawings, JSON.stringify(doc)); return null; } catch (e) { return 'Drawings could not be saved in this browser (' + String((e as Error)?.message || e).slice(0, 80) + ').'; }
}

export function setList(doc: DrawingDoc, key: string, list: readonly Drawing[]): DrawingDoc {
  if (!keyOk(key)) return doc;
  const by = { ...doc.byKey } as Record<string, readonly Drawing[]>;
  if (list.length) by[key] = list.slice(0, MAX_PER_KEY); else delete by[key];
  const keys = Object.keys(by);
  if (keys.length > MAX_KEYS) delete by[keys[0] as string];
  return { v: 1, byKey: by };
}

/** Export file text for one chart's drawings (JSON, data only). */
export function exportDrawings(key: string, list: readonly Drawing[]): string {
  return JSON.stringify({ app: 'SHELRICKTECK Chart Desk', kind: 'drawings', v: 1, key, drawings: list }, null, 1);
}

/** Parse an import file; returns the validated drawings and how many entries were refused. */
export function importDrawings(text: string, now: number): { ok: true; drawings: Drawing[]; refused: number } | { ok: false; error: string } {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'The file is empty.' };
  if (text.length > MAX_IMPORT_BYTES) return { ok: false, error: 'The file is larger than 200 KB.' };
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return { ok: false, error: 'The file is not valid JSON.' }; }
  const r = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  const rows = Array.isArray(parsed) ? parsed : Array.isArray(r?.drawings) ? r?.drawings as unknown[] : null;
  if (!rows) return { ok: false, error: 'No drawings found in the file.' };
  const drawings: Drawing[] = [];
  let refused = 0;
  for (const row of rows.slice(0, MAX_PER_KEY)) {
    const d = sanitizeDrawing(row, now);
    if (d) drawings.push({ ...d, id: newDrawingId() }); else refused++;
  }
  refused += Math.max(0, rows.length - MAX_PER_KEY);
  return { ok: true, drawings, refused };
}

/** Move every anchor by (dt, dp). */
export function moveDrawing(d: Drawing, dt: number, dp: number, now: number): Drawing {
  return { ...d, pts: d.pts.map(p => ({ t: Math.round(p.t + dt), p: p.p + dp })), updatedAt: now };
}
export function setPoint(d: Drawing, i: number, pt: Pt, now: number): Drawing {
  return { ...d, pts: d.pts.map((p, k) => (k === i ? { t: Math.round(pt.t), p: pt.p } : p)), updatedAt: now };
}

/** Distance from point (x,y) to segment (a,b) in pixels. */
export function distSeg(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}
