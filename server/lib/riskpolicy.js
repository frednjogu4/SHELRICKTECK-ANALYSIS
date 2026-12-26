/**
 * One risk policy (MEGA PRO phase 2, 26 Dec 2026).
 *
 * The PC bridge (bridge/autotrader.py with bridge/entry_policy.json + bridge/autotrade_policy.json) is the
 * only execution authority. Every other risk engine in this repository is advisory or simulation-only
 * (server/lib/sniperintelligence/risk.js, server/v2/risk.js, the Sniper desk pre-order checks). They read
 * their ceilings from HERE, so none of them can ever be configured looser than the authority.
 *
 * JSON imports only (no fs), so the Cloudflare Worker can bundle it too. Nothing here can loosen a limit.
 */
/* server/lib/entry_policy.json is a byte-identical copy of bridge/entry_policy.json (the server folder ships on
   its own; tests/platform/pc-package.test.mjs and one-risk-policy.test.mjs keep the two equal). */
import ENTRY from './entry_policy.json' with { type: 'json' };
import AUTO from './autotrade_policy.json' with { type: 'json' };

const num = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback);
const tight = (a, b) => Math.min(num(a, b), num(b, a));

export const RISK_POLICY = Object.freeze({
  source: 'bridge/entry_policy.json + bridge/autotrade_policy.json (execution authority: bridge/autotrader.py)',
  maxRiskPct: tight(ENTRY.maxRiskPct, AUTO.maxRiskPct),
  maxDailyLossPct: tight(ENTRY.maxDailyLossPct, AUTO.maxDailyLossPct),
  maxPositions: tight(ENTRY.maxAccountExposure, AUTO.maxAccountExposure),
  maxConsecutiveLosses: Math.min(3, Math.floor(num(AUTO.maxConsecutiveLosses, 3))),
  minNetRR: Math.max(2, num(ENTRY.minNetRR, 2)),
  maxSpreadStopRatio: tight(ENTRY.maxSpreadStopRatio, 0.2),
  maxFreeMarginFraction: tight(ENTRY.maxFreeMarginFraction, AUTO.maxFreeMarginFraction),
  maxSlippagePoints: num(AUTO.maxSlippagePoints, 20),
  maxQuoteAgeSeconds: num(ENTRY.maxQuoteAgeSeconds, 60),
  maxSignalAgeSeconds: num(ENTRY.maxSignalAgeSeconds, 300)
});

/** Clamp an advisory engine's config to the authority. Ceilings get min(), floors (net R:R) get max(). */
export function clampToRiskPolicy(cfg = {}) {
  const out = { ...cfg };
  const ceil = (k, p) => { if (typeof out[k] === 'number' && Number.isFinite(out[k])) out[k] = Math.min(out[k], p); };
  ceil('maxRiskPct', RISK_POLICY.maxRiskPct);
  ceil('maxDailyLossPct', RISK_POLICY.maxDailyLossPct);
  ceil('maxPositions', RISK_POLICY.maxPositions);
  ceil('maxConsecutiveLosses', RISK_POLICY.maxConsecutiveLosses);
  ceil('maxSpreadStopRatio', RISK_POLICY.maxSpreadStopRatio);
  ceil('maxFreeMarginFraction', RISK_POLICY.maxFreeMarginFraction);
  if (typeof out.minNetRR === 'number' && Number.isFinite(out.minNetRR)) out.minNetRR = Math.max(out.minNetRR, RISK_POLICY.minNetRR);
  return out;
}

/** The view shown in Settings: what is enforced, where, and by whom. Static policy facts only (no account data). */
export function riskPolicyView() {
  return {
    authority: 'PC bridge (bridge/autotrader.py)',
    source: RISK_POLICY.source,
    limits: [
      { id: 'risk_per_trade', label: 'Risk per trade (incl. costs)', value: RISK_POLICY.maxRiskPct, unit: '%', note: 'Policy default. The owner limit in the PC-local app (0.1-5%, raising needs a typed phrase) replaces it for the bridge; advisory engines never go above this value.' },
      { id: 'daily_loss', label: 'Daily loss stop', value: RISK_POLICY.maxDailyLossPct, unit: '%', note: 'UTC day. Owner limit 1-80% in the PC-local app (raising needs a typed phrase). Sniper DEMO re-entry ignores the daily stop, never the per-trade cap (owner decision).' },
      { id: 'positions', label: 'Open positions', value: RISK_POLICY.maxPositions, unit: '', note: 'Sniper DEMO may allow up to 10 with the typed phrase SET POSITIONS n.' },
      { id: 'consecutive_losses', label: 'Consecutive losses', value: RISK_POLICY.maxConsecutiveLosses, unit: '', note: 'Every automation mode: no new entries until 00:00 UTC; an unproven close counts as a loss.' },
      { id: 'net_rr', label: 'Minimum net reward:risk', value: RISK_POLICY.minNetRR, unit: ': 1', note: 'After spread, slippage reserve and commission.' },
      { id: 'spread_stop', label: 'Spread / stop distance', value: RISK_POLICY.maxSpreadStopRatio * 100, unit: '% max', note: '' },
      { id: 'free_margin', label: 'Margin / free margin', value: RISK_POLICY.maxFreeMarginFraction * 100, unit: '% max', note: '' },
      { id: 'slippage', label: 'Maximum slippage', value: RISK_POLICY.maxSlippagePoints, unit: 'points', note: '' },
      { id: 'news', label: 'High-impact news', value: null, unit: '', note: 'Automation is blocked within 15 minutes of a high-impact release, and also when the calendar cannot be read (fail-closed).' }
    ],
    advisoryEngines: ['server/lib/sniperintelligence/risk.js', 'server/v2/risk.js', 'src/sniperdesk/engine.ts preOrderChecks'],
    realAutomation: 'Needs the typed phrase in the PC-local app; OFF after every bridge restart; emergency STOP latches it OFF.'
  };
}
