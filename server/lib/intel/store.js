/* ================================================================
 * Market Intelligence — scan & history store (ANALYSIS ONLY)
 *
 * A NEW, separate database file (default server/data/intel.sqlite). It never
 * opens, migrates or rewrites any existing store. Tables are created with
 * IF NOT EXISTS (additive only).
 *
 *   intel_scans    one row per scan; slot = floor(start / interval) so a scan of
 *                  the same slot is never processed twice, also across restarts
 *   intel_results  one row per (scan, instrument) — UNIQUE, no duplicates
 *   intel_outcomes later price outcome of a result, for research only
 *
 * createMemoryIntelStore() implements the same interface for tests and for
 * runtimes without node:sqlite.
 * ================================================================ */

import { mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { invalidCandleReason } from '../signalcontract.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS intel_scans (
  id TEXT PRIMARY KEY, slot INTEGER NOT NULL, trigger TEXT NOT NULL, started_at INTEGER NOT NULL,
  finished_at INTEGER, status TEXT NOT NULL, stats_json TEXT);
CREATE INDEX IF NOT EXISTS intel_scans_slot ON intel_scans(slot, status);
CREATE TABLE IF NOT EXISTS intel_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT, scan_id TEXT NOT NULL, symbol TEXT NOT NULL, timeframe TEXT NOT NULL,
  classification TEXT NOT NULL, evidence_score REAL, confidence REAL, coverage REAL, reasons_json TEXT NOT NULL,
  analysed_at INTEGER NOT NULL, last_closed_time INTEGER, price REAL, previous_classification TEXT, record_json TEXT NOT NULL,
  UNIQUE(scan_id, symbol, timeframe));
