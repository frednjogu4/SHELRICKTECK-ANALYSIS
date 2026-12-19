"""Protected entry policy. Pure arithmetic; no terminal, orders or credentials."""
import math

import json
from pathlib import Path
POLICY = json.loads(Path(__file__).with_name('entry_policy.json').read_text(encoding='utf-8'))
POLICY_VERSION = POLICY['version']
MAX_RISK_PCT = POLICY['maxRiskPct']
MAX_DAILY_LOSS_PCT = POLICY['maxDailyLossPct']
MIN_NET_RR = POLICY['minNetRR']
MAX_SPREAD_STOP_RATIO = POLICY['maxSpreadStopRatio']
MAX_ENTRY_DRIFT_R = POLICY['maxEntryDriftR']
OWNER_MAX_RISK_PCT = 5.0  # top of the owner-set range in bridge/ownerlimits.py


def evaluate_quality(*, side, bid, ask, entry, sl, tp, equity, loss, reward,
                     spread_cost, slippage_cost, fees, signal=None, now=None, max_risk_pct=None):
    def fail(code, reason):
        return {'ok': False, 'code': code, 'reason': reason + ' No order sent.'}
    values = [bid, ask, entry, sl, tp, equity, loss, reward, spread_cost, slippage_cost, fees]
    if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in values):
        return fail('UNKNOWN_COSTS', 'Entry risk, spread, configured fees or slippage estimate is unavailable.')
    if side not in ('BUY', 'SELL') or min(bid, ask, entry, sl, tp, equity) <= 0 or ask < bid:
        return fail('PROTECTION_REQUIRED', 'A valid broker-side stop-loss and take-profit are required for every new entry.')
    direction = 1 if side == 'BUY' else -1
    stop_dist = (entry - sl) * direction
    if stop_dist <= 0 or (tp-entry)*direction <= 0 or loss >= 0 or reward <= 0 or min(spread_cost, slippage_cost, fees) < 0:
        return fail('INVALID_PROTECTION', 'Stop/target direction or broker risk calculation is invalid.')
    if (ask-bid)/stop_dist > MAX_SPREAD_STOP_RATIO:
        return fail('WIDE_SPREAD', 'Spread exceeds 20% of the stop distance; WAIT for better conditions.')
    # Spread is already implicit in executable-side pricing; reserve it again
    # conservatively, rather than claiming an exact future transaction cost.
    costs = spread_cost + slippage_cost + fees
    risk = abs(loss) + costs
    net_reward = reward - costs
    # The owner-set local manual cap (bridge/ownerlimits.py, 0.1-5%, owner decision 18 Dec 2026) may be
    # passed explicitly; it can never exceed 5% and otherwise the protected-entry policy cap applies.
    risk_cap = MAX_RISK_PCT
    if max_risk_pct is not None:
        if isinstance(max_risk_pct, bool) or not isinstance(max_risk_pct, (int, float)) or not math.isfinite(max_risk_pct) or not 0 < max_risk_pct <= OWNER_MAX_RISK_PCT:
            return fail('RISK_CAP', 'Risk cap configuration is invalid.')
        risk_cap = float(max_risk_pct)
    if risk/equity*100 > risk_cap + 1e-9:
        return fail('RISK_CAP', f'Estimated stop risk including cost reserves exceeds {risk_cap:g}% of equity; reduce lots explicitly.')
    if net_reward <= 0 or net_reward/risk < MIN_NET_RR:
        return fail('NET_RR', f'Estimated reward/risk after cost reserves is below {MIN_NET_RR:g}; WAIT, do not stretch the target to pass.')
    if signal is not None:
        if not isinstance(signal, dict):
            return fail('INVALID_SIGNAL', 'Signal metadata is invalid.')
        try:
            original, signal_sl = float(signal['entry']), float(signal['stop_loss'])
            issued, expires = float(signal['issued_at']), float(signal['expires_at'])
            if not all(math.isfinite(v) for v in (original, signal_sl, issued, expires, now)) or original <= 0 or (original-signal_sl)*direction <= 0:
                raise ValueError
            if signal.get('invalidated') is True or signal.get('side') != side or expires <= issued or issued > now+5 or now > expires or now-issued > 300:
                return fail('EXPIRED_SIGNAL', 'Signal is expired, direction-mismatched or invalidated; reassess instead of chasing it.')
            if abs(entry-original) > abs(original-signal_sl)*MAX_ENTRY_DRIFT_R:
                return fail('LATE_ENTRY', 'Price moved more than 0.25R from the signal entry; WAIT for a new setup.')
        except (KeyError, TypeError, ValueError, OverflowError):
            return fail('INVALID_SIGNAL', 'Signal entry, stop and validity times must be verifiable.')
    return {'ok': True, 'policy': POLICY_VERSION, 'estimated_cost_reserve': costs,
            'initial_risk': risk, 'risk_pct': risk/equity*100,
            'net_reward': net_reward, 'net_rr': net_reward/risk,
            'spread_stop_ratio': (ask-bid)/stop_dist}