CREATE INDEX IF NOT EXISTS intel_results_symbol ON intel_results(symbol, analysed_at);
CREATE TABLE IF NOT EXISTS intel_outcomes (
  result_id INTEGER PRIMARY KEY, horizon_bars INTEGER NOT NULL, horizon_sec INTEGER NOT NULL,
  exit_time INTEGER NOT NULL, exit_close REAL NOT NULL, return_pct REAL NOT NULL, evaluated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS intel_outcome_diagnostics (
  result_id INTEGER PRIMARY KEY, diagnostics_json TEXT NOT NULL);
`;

const summary = (row) => row && ({
  id: row.id, scanId: row.scan_id, symbol: row.symbol, timeframe: row.timeframe, classification: row.classification,
  signalClassification: (() => { const reasons = JSON.parse(row.reasons_json || '[]'); if (reasons.some(invalidCandleReason)) return 'INVALID_DATA'; if (reasons.includes('DATA_STALE')) return 'STALE'; try { return JSON.parse(row.record_json || '{}').signalClassification || ({ BULLISH: 'BUY', BEARISH: 'SELL', NEUTRAL: 'WAIT' }[row.classification] || row.classification); } catch { return row.classification; } })(),
  evidenceScore: row.evidence_score, confidence: row.confidence, coverage: row.coverage, reasons: JSON.parse(row.reasons_json || '[]'),
  analysedAt: row.analysed_at, lastClosedTime: row.last_closed_time, price: row.price, previousClassification: row.previous_classification,
  outcome: row.return_pct == null ? null : { horizonBars: row.horizon_bars, exitTime: row.exit_time, exitClose: row.exit_close, returnPct: row.return_pct, ...(() => { try { return JSON.parse(row.diagnostics_json || '{}'); } catch { return {}; } })() }
});

function resultRow(scanId, r, previous) {
  const primary = (r.timeframes || []).find((t) => t.timeframe === r.analysisTimeframe);
  return {
    scan_id: scanId, symbol: r.symbol, timeframe: r.analysisTimeframe, classification: r.classification,
    evidence_score: r.evidenceScore ?? null, confidence: r.confidence ?? null, coverage: r.coverage ?? null,
    reasons_json: JSON.stringify(r.reasons || []), analysed_at: Date.parse(r.analysedAt), last_closed_time: primary && primary.lastClosedTime || null,
    price: primary && primary.indicators ? primary.indicators.price : null, previous_classification: previous || null,
    /* The stored record drops the bulky per-timeframe indicator dumps; the matrix, components and explanation stay. */
    record_json: JSON.stringify({ ...r, timeframes: (r.timeframes || []).map((t) => ({ timeframe: t.timeframe, status: t.status, signalClassification: t.signalClassification, reason: t.reason, bars: t.bars, lastClosedTime: t.lastClosedTime, source: t.source, quality: t.quality })) })
  };
}

export function openIntelStore(path) {
  const DatabaseSync = process.getBuiltinModule?.('node:sqlite')?.DatabaseSync;
  if (!DatabaseSync) throw new Error('INTEL_SQLITE_UNAVAILABLE');
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try { chmodSync(path, 0o600); } catch { /* Windows: ACLs apply */ }
  db.exec('PRAGMA journal_mode=WAL;');
  db.exec(SCHEMA);
  const q = (sql) => db.prepare(sql);
  return {
    kind: 'sqlite',
    recoverAbandoned(nowMs) {
      return Number(q("UPDATE intel_scans SET status='ABANDONED', finished_at=? WHERE status='RUNNING'").run(nowMs).changes || 0);
    },
    slotCompleted(slot) { return !!q("SELECT 1 FROM intel_scans WHERE slot=? AND status='COMPLETED' LIMIT 1").get(slot); },
    beginScan({ id, slot, trigger, startedAt }) { q("INSERT INTO intel_scans(id,slot,trigger,started_at,status) VALUES(?,?,?,?,'RUNNING')").run(id, slot, trigger, startedAt); },
    finishScan(id, { status, finishedAt, stats }) { q('UPDATE intel_scans SET status=?, finished_at=?, stats_json=? WHERE id=?').run(status, finishedAt, JSON.stringify(stats || {}), id); },
    lastScans(limit = 10) {
      return q('SELECT * FROM intel_scans ORDER BY started_at DESC LIMIT ?').all(limit).map((r) => ({ id: r.id, slot: r.slot, trigger: r.trigger, startedAt: r.started_at, finishedAt: r.finished_at, status: r.status, stats: r.stats_json ? JSON.parse(r.stats_json) : null }));
    },
    latestFor(symbol, timeframe) { return summary(q('SELECT * FROM intel_results WHERE symbol=? AND timeframe=? ORDER BY analysed_at DESC, id DESC LIMIT 1').get(symbol, timeframe)); },
    recordResult(scanId, r) {
      const prev = this.latestFor(r.symbol, r.analysisTimeframe);
      const row = resultRow(scanId, r, prev ? prev.classification : null);
      const info = q(`INSERT OR IGNORE INTO intel_results(scan_id,symbol,timeframe,classification,evidence_score,confidence,coverage,reasons_json,analysed_at,last_closed_time,price,previous_classification,record_json)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(row.scan_id, row.symbol, row.timeframe, row.classification, row.evidence_score, row.confidence, row.coverage, row.reasons_json, row.analysed_at, row.last_closed_time, row.price, row.previous_classification, row.record_json);
      return { inserted: Number(info.changes) === 1, changed: !!prev && prev.classification !== r.classification, previous: prev ? prev.classification : null };
    },
    latestRecords() {
      return q(`SELECT r.* FROM intel_results r JOIN (SELECT symbol, timeframe, MAX(id) mid FROM intel_results GROUP BY symbol, timeframe) m ON r.id=m.mid ORDER BY r.symbol`).all()
        .map((row) => ({ ...summary(row), record: JSON.parse(row.record_json) }));
    },
    history(symbol, { timeframe = null, limit = 100 } = {}) {
      const rows = timeframe
        ? q('SELECT r.*, o.horizon_bars, o.exit_time, o.exit_close, o.return_pct, d.diagnostics_json FROM intel_results r LEFT JOIN intel_outcomes o ON o.result_id=r.id LEFT JOIN intel_outcome_diagnostics d ON d.result_id=r.id WHERE r.symbol=? AND r.timeframe=? ORDER BY r.analysed_at DESC, r.id DESC LIMIT ?').all(symbol, timeframe, limit)
        : q('SELECT r.*, o.horizon_bars, o.exit_time, o.exit_close, o.return_pct, d.diagnostics_json FROM intel_results r LEFT JOIN intel_outcomes o ON o.result_id=r.id LEFT JOIN intel_outcome_diagnostics d ON d.result_id=r.id WHERE r.symbol=? ORDER BY r.analysed_at DESC, r.id DESC LIMIT ?').all(symbol, limit);
      return rows.map(summary);
    },
    pendingOutcomes(symbol, timeframe, beforeLastClosed) {
      return q('SELECT r.id, r.last_closed_time, r.price, r.classification FROM intel_results r LEFT JOIN intel_outcomes o ON o.result_id=r.id WHERE o.result_id IS NULL AND r.symbol=? AND r.timeframe=? AND r.last_closed_time IS NOT NULL AND r.price IS NOT NULL AND r.last_closed_time < ?')
        .all(symbol, timeframe, beforeLastClosed).map((r) => ({ id: r.id, lastClosedTime: r.last_closed_time, price: r.price, classification: r.classification }));
    },
    recordOutcome(o) { const inserted=q('INSERT OR IGNORE INTO intel_outcomes(result_id,horizon_bars,horizon_sec,exit_time,exit_close,return_pct,evaluated_at) VALUES(?,?,?,?,?,?,?)').run(o.resultId, o.horizonBars, o.horizonSec, o.exitTime, o.exitClose, o.returnPct, o.evaluatedAt); if(Number(inserted.changes)===1&&o.diagnostics)q('INSERT OR IGNORE INTO intel_outcome_diagnostics(result_id,diagnostics_json) VALUES(?,?)').run(o.resultId,JSON.stringify(o.diagnostics)); },
    close() { db.close(); }
  };
}

export function createMemoryIntelStore() {
  const scans = [], results = [], outcomes = new Map();
  let nextId = 1;
  const withOutcome = (r) => { const o = outcomes.get(r.id); return summary({ ...r, ...(o ? { horizon_bars: o.horizonBars, exit_time: o.exitTime, exit_close: o.exitClose, return_pct: o.returnPct, diagnostics_json: o.diagnostics ? JSON.stringify(o.diagnostics) : null } : {}) }); };
  return {
    kind: 'memory',
    recoverAbandoned(nowMs) { let n = 0; for (const s of scans) if (s.status === 'RUNNING') { s.status = 'ABANDONED'; s.finishedAt = nowMs; n++; } return n; },
    slotCompleted(slot) { return scans.some((s) => s.slot === slot && s.status === 'COMPLETED'); },
    beginScan({ id, slot, trigger, startedAt }) { if (scans.some((s) => s.id === id)) throw new Error('duplicate scan id'); scans.push({ id, slot, trigger, startedAt, finishedAt: null, status: 'RUNNING', stats: null }); },
    finishScan(id, { status, finishedAt, stats }) { const s = scans.find((x) => x.id === id); if (s) Object.assign(s, { status, finishedAt, stats }); },
    lastScans(limit = 10) { return [...scans].sort((a, b) => b.startedAt - a.startedAt).slice(0, limit).map((s) => ({ ...s })); },
    latestFor(symbol, timeframe) { const r = results.filter((x) => x.symbol === symbol && x.timeframe === timeframe).at(-1); return r ? withOutcome(r) : null; },
    recordResult(scanId, r) {
      if (results.some((x) => x.scan_id === scanId && x.symbol === r.symbol && x.timeframe === r.analysisTimeframe)) return { inserted: false, changed: false, previous: null };
      const prev = this.latestFor(r.symbol, r.analysisTimeframe);
      results.push({ id: nextId++, ...resultRow(scanId, r, prev ? prev.classification : null) });
      return { inserted: true, changed: !!prev && prev.classification !== r.classification, previous: prev ? prev.classification : null };
    },
    latestRecords() {
      const last = new Map();
      for (const r of results) last.set(r.symbol + '|' + r.timeframe, r);
      return [...last.values()].sort((a, b) => a.symbol.localeCompare(b.symbol)).map((r) => ({ ...withOutcome(r), record: JSON.parse(r.record_json) }));
    },
    history(symbol, { timeframe = null, limit = 100 } = {}) {
      return results.filter((r) => r.symbol === symbol && (!timeframe || r.timeframe === timeframe)).slice().reverse().slice(0, limit).map(withOutcome);
    },
    pendingOutcomes(symbol, timeframe, beforeLastClosed) {
      return results.filter((r) => r.symbol === symbol && r.timeframe === timeframe && !outcomes.has(r.id) && r.last_closed_time != null && r.price != null && r.last_closed_time < beforeLastClosed)
        .map((r) => ({ id: r.id, lastClosedTime: r.last_closed_time, price: r.price, classification: r.classification }));
    },
    recordOutcome(o) { if (!outcomes.has(o.resultId)) outcomes.set(o.resultId, o); },
    close() {}
  };
}
