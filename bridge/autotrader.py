"""Exness MT5 automatic trading (DEMO and REAL), owner-authorised 16 Dec 2026.

The ONLY automated order path in the app. Everything else (Pro Scalper, Calculator
Lab, paper automation, AI, charts, the legacy Sniper) stays analysis-only.

What it does, while switched ON for the account mode MT5 itself reports:

* Signal: the gold-card TECHNICAL SIGNAL (M1 / M5 / H1, 2-of-3 confirmation). The
  bridge reads the connected terminal's own candles and the local AURUM server runs
  the same engine as the card (POST /api/autotrade/signal). Only finished candles
  count; a reading belongs to one 5-minute close and is used at most once.
* Markets: every app market that the connected Exness account resolves to exactly
  one visible, fully tradable MT5 symbol with a fresh quote.
* Risk: planned loss at the signal's stop, plus spread, slippage reserve and the
  configured round-trip fee, is at most 0.25% of verified equity (the canonical
  protected-entry limits in entry_policy.json are the ceiling). REAL and generic automation
  also cap size by the room left under the daily loss limit. The explicitly selected Sniper
  DEMO re-entry path ignores that account daily stop, never the per-trade cap. Lots are
  rounded DOWN to the broker step; below the broker minimum the signal is skipped (never rounded up).
* Exposure: one position account-wide by default. The owner may allow up to
  SNIPER_MAX_POSITIONS_RANGE[1] concurrent positions through the Sniper control `max_positions`
  (owner request 21 Dec 2026; raising it needs a typed phrase). Then: at most one position per
  market, every open position counts (manual ones too), and a pending order still blocks new entries.
  Except for Sniper DEMO re-entry, every new entry is sized so that today's loss plus the loss
  to every open stop plus the new trade's planned loss stays inside the daily loss stop. Sniper
  DEMO still verifies open-position risk and enforces every per-trade cap.
* Exits: broker-side SL and TP (TP2, or TP1 when the reading has no TP2); the
  position is closed when a later reading turns to the opposite direction; the stop
  moves to the fill price once TP1 is reached.
* Controls: ON / OFF per account mode (REAL needs its own typed confirmation), the
  bridge emergency STOP latch switches it OFF and keeps it OFF, a bridge restart
  leaves it OFF. Every decision is written to an append-only, fsync'd JSONL journal.

Fail closed: any unverifiable account, quote, cost, candle, signal or broker reply
means no order. Unknown order outcomes are never retried; automation stays blocked
until MT5 positions/deals prove what happened.
"""
import collections
import copy
import datetime
import hashlib
import json
import math
import os
import secrets
import threading
import time
from decimal import Decimal, ROUND_FLOOR
from pathlib import Path

POLICY_PATH = Path(__file__).with_name('autotrade_policy.json')
# One risk policy: automation can never be configured looser than the canonical
# protected-entry limits (bridge/entry_policy.json: 0.25% per trade, 1% daily loss).
CANONICAL_MAX_RISK_PCT = float(json.loads(Path(__file__).with_name('entry_policy.json').read_text(encoding='utf-8'))['maxRiskPct'])
CANONICAL_MAX_DAILY_LOSS_PCT = float(json.loads(Path(__file__).with_name('entry_policy.json').read_text(encoding='utf-8'))['maxDailyLossPct'])
JOURNAL_SCHEMA = 'aurum-autotrade-journal-v1'
EVENTS = frozenset((
    'ENABLED', 'DISABLED', 'AUTO_DISABLED', 'STOPPED', 'BLOCKED', 'RESUMED', 'SCAN',
    'DAILY_LIMIT_HALT', 'ORDER_SENDING', 'ORDER_FILLED', 'ORDER_REJECTED', 'ORDER_UNKNOWN',
    'RECONCILED', 'BREAK_EVEN_MOVED', 'BREAK_EVEN_FAILED', 'FLIP_CLOSE_SENDING', 'FLIP_CLOSED',
    'FLIP_CLOSE_REJECTED', 'FLIP_CLOSE_UNKNOWN', 'CLOSED', 'SKIPPED', 'SETTINGS', 'LOSS_STREAK_HALT'))
# Consecutive-loss gate (MEGA PRO phase 1, 26 Dec 2026): after this many losing automatic closes in a row on one
# account binding, no new automatic entry until 00:00 UTC. The policy may set a LOWER value (maxConsecutiveLosses,
# 1..3), never a higher one. A close whose net result MT5 deals cannot prove counts as a loss (fail closed).
CANONICAL_MAX_CONSECUTIVE_LOSSES = 3
# Last evaluated trade setups kept for the status reply (memory only; the journal keeps the durable record).
SETUP_HISTORY = 12
SETUP_EXPIRY_SECONDS = 600   # a reading is accepted while its candle_close >= scan close - 300 (see _scan_and_enter)
REJECTION_TEXT = {
    'BROKER_STATE_UNAVAILABLE': 'MT5 did not return the symbol specification or a quote.',
    'NOT_FULLY_TRADABLE': 'The broker does not allow full trading on this symbol now.',
    'STALE_QUOTE': 'The broker quote is too old (market may be closed).',
    'QUOTE_INVALID': 'The broker quote is invalid (bid/ask/point).',
    'SPREAD_ABOVE_LIMIT': 'Spread is above the Sniper control limit.',
    'LATE_ENTRY': 'Price has moved too far from the signal entry (late entry).',
    'PROTECTION_INVALID_AT_MARKET': 'Stop or target is already on the wrong side of the market.',
    'STOPS_TOO_CLOSE': 'Stop or target is inside the broker minimum stop distance plus spread.',
    'EXPOSURE_UNVERIFIED': 'Open positions / pending orders could not be verified.',
    'MARKET_ALREADY_HELD': 'A position is already open on this market.',
    'EXPOSURE_LIMIT': 'The open-position limit is reached.',
    'OPEN_POSITION_RISK_UNVERIFIED': 'Risk to the open positions could not be verified.',
    'DAILY_ROOM_USED_BY_OPEN_POSITIONS': 'Open positions already use the remaining daily-loss room.',
    'RISK_BELOW_BROKER_MIN_VOLUME': 'The allowed risk is below the broker minimum volume; never rounded up.',
    'SIZING_INPUTS_UNVERIFIED': 'Position-size inputs could not be verified.',
    'RISK_CALCULATION_UNAVAILABLE': 'MT5 could not compute loss, reward, costs or margin.',
    'RISK_CAP': 'Planned loss including costs is above the per-trade risk cap.',
    'NET_RR': 'Net reward:risk after costs is below the minimum.',
    'WIDE_SPREAD': 'Spread is too large relative to the stop distance.',
    'INVALID_PROTECTION': 'Stop / target are invalid for the side.',
    'UNKNOWN_COSTS': 'Trading costs are unknown.',
    'MARGIN': 'Required margin is above the allowed share of free margin.',
    'FILLING_UNVERIFIED': 'The broker filling mode could not be verified.',
    'EMERGENCY_STOP_OR_OFF': 'Emergency STOP latched or automation switched OFF before sending.',
    'PREVIOUS_OUTCOME_UNKNOWN': 'A previous order outcome is unknown; never retried.',
    'NO_NEW_ENTRIES': 'Sniper control: no new entries.',
    'MAX_TRADES_PER_DAY': 'Sniper control: maximum trades per day reached.',
    'CONSECUTIVE_LOSS_LIMIT': 'Consecutive-loss limit reached; no new entries until 00:00 UTC.',
    'NEWS_BLOCKED': 'A high-impact release for this market is within 15 minutes.',
    'NEWS_UNVERIFIED': 'The economic calendar could not be verified (fail-closed): no entry.',
}
COMMENT_PREFIX = 'AURUM-AT-'
# Rows of M15 sent as the signal gates' context (server/lib/closedcandles.js GATE_CONTEXT_CANDLES).
GATE_CONTEXT_CANDLES = 240

# Sniper Entry controls (owner request 17 Dec 2026; REAL added 18 Dec 2026). They apply while automation
# runs on a DEMO account, and while Sniper automation (origin 'sniper') runs on a REAL account. They can only
# TIGHTEN the entry policy: per-trade risk and the other controls stay at or below the policy ceilings,
# with market orders and broker SL/TP. The daily-loss value remains enforced for generic DEMO and every
# REAL mode; the explicitly selected Sniper DEMO re-entry path ignores it. The two target settings choose
# WHICH broker take-profit closes each trade and WHERE the next entry may be taken once it has closed.
# Default control values preserve the existing target/market choices. Settings are hash-chained journal
# events, so they survive a restart (automation itself never does: OFF after restart).
#
# Sniper AUTO on REAL (owner authorisation 18 Dec 2026): switched ON only from the PC-local app with its
# own typed phrase (policy confirmPhrases.sniper_real, "ENABLE SNIPER REAL AUTO"), with exactly the REAL
# automation safeguards: risk per trade and daily loss stop, one position, broker SL/TP on every
# order, emergency STOP latch, OFF after a bridge restart.
#
# Owner-set limits (owner decision 18 Dec 2026, bridge/ownerlimits.py): the risk per trade (0.1-5%) and the
# daily loss stop (1-80%) are set by the owner in the PC-local app (raising needs a typed phrase). Risk applies
# to every automatic entry. The daily stop applies to generic DEMO and every REAL mode; Sniper DEMO re-entry
# reports the value but deliberately does not use it as an entry gate. The policy values (0.25% / 1%) are the
# defaults and fallback whenever owner limits are unavailable. Optional Sniper controls can only tighten the
# corresponding effective value (None = use the owner limit).
SNIPER_SESSIONS = {'asia': (0, 8), 'london': (7, 16), 'newyork': (12, 21)}  # UTC hours [start, end)
SNIPER_TAKE_PROFIT = ('TP1', 'TP2')        # TP2 = the reading's TP2 when it has one, else TP1 (original behaviour)
SNIPER_NEXT_MARKET = ('any', 'same', 'other')  # where the next entry may be taken after a trade
# Concurrent positions (owner request 21 Dec 2026: "I should be able to select the number of markets").
# 1 = the original one-position rule. Raising it needs the typed phrase SET POSITIONS <n>; the combined
# worst case (today's loss + loss to every open stop + the new planned loss) always stays inside the daily stop.
SNIPER_MAX_POSITIONS_RANGE = (1, 10)


def positions_phrase(n):
    return 'SET POSITIONS %d' % int(n)
_SYMBOL_RE = __import__('re').compile(r'^[A-Za-z0-9/._-]{2,24}$')


def default_sniper_settings(policy):
    return {'paused': False, 'no_new_entries': False, 'symbols': None,
            'risk_pct': None, 'daily_loss_pct': None,
            'max_spread_points': None, 'max_trades_per_day': None, 'sessions': None,
            'take_profit': 'TP2', 'next_market': 'any', 'max_positions': 1}


OWNER_RANGE_RISK = (0.1, 5.0)     # same ranges as bridge/ownerlimits.py
OWNER_RANGE_DAILY = (1.0, 80.0)


def validate_sniper_settings(raw, policy, base=None, ceilings=None):
    """Merge `raw` over `base` (or the defaults) and validate strictly; raises ValueError(code).

    `ceilings` = the owner limits in force when the owner changes a control. Journal replay passes none
    (only the structural range is checked); the effective value is min(control, owner limit) at use."""
    if not isinstance(raw, dict):
        raise ValueError('SETTINGS_INVALID')
    allowed = set(default_sniper_settings(policy))
    if set(raw) - allowed:
        raise ValueError('SETTINGS_UNKNOWN_FIELD')
    out = dict(base or default_sniper_settings(policy))
    out.update(raw)
    for k in ('paused', 'no_new_entries'):
        if not isinstance(out[k], bool):
            raise ValueError('SETTINGS_INVALID_' + k.upper())
    def num(v):
        return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)
    cap = ceilings or {'risk_pct': OWNER_RANGE_RISK[1], 'daily_loss_pct': OWNER_RANGE_DAILY[1]}
    if out['risk_pct'] is not None and (not num(out['risk_pct']) or not 0.01 <= out['risk_pct'] <= float(cap['risk_pct']) + 1e-12):
        raise ValueError('SETTINGS_RISK_ABOVE_POLICY')
    if out['daily_loss_pct'] is not None and (not num(out['daily_loss_pct']) or not 0.05 <= out['daily_loss_pct'] <= float(cap['daily_loss_pct']) + 1e-12):
        raise ValueError('SETTINGS_DAILY_LOSS_ABOVE_POLICY')
    if out['risk_pct'] is not None and out['daily_loss_pct'] is not None and out['daily_loss_pct'] < out['risk_pct']:
        raise ValueError('SETTINGS_DAILY_BELOW_RISK')
    if out['max_spread_points'] is not None and not (isinstance(out['max_spread_points'], int) and not isinstance(out['max_spread_points'], bool) and 1 <= out['max_spread_points'] <= 100000):
        raise ValueError('SETTINGS_INVALID_MAX_SPREAD')
    if out['max_trades_per_day'] is not None and not (isinstance(out['max_trades_per_day'], int) and not isinstance(out['max_trades_per_day'], bool) and 1 <= out['max_trades_per_day'] <= 50):
        raise ValueError('SETTINGS_INVALID_MAX_TRADES')
    if out['sessions'] is not None:
        if not isinstance(out['sessions'], list) or not out['sessions'] or len(set(out['sessions'])) != len(out['sessions']) or any(x not in SNIPER_SESSIONS for x in out['sessions']):
            raise ValueError('SETTINGS_INVALID_SESSIONS')
    lo, hi = SNIPER_MAX_POSITIONS_RANGE
    if not (isinstance(out['max_positions'], int) and not isinstance(out['max_positions'], bool) and lo <= out['max_positions'] <= hi):
        raise ValueError('SETTINGS_INVALID_MAX_POSITIONS')
    if out['take_profit'] not in SNIPER_TAKE_PROFIT:
        raise ValueError('SETTINGS_INVALID_TAKE_PROFIT')
    if out['next_market'] not in SNIPER_NEXT_MARKET:
        raise ValueError('SETTINGS_INVALID_NEXT_MARKET')
    if out['symbols'] is not None:
        if not isinstance(out['symbols'], list) or not 1 <= len(out['symbols']) <= 64 or any(not isinstance(x, str) or not _SYMBOL_RE.match(x) for x in out['symbols']) or len(set(out['symbols'])) != len(out['symbols']):
            raise ValueError('SETTINGS_INVALID_SYMBOLS')
    out['risk_pct'] = None if out['risk_pct'] is None else float(out['risk_pct'])
    out['daily_loss_pct'] = None if out['daily_loss_pct'] is None else float(out['daily_loss_pct'])
    return out


def in_sessions(sessions, ts):
    if sessions is None:
        return True
    hour = time.gmtime(ts).tm_hour
    return any(SNIPER_SESSIONS[name][0] <= hour < SNIPER_SESSIONS[name][1] for name in sessions)


def load_policy(path=POLICY_PATH):
    raw = json.loads(Path(path).read_text(encoding='utf-8'))
    ok = (isinstance(raw, dict) and raw.get('version') == 'exness-autotrade-v1'
          and isinstance(raw.get('enabled'), bool)
          and isinstance(raw.get('environments'), list) and set(raw['environments']) <= {'demo', 'real'}
          and all(isinstance(raw.get(k), (int, float)) and not isinstance(raw.get(k), bool) and raw[k] > 0
                  for k in ('maxRiskPct', 'maxDailyLossPct', 'maxFreeMarginFraction', 'tickSeconds',
                            'maxSlippagePoints', 'candleCount', 'journalMaxBytes'))
          and raw['maxRiskPct'] <= CANONICAL_MAX_RISK_PCT and raw['maxDailyLossPct'] <= CANONICAL_MAX_DAILY_LOSS_PCT
          and raw.get('maxAccountExposure') == 1 and raw['maxFreeMarginFraction'] <= 0.8
          and 50 <= raw['candleCount'] <= 200
          and isinstance(raw.get('confirmPhrases'), dict)
          and all(isinstance(raw['confirmPhrases'].get(e), str) and len(raw['confirmPhrases'][e]) >= 12
                  for e in raw['environments'])
          and ('maxConsecutiveLosses' not in raw
               or (isinstance(raw['maxConsecutiveLosses'], int) and not isinstance(raw['maxConsecutiveLosses'], bool)
                   and 1 <= raw['maxConsecutiveLosses'] <= CANONICAL_MAX_CONSECUTIVE_LOSSES))
          and ('sniper_real' not in raw['confirmPhrases']
               or (isinstance(raw['confirmPhrases']['sniper_real'], str) and len(raw['confirmPhrases']['sniper_real']) >= 12
                   and len(set(raw['confirmPhrases'].values())) == len(raw['confirmPhrases']))))
    if not ok:
        raise ValueError('AUTOTRADE_POLICY_INVALID')
    return raw


def _finite(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def floor_to_step(value, step):
    """Round a volume DOWN onto the broker grid (exact decimal arithmetic)."""
    if not (_finite(value) and _finite(step)) or value <= 0 or step <= 0:
        return 0.0
    v, s = Decimal(str(value)), Decimal(str(step))
    return float((v / s).to_integral_value(rounding=ROUND_FLOOR) * s)


def round_to_tick(price, info):
    size = float(getattr(info, 'trade_tick_size', 0) or 0) or float(info.point)
    digits = int(info.digits)
    p, s = Decimal(str(price)), Decimal(str(size))
    return round(float((p / s).to_integral_value() * s), digits)


def utc_day(ts):
    return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).strftime('%Y-%m-%d')


def size_position(*, equity, risk_cap_usd, loss_per_lot, cost_per_lot, vmin, vmax, step):
    """Largest broker-valid volume whose planned loss (stop + costs) fits the cap.

    Returns (lots, None) or (None, code). Never rounds up to the broker minimum."""
    if not all(_finite(x) for x in (equity, risk_cap_usd, loss_per_lot, cost_per_lot, vmin, vmax, step)):
        return None, 'SIZING_INPUTS_UNVERIFIED'
    if equity <= 0 or risk_cap_usd <= 0 or loss_per_lot <= 0 or cost_per_lot < 0 or vmin <= 0 or vmax < vmin or step <= 0:
        return None, 'SIZING_INPUTS_UNVERIFIED'
    raw = risk_cap_usd / (loss_per_lot + cost_per_lot)
    lots = min(floor_to_step(raw, step), floor_to_step(vmax, step))
    if lots + 1e-12 < vmin:
        return None, 'RISK_BELOW_BROKER_MIN_VOLUME'
    return lots, None


def evaluate_plan(*, side, bid, ask, entry, sl, tp, equity, loss, reward, spread_cost, slippage_cost,
                  fees, risk_cap_usd, min_net_rr, max_spread_stop_ratio):
    """Pure cost-aware check of one sized plan. Planned loss = stop loss + all cost reserves."""
    values = [bid, ask, entry, sl, tp, equity, loss, reward, spread_cost, slippage_cost, fees, risk_cap_usd]
    if not all(_finite(v) for v in values):
        return {'ok': False, 'code': 'UNKNOWN_COSTS'}
    direction = 1 if side == 'BUY' else -1 if side == 'SELL' else 0
    if not direction or min(bid, ask, entry, sl, tp, equity) <= 0 or ask < bid:
        return {'ok': False, 'code': 'INVALID_PROTECTION'}
    stop_dist, target_dist = (entry - sl) * direction, (tp - entry) * direction
    if stop_dist <= 0 or target_dist <= 0 or loss >= 0 or reward <= 0 or min(spread_cost, slippage_cost, fees) < 0:
        return {'ok': False, 'code': 'INVALID_PROTECTION'}
    if (ask - bid) / stop_dist > max_spread_stop_ratio:
        return {'ok': False, 'code': 'WIDE_SPREAD'}
    costs = spread_cost + slippage_cost + fees
    planned = abs(loss) + costs
    net_reward = reward - costs
    if planned > risk_cap_usd + 1e-9:
        return {'ok': False, 'code': 'RISK_CAP'}
    if net_reward <= 0 or net_reward / planned < min_net_rr:
        return {'ok': False, 'code': 'NET_RR'}
    return {'ok': True, 'planned_loss': planned, 'risk_pct': planned / equity * 100, 'costs': costs,
            'net_reward': net_reward, 'net_rr': net_reward / planned}


class AutoTrader:
    def __init__(self, bridge, journal=None, policy=None, clock=time.time, signal_source=None,
                 universe_source=None, start_thread=True, news_source=None):
        self.b = bridge
        self.now = clock
        self.policy = policy or load_policy()
        self.lock = threading.RLock()
        self.journal = Path(journal or os.environ.get('AURUM_AUTOTRADE_JOURNAL', Path(__file__).with_name('autotrade_journal.jsonl')))
        self.signal_source = signal_source or self._server_signal
        self.universe_source = universe_source or self._server_universe
        self.news_source = news_source or self._server_news
        self.start_thread = start_thread
        self.thread = None
        self.on = None
        self.state, self.reason = 'OFF', 'Automation is switched OFF.'
        self.trades = {}
        self.pending = None
        self.used = set()
        self.seq = 0
        self.prev = ''
        self.events = collections.deque(maxlen=300)
        self.journal_error = None
        self._journal_bytes = b''
        self.lock_stream = None
        self.last_close = 0
        self.halt_day = None
        self.markets = None
        self.markets_at = 0
        self.last_scan = None
        self.last_tick = None
        self._last_block = None
        self.sniper = default_sniper_settings(self.policy)
        self.day_sends = {}
        self.last_symbol = None
        self.streaks = {}            # account binding -> {'count': losing closes in a row, 'halt_day': UTC day or None}
        self.last_binding = None
        self.setups = collections.deque(maxlen=SETUP_HISTORY)
        try:
            self.load()
        except Exception:
            self.journal_error = 'JOURNAL_UNVERIFIABLE'

    # Compatibility view: the oldest open automatic trade (None when there is none). Setting None clears all.
    @property
    def trade(self):
        return next(iter(self.trades.values()), None) if self.trades else None

    @trade.setter
    def trade(self, value):
        self.trades = {} if value is None else {value.get('trade_id'): value}

    def max_positions(self):
        """Concurrent positions allowed now: the Sniper control while the Sniper controls apply, else 1."""
        if not self._demo():
            return 1
        v = self.sniper.get('max_positions', 1)
        lo, hi = SNIPER_MAX_POSITIONS_RANGE
        return int(v) if isinstance(v, int) and not isinstance(v, bool) and lo <= v <= hi else 1

    # ------------------------------------------------------------ journal
    def load(self):
        data = b''
        if self.journal.exists():
            with self.journal.open('rb') as stream:
                data = stream.read(int(self.policy['journalMaxBytes']) + 1)
        if len(data) > self.policy['journalMaxBytes'] or (data and not data.endswith(b'\n')):
            raise ValueError('JOURNAL_TORN_OR_FULL')
        seq, prev, trades, pending, used, events = 0, '', {}, None, set(), collections.deque(maxlen=300)
        sniper, day_sends, last_symbol = default_sniper_settings(self.policy), {}, None
        streaks, last_binding = {}, None
        for line in data.decode('utf-8').splitlines():
            row = json.loads(line, parse_constant=lambda _: (_ for _ in ()).throw(ValueError('nonfinite')))
            if (not isinstance(row, dict) or row.get('schema') != JOURNAL_SCHEMA or row.get('seq') != seq + 1
                    or row.get('prev') != prev or row.get('event') not in EVENTS or not _finite(row.get('at'))):
                raise ValueError('JOURNAL_INVALID')
            body = {k: v for k, v in row.items() if k != 'hash'}
            if row.get('hash') != hashlib.sha256(json.dumps(body, sort_keys=True, allow_nan=False).encode()).hexdigest():
                raise ValueError('JOURNAL_HASH_MISMATCH')
            seq, prev = row['seq'], row['hash']
            streaks = self._apply_streak(row, trades, pending, streaks)
            last_binding = row.get('binding') if isinstance(row.get('binding'), str) and row.get('binding') else last_binding
            trades, pending = self._apply(row, trades, pending, used)
            sniper = self._apply_sniper(row, sniper, day_sends)
            if row['event'] == 'ORDER_SENDING':
                last_symbol = row.get('symbol')
            events.append(row)
        self.seq, self.prev, self.trades, self.pending, self.used = seq, prev, trades, pending, used
        self.sniper, self.day_sends = sniper, day_sends
        self.last_symbol = last_symbol
        self.streaks, self.last_binding = streaks, last_binding
        self.events, self._journal_bytes = events, data

    def _apply_sniper(self, row, sniper, day_sends):
        if row['event'] == 'SETTINGS' and row.get('environment') in ('demo', 'real'):
            try:
                return validate_sniper_settings(row.get('settings'), self.policy)
            except ValueError:
                return default_sniper_settings(self.policy)  # a journalled value above today's policy never loosens it
        if row['event'] == 'ORDER_SENDING' and row.get('environment') in ('demo', 'real'):
            key = (row['environment'], utc_day(row['at']))
            day_sends[key] = day_sends.get(key, 0) + 1
        return sniper

    def _demo(self):
        """True while the Sniper controls apply: any DEMO automation, or Sniper automation on REAL."""
        return bool(self.on) and (self.on.get('environment') == 'demo' or self.on.get('origin') == 'sniper')

    def _daily_loss_stop_enforced(self):
        """Only the explicitly selected Sniper DEMO re-entry path ignores the account daily stop.

        Generic DEMO automation and every REAL mode retain the daily halt and daily-room sizing cap.
        """
        sniper_demo = bool(self.on) and self.on.get('environment') == 'demo' and self.on.get('origin') == 'sniper'
        return not sniper_demo

    def trades_today(self):
        env = (self.on or {}).get('environment') or 'demo'
        return self.day_sends.get((env, utc_day(self.now())), 0)

    def owner_limits(self):
        """The owner-set limits (bridge/ownerlimits.py) or, if they are unavailable or out of range, the policy
        defaults. Read at every use, so a change applies to the next entry."""
        getter = getattr(self.b, 'get', None)
        fn = getter('_owner_limits') if callable(getter) else None
        try:
            v = fn() if callable(fn) else None
        except Exception:
            v = None
        v = v if isinstance(v, dict) else {}
        def pick(key, lo, hi, default):
            x = v.get(key)
            if x is None or not _finite(x) or not lo - 1e-9 <= x <= hi + 1e-9:
                return float(default), False   # not set / unavailable: the reviewed policy default
            return float(x), True
        risk, r_set = pick('risk_pct', *OWNER_RANGE_RISK, self.policy['maxRiskPct'])
        daily, d_set = pick('daily_loss_pct', *OWNER_RANGE_DAILY, self.policy['maxDailyLossPct'])
        if daily < risk:   # never let a half-set pair loosen the daily stop below one trade's risk
            risk = daily
        return {'risk_pct': risk, 'daily_loss_pct': daily,
                'source': 'OWNER' if r_set and d_set else 'OWNER_PARTIAL' if r_set or d_set else 'POLICY_DEFAULT'}

    def risk_pct(self):
        owner = self.owner_limits()['risk_pct']
        extra = self.sniper.get('risk_pct') if self._demo() else None
        return min(owner, float(extra)) if extra is not None else owner

    def daily_loss_pct(self):
        owner = self.owner_limits()['daily_loss_pct']
        extra = self.sniper.get('daily_loss_pct') if self._demo() else None
        return min(owner, float(extra)) if extra is not None else owner

    def settings(self, msg, local_app):
        """Read or change the Sniper controls. Writes need the PC-local app; they apply to DEMO automation
        and to Sniper automation on REAL (they can only tighten the policy)."""
        def reply(ok=True, code='SETTINGS', message=''):
            return {'type': 'autotrade_settings', 'ok': ok, 'code': code, 'message': message, **self.snapshot()}
        patch = msg.get('settings')
        if patch is None:
            return reply()
        if local_app is not True:
            return reply(False, 'LOCAL_APP_REQUIRED', 'Sniper controls can be changed only from the PC-local app.')
        env = str(msg.get('environment') or '')
        if env not in ('demo', 'real') or env not in self.policy['environments']:
            return reply(False, 'SNIPER_MODE_NOT_ENABLED', 'Sniper controls need an enabled account mode (DEMO or REAL).')
        with self.lock:
            if self.journal_error:
                return reply(False, self.journal_error, 'The automation journal is unverifiable.')
            try:
                owner = self.owner_limits()
                cleaned = validate_sniper_settings(patch, self.policy, self.sniper,
                                                   ceilings={'risk_pct': owner['risk_pct'], 'daily_loss_pct': owner['daily_loss_pct']})
            except ValueError as e:
                return reply(False, str(e), 'Rejected; nothing changed.')
            before = self.sniper.get('max_positions', 1)
            if cleaned['max_positions'] > before and msg.get('confirm_phrase') != positions_phrase(cleaned['max_positions']):
                return reply(False, 'CONFIRM_PHRASE_REQUIRED', 'Allowing more open positions needs the typed phrase '
                             + positions_phrase(cleaned['max_positions']) + '. Nothing changed.')
            try:
                self.log('SETTINGS', environment=env, settings=cleaned)
            except RuntimeError:
                return reply(False, 'JOURNAL_WRITE_FAILED', 'The automation journal could not be written.')
            return reply()

    @staticmethod
    def _apply_streak(row, trades, pending, streaks):
        """Replay one journal row onto the consecutive-loss counters (per account binding). Never mutates inputs.

        A losing close (net < 0) adds one; a winning close (net > 0) resets to 0; net exactly 0 changes nothing.
        A close whose net result is not proven by MT5 deals (net_status UNVERIFIED, or an order that filled and
        closed before it was seen) counts as a loss: fail closed. LOSS_STREAK_HALT records the halt day and
        restarts the count, so the halt lasts until 00:00 UTC and only later closes start a new streak."""
        event, tid = row['event'], row.get('trade_id')
        binding, loss = None, None
        if event in ('CLOSED', 'FLIP_CLOSED') and tid in (trades or {}):
            binding = trades[tid].get('binding')
            net = row.get('net_usd')
            if not _finite(net) or row.get('net_status') != 'BROKER_DEALS':
                loss = True
            elif net < 0:
                loss = True
            elif net > 0:
                loss = False
        elif event == 'RECONCILED' and row.get('outcome') == 'FILLED_AND_CLOSED' and pending and pending.get('trade_id') == tid:
            binding, loss = pending.get('binding'), True
        elif event == 'LOSS_STREAK_HALT' and isinstance(row.get('binding'), str):
            out = dict(streaks or {})
            out[row['binding']] = {'count': 0, 'halt_day': row.get('day')}
            return out
        if not isinstance(binding, str) or not binding or loss is None:
            return streaks
        out = dict(streaks or {})
        prior = out.get(binding) or {'count': 0, 'halt_day': None}
        out[binding] = {'count': int(prior.get('count', 0)) + 1 if loss else 0, 'halt_day': prior.get('halt_day')}
        return out

    def max_consecutive_losses(self):
        v = self.policy.get('maxConsecutiveLosses', CANONICAL_MAX_CONSECUTIVE_LOSSES)
        ok = isinstance(v, int) and not isinstance(v, bool) and 1 <= v <= CANONICAL_MAX_CONSECUTIVE_LOSSES
        return v if ok else CANONICAL_MAX_CONSECUTIVE_LOSSES

    def loss_streak(self, binding=None):
        binding = binding or (self.on or {}).get('binding') or self.last_binding
        st = (self.streaks or {}).get(binding) or {'count': 0, 'halt_day': None}
        today = utc_day(self.now())
        return {'count': int(st.get('count', 0)), 'max': self.max_consecutive_losses(),
                'halted_day': st.get('halt_day') if st.get('halt_day') == today else None,
                'halted': st.get('halt_day') == today, 'unverified_close_counts_as_loss': True,
                'resets': 'at 00:00 UTC after a halt, or after a winning close'}

    def _loss_streak_gate(self, binding, today):
        """True while new entries are halted by the consecutive-loss limit. Logs the halt once per day."""
        st = (self.streaks or {}).get(binding) or {'count': 0, 'halt_day': None}
        if st.get('halt_day') == today:
            return True
        if int(st.get('count', 0)) >= self.max_consecutive_losses():
            self.log('LOSS_STREAK_HALT', day=today, binding=binding, losses=int(st.get('count', 0)),
                     max_consecutive_losses=self.max_consecutive_losses())
            return True
        return False

    def _record_setup(self, setup, outcome):
        row = dict(setup)
        row['outcome'] = outcome
        row['ok'] = outcome in ('READY', 'ORDER_FILLED', 'ORDER_SENT')
        row['rejection'] = None if row['ok'] else {'code': outcome, 'reason': REJECTION_TEXT.get(outcome, outcome.replace('_', ' ').capitalize() + '.')}
        self.setups.append(row)
        return row

    @staticmethod
    def _apply(row, trades, pending, used):
        """Replay one journal row onto (open trades by trade_id, the in-flight order). Never mutates its inputs."""
        event = row['event']
        trades = dict(trades or {})
        tid = row.get('trade_id')
        if event == 'ORDER_SENDING':
            used.add(row['candidate_id'])
            pending = {k: row[k] for k in ('trade_id', 'candidate_id', 'symbol', 'mt5_symbol', 'side', 'lots', 'sl', 'tp',
                                           'tp1', 'comment', 'environment', 'binding', 'planned_loss_usd') if k in row}
            pending['sent_at'] = row['at']
        elif event in ('ORDER_FILLED', 'RECONCILED') and row.get('outcome', 'OPEN') == 'OPEN':
            prior = pending if pending and pending.get('trade_id') == tid else trades.get(tid) or {}
            base = dict(prior)
            base.update({k: row[k] for k in row if k in ('trade_id', 'position', 'fill_price', 'lots', 'symbol', 'mt5_symbol',
                                                        'side', 'sl', 'tp', 'tp1', 'comment', 'environment', 'binding', 'candidate_id')})
            base.setdefault('be_done', False)
            base.setdefault('be_attempts', 0)
            base.pop('sent_at', None)
            trades[tid] = base
            if pending and pending.get('trade_id') == tid:
                pending = None
        elif event in ('ORDER_REJECTED',) or (event == 'RECONCILED' and row.get('outcome') in ('NOT_FILLED', 'FILLED_AND_CLOSED')):
            pending = None
        elif event == 'BREAK_EVEN_MOVED' and tid in trades:
            trades[tid] = {**trades[tid], 'be_done': True, 'sl': row.get('sl', trades[tid].get('sl'))}
        elif event == 'BREAK_EVEN_FAILED' and tid in trades:
            trades[tid] = {**trades[tid], 'be_attempts': int(trades[tid].get('be_attempts', 0)) + 1}
        elif event in ('CLOSED', 'FLIP_CLOSED') and tid in trades:
            trades.pop(tid)
        return trades, pending

    def log(self, event, **fields):
        """Append one hash-chained, fsync'd event. A failed write switches automation OFF."""
        with self.lock:
            if self.journal_error:
                raise RuntimeError(self.journal_error)
            row = {'schema': JOURNAL_SCHEMA, 'seq': self.seq + 1, 'prev': self.prev, 'at': round(float(self.now()), 3),
                   'event': event, **fields}
            try:
                row['hash'] = hashlib.sha256(json.dumps(row, sort_keys=True, allow_nan=False).encode()).hexdigest()
                payload = (json.dumps(row, allow_nan=False) + '\n').encode('utf-8')
                if len(self._journal_bytes) + len(payload) > self.policy['journalMaxBytes']:
                    raise OSError('JOURNAL_FULL')
                self.journal.parent.mkdir(parents=True, exist_ok=True)
                if self.journal.exists() and self.journal.stat().st_size != len(self._journal_bytes):
                    raise OSError('JOURNAL_CHANGED_ON_DISK')
                fd = os.open(self.journal, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
                with os.fdopen(fd, 'ab') as stream:
                    stream.write(payload)
                    stream.flush()
                    os.fsync(stream.fileno())
            except Exception:
                self.journal_error = 'JOURNAL_WRITE_FAILED'
                self.on = None
                self.state, self.reason = 'BLOCKED', 'The automation journal could not be written; automation is OFF.'
                raise RuntimeError(self.journal_error)
            self._journal_bytes += payload
            self.seq, self.prev = row['seq'], row['hash']
            self.streaks = self._apply_streak(row, self.trades, self.pending, self.streaks)
            if isinstance(row.get('binding'), str) and row.get('binding'):
                self.last_binding = row['binding']
            self.trades, self.pending = self._apply(row, self.trades, self.pending, self.used)
            self.sniper = self._apply_sniper(row, self.sniper, self.day_sends)
            if event == 'ORDER_SENDING':
                self.last_symbol = row.get('symbol')
            self.events.append(row)
            return row

    def _acquire_lock(self):
        stream = open(str(self.journal) + '.lock', 'a+b')
        try:
            if os.name == 'nt':
                import msvcrt
                if stream.seek(0, os.SEEK_END) == 0:
                    stream.write(b'0'); stream.flush()
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except Exception:
            stream.close()
            raise
        self.lock_stream = stream

    def _release_lock(self):
        stream, self.lock_stream = self.lock_stream, None
        if stream is None:
            return
        try:
            if os.name == 'nt':
                import msvcrt
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)
        except Exception:
            pass
        stream.close()

    # ------------------------------------------------------------ controls
    def _stopped(self):
        callback = self.b.get('_emergency_stopped')
        return bool(callback() if callable(callback) else self.b.get('_EMERGENCY_STOP'))

    def enable(self, msg, local_app):
        b = self.b
        env = str(msg.get('environment') or '').strip().lower()
        def refuse(code, message):
            return {'type': 'autotrade', 'ok': False, 'code': code, 'message': message + ' Automation stays OFF.', **self.snapshot()}
        with self.lock:
            sniper_real = msg.get('origin') == 'sniper' and env == 'real'
            if msg.get('origin') == 'sniper' and env not in ('demo', 'real'):
                return refuse('SNIPER_MODE_REQUIRED', 'Choose the verified DEMO or REAL account mode for Sniper automation.')
            if sniper_real and not isinstance(self.policy['confirmPhrases'].get('sniper_real'), str):
                return refuse('SNIPER_REAL_NOT_ENABLED', 'Sniper automation on REAL is not enabled in bridge/autotrade_policy.json.')
            if self.policy.get('enabled') is not True or env not in self.policy['environments']:
                return refuse('AUTOTRADE_MODE_NOT_ENABLED', 'This account mode is not enabled in bridge/autotrade_policy.json.')
            if local_app is not True:
                return refuse('LOCAL_APP_REQUIRED', 'Automation can be switched ON only from the PC-local app at http://127.0.0.1:8788/app.')
            if msg.get('confirmed') is not True or msg.get('acknowledge_risk') is not True:
                return refuse('CONFIRMATION_REQUIRED', 'Explicit confirmation and risk acknowledgement are required.')
            phrase = self.policy['confirmPhrases']['sniper_real'] if sniper_real else self.policy['confirmPhrases'][env]
            if msg.get('confirm_phrase') != phrase:
                return refuse('CONFIRM_PHRASE_REQUIRED', 'Type the exact confirmation phrase for '
                              + ('Sniper automation on the REAL account.' if sniper_real else 'the ' + env.upper() + ' account.'))
            if self._stopped():
                return refuse('EMERGENCY_STOP', 'The bridge emergency STOP is latched; it needs the independent owner recovery first.')
            if b.get('MT5_AUTH_TEST_MODE'):
                return refuse('AUTH_TEST_EXECUTION_DISABLED', 'The bridge runs in authentication-test mode.')
            if b['_MT5_ORDER_UNCERTAIN']:
                return refuse('PREVIOUS_OUTCOME_UNKNOWN', 'A previous MT5 order outcome is uncertain; inspect MT5 and restart the bridge once it is understood.')
            if self.journal_error:
                return refuse(self.journal_error, 'The automation journal is unverifiable; archive bridge/autotrade_journal.jsonl after review.')
            if self.on:
                return {'type': 'autotrade', 'ok': True, 'code': 'ALREADY_ON', **self.snapshot()}
            fee = b.get('QUALITY_FEE_PER_LOT')
            if not _finite(fee) or fee < 0:
                return refuse('FEE_UNCONFIGURED', 'Set this account\'s round-trip trading cost once in the app: Sniper Entry → Execution → Trading cost (0 only if verified commission-free).')
            if not _finite(b.get('QUALITY_SLIPPAGE_POINTS')) or b['QUALITY_SLIPPAGE_POINTS'] < 0:
                return refuse('SLIPPAGE_RESERVE_INVALID', 'The slippage reserve setting is invalid.')
            account, problem = b['_mt5_manual_account_gate'](env, automation=True)
            if problem or account is None:
                return refuse('ACCOUNT_REJECTED', problem or 'The MT5 account could not be verified.')
            problem = self._api_permission_problem(account)
            if problem:
                return refuse('MT5_API_PERMISSION_UNVERIFIED', problem)
            try:
                self._acquire_lock()
            except Exception:
                return refuse('JOURNAL_BUSY', 'Another bridge process holds the automation journal.')
            binding = b['_journal_account_key']()
            origin = 'sniper' if msg.get('origin') == 'sniper' else 'automation'
            self.on = {'environment': env, 'binding': binding, 'enabled_at': self.now(), 'by': 'owner-local-app', 'origin': origin}
            self.state, self.reason, self._last_block = 'ON', 'Automation is ON; waiting for the next finished 5-minute candle.', None
            self.halt_day, self.markets = None, None
            self.last_close = int(self.now() // 300) * 300  # never act on a reading made before switch-on
            try:
                self.log('ENABLED', environment=env, binding=binding, account=b['_mask_account'](account.login),
                         policy=self.policy['version'], max_risk_pct=self.owner_limits()['risk_pct'],
                         max_daily_loss_pct=self.owner_limits()['daily_loss_pct'], limits_source=self.owner_limits()['source'], fee_per_lot=fee,
                         slippage_points=b['QUALITY_SLIPPAGE_POINTS'], origin=origin,
                         effective_risk_pct=self.risk_pct(), effective_daily_loss_pct=self.daily_loss_pct())
            except RuntimeError:
                self._release_lock()
                return refuse('JOURNAL_WRITE_FAILED', 'The automation journal could not be written.')
            self._ensure_thread()
            return {'type': 'autotrade', 'ok': True, 'code': 'ENABLED', **self.snapshot()}

    def disable(self, reason='OWNER_SWITCHED_OFF', event='DISABLED'):
        # OFF takes effect before waiting for the lock: an in-flight scan re-checks
        # `self.on` immediately before its single send and stops.
        was = self.on
        self.on = None
        with self.lock:
            if event == 'STOPPED':
                self.state, self.reason = 'STOPPED', 'Emergency STOP latched; automation is OFF. Open positions keep their broker SL/TP.'
            else:
                self.state, self.reason = 'OFF', 'Automation is switched OFF. Open positions keep their broker SL/TP.'
            if was:
                try:
                    self.log(event, reason=reason, environment=(was or {}).get('environment'))
                except RuntimeError:
                    pass
            self._release_lock()
            return {'type': 'autotrade', 'ok': True, 'code': event, **self.snapshot()}

    def halt(self, reason='EMERGENCY_STOP'):
        """Called by the bridge STOP handler: OFF at once, never raises, never waits on a scan."""
        was = self.on
        self.on = None
        self.state, self.reason = 'STOPPED', 'Emergency STOP latched; automation is OFF. Open positions keep their broker SL/TP.'
        def record():
            with self.lock:
                if was:
                    try:
                        self.log('STOPPED', reason=reason, environment=was.get('environment'))
                    except Exception:
                        pass
                self._release_lock()
        try:
            if self.lock.acquire(timeout=0.5):
                try:
                    record()
                finally:
                    self.lock.release()
            else:  # a scan holds the lock; it re-checks `on` before any send
                threading.Thread(target=record, name='aurum-autotrader-stop', daemon=True).start()
        except Exception:
            pass
        return None

    def _api_permission_problem(self, account):
        terminal = self.b['mt5'].terminal_info()
        if getattr(terminal, 'tradeapi_disabled', None) is not False:
            return 'MT5 reports the trading API as disabled or does not report it; enable Algo Trading in MT5.'
        if getattr(account, 'trade_expert', None) is not True:
            return 'The broker does not report automated (expert) trading as allowed on this account.'
        return None

    def _ensure_thread(self):
        if not self.start_thread or (self.thread and self.thread.is_alive()):
            return
        self.thread = threading.Thread(target=self._loop, name='aurum-autotrader', daemon=True)
        self.thread.start()

    def _loop(self):
        while True:
            time.sleep(float(self.policy['tickSeconds']))
            if self.on:
                try:
                    self.tick()
                except Exception:
                    self.b['log'].error('autotrader tick failed; details suppressed')

    # ------------------------------------------------------------ status
    def snapshot(self):
        # Lock-free read (records are replaced, never mutated) so status never waits for a scan.
        if True:
            trade = copy.deepcopy(self.trade)
            open_trades = copy.deepcopy(list(self.trades.values()))
            owner = self.owner_limits()
            return {
                'automation': {
                    'policy': self.policy['version'], 'engine': self.policy['signalEngine'],
                    'state': self.state, 'reason': self.reason, 'on': bool(self.on),
                    'environment': (self.on or {}).get('environment'),
                    'enabled_at': (self.on or {}).get('enabled_at'),
                    'origin': (self.on or {}).get('origin'),
                    'environments_allowed': list(self.policy['environments']),
                    'confirm_phrases': dict(self.policy['confirmPhrases']),
                    'limits': {'max_risk_pct': owner['risk_pct'], 'max_daily_loss_pct': owner['daily_loss_pct'], 'source': owner['source'],
                               'max_positions_account_wide': self.max_positions(), 'exits': list(self.policy['exits']),
                               'max_consecutive_losses': self.max_consecutive_losses()},
                    'loss_streak': self.loss_streak(),
                    'setups': copy.deepcopy(list(self.setups)),
                    'halted_day': self.halt_day, 'open_trade': trade, 'open_trades': open_trades,
                    'unresolved_order': copy.deepcopy(self.pending),
                    'journal': {'ok': self.journal_error is None, 'error': self.journal_error, 'events': self.seq,
                                'path': self.journal.name},
                    'last_scan': copy.deepcopy(self.last_scan), 'last_tick': self.last_tick,
                    'emergency_stop': self._stopped(),
                    'sniper': {'settings': copy.deepcopy(self.sniper), 'applies_to': ['demo', 'sniper_real'],
                               'trades_today': self.trades_today(), 'last_symbol': self.last_symbol,
                               'take_profit_options': list(SNIPER_TAKE_PROFIT), 'next_market_options': list(SNIPER_NEXT_MARKET),
                               'sessions_catalog': {k: list(v) for k, v in SNIPER_SESSIONS.items()},
                               'ceilings': {'risk_pct': owner['risk_pct'], 'daily_loss_pct': owner['daily_loss_pct'],
                                            'max_positions_account_wide': SNIPER_MAX_POSITIONS_RANGE[1], 'order_types': ['MARKET'], 'exits': list(self.policy['exits'])},
                               'max_positions_range': list(SNIPER_MAX_POSITIONS_RANGE),
                               'effective': {'risk_pct': self.risk_pct(), 'daily_loss_pct': self.daily_loss_pct()}},
                }
            }

    def recent(self, limit=100):
        if True:
            rows = list(self.events)[-max(1, min(300, int(limit or 100))):]
            return [dict(r) for r in rows]

    def run(self, msg):
        kind = str(msg.get('type') or '')
        local_app = msg.get('_local_app') is self.b['_LOCAL_APP_PEER']
        if kind == 'autotrade_disable':
            return self.disable()
        if kind == 'autotrade_enable':
            return self.enable(msg, local_app)
        if kind == 'autotrade_settings':
            return self.settings(msg, local_app)
        if kind == 'autotrade_log':
            try:
                limit = int(msg.get('limit') or 100)
            except (TypeError, ValueError):
                limit = 100
            return {'type': 'autotrade_log', 'ok': True, 'events': self.recent(limit), **self.snapshot()}
        return {'type': 'autotrade', 'ok': True, **self.snapshot()}

    # ------------------------------------------------------------ signal service
    def _server_universe(self):
        status, _ct, data = self.b['_proxy_api']('GET', '/api/autotrade/universe', None, 'application/json')
        reply = json.loads(data) if status == 200 else None
        if not isinstance(reply, dict) or reply.get('engine') != self.policy['signalEngine'] or not isinstance(reply.get('markets'), list):
            raise RuntimeError('SIGNAL_UNIVERSE_UNAVAILABLE')
        return [str(m['symbol']) for m in reply['markets'] if isinstance(m, dict) and isinstance(m.get('symbol'), str)][:64]

    def _server_news(self, symbol):
        """Fail-closed news gate on the local server's calendar (server/app.js /api/autotrade/news)."""
        try:
            status, _ct, data = self.b['_proxy_api']('POST', '/api/autotrade/news', json.dumps({'symbol': symbol}).encode(), 'application/json')
            reply = json.loads(data) if status == 200 else None
        except Exception:
            reply = None
        news = reply.get('news') if isinstance(reply, dict) else None
        if not isinstance(news, dict) or news.get('status') not in ('CLEAR', 'BLOCKED'):
            return {'status': 'BLOCKED', 'basis': 'news-service-unavailable-fail-closed', 'code': 'NEWS_SERVICE_UNAVAILABLE'}
        return news

    def news(self, symbol):
        try:
            v = self.news_source(symbol)
        except Exception:
            v = None
        if not isinstance(v, dict) or v.get('status') not in ('CLEAR', 'BLOCKED'):
            return {'status': 'BLOCKED', 'basis': 'news-unverified-fail-closed', 'code': 'NEWS_SERVICE_UNAVAILABLE'}
        return v

    def _server_signal(self, symbol, candle_sets):
        body = json.dumps({'symbol': symbol, 'candleSets': candle_sets}).encode()
        status, _ct, data = self.b['_proxy_api']('POST', '/api/autotrade/signal', body, 'application/json')
        try:
            reply = json.loads(data)
        except (TypeError, ValueError):
            reply = {}
        if status != 200:
            return {'symbol': symbol, 'signal': None, 'error': str(reply.get('error') or ('HTTP_' + str(status)))[:60]}
        return reply

    # ------------------------------------------------------------ evidence helpers
    def _candles(self, mt5_symbol):
        sets = {}
        # M15 is the signal gates' context (server/lib/gateddecision.js): EMA 200 needs 200 closes, so it
        # is asked for GATE_CONTEXT_CANDLES rows (the server accepts up to 300 for m15). The policy's
        # candleCount still sizes M1 / M5 / H1. Without M15 the server gates fail closed: WAIT, no trade.
        for frame, key, count, most in (('M1', 'm1', int(self.policy['candleCount']), 200),
                                         ('M5', 'm5', int(self.policy['candleCount']), 200),
                                         ('H1', 'h1', int(self.policy['candleCount']), 200),
                                         ('M15', 'm15', GATE_CONTEXT_CANDLES, 300)):
            reply = self.b['handle_history']({'symbol': mt5_symbol, 'timeframe': frame, 'count': count})
            if reply.get('type') != 'history' or not isinstance(reply.get('candles'), list):
                raise RuntimeError('MT5_CANDLES_UNAVAILABLE')
            rows = []
            for c in reply['candles'][-most:]:
                row = {k: c[k] for k in ('time', 'open', 'high', 'low', 'close') if k in c}
                if 'volume' in c:
                    row['volume'] = c['volume']
                rows.append(row)
            sets[key] = rows
        return sets

    def reading(self, symbol, mt5_symbol):
        """The gold-card reading for one market from this terminal's candles; never raises."""
        try:
            sets = self._candles(mt5_symbol)
        except Exception:
            return {'symbol': symbol, 'signal': None, 'error': 'MT5_CANDLES_UNAVAILABLE'}
        try:
            reply = self.signal_source(symbol, sets)
        except Exception:
            return {'symbol': symbol, 'signal': None, 'error': 'SIGNAL_SERVICE_UNAVAILABLE'}
        if not isinstance(reply, dict):
            return {'symbol': symbol, 'signal': None, 'error': 'SIGNAL_INVALID'}
        if reply.get('error'):
            return {'symbol': symbol, 'signal': None, 'error': str(reply['error'])[:60]}
        if reply.get('engine') != self.policy['signalEngine'] or reply.get('candle_current') is not True or not _finite(reply.get('candle_close')):
            return {'symbol': symbol, 'signal': None, 'error': 'SIGNAL_INVALID'}
        # AUTO trades a BUY / SELL only when the server says the signal gates passed for that side. A reply
        # without that confirmation (an older server, a malformed reply) is not traded.
        if reply.get('signal') in ('BUY', 'SELL'):
            gates = reply.get('gates')
            if not (isinstance(gates, dict) and gates.get('actionable') is True and gates.get('verdict') == reply.get('signal')):
                return {'symbol': symbol, 'signal': None, 'error': 'GATES_NOT_CONFIRMED'}
        return reply

    def _resolve_markets(self):
        """App markets that resolve to exactly one visible, fully tradable MT5 symbol."""
        if self.markets is not None and self.now() - self.markets_at < 3600:
            return self.markets
        b, mt5 = self.b, self.b['mt5']
        full = getattr(mt5, 'SYMBOL_TRADE_MODE_FULL', 4)
        out, skipped = [], {}
        for symbol in self.universe_source():
            try:
                name = b['resolve_symbol'](symbol)
                info = mt5.symbol_info(name) if name else None
            except Exception:
                name, info = None, None
            if not name or info is None:
                skipped[symbol] = 'NOT_ON_ACCOUNT'
            elif getattr(info, 'trade_mode', None) != full:
                skipped[symbol] = 'NOT_FULLY_TRADABLE'
            else:
                out.append((symbol, name))
        self.markets, self.markets_at, self.market_skips = out, self.now(), skipped
        return out

    def _block(self, code, message):
        self.state, self.reason = 'BLOCKED', message
        if self._last_block != code:
            self._last_block = code
            try:
                self.log('BLOCKED', code=code, reason=message)
            except RuntimeError:
                pass

    def _unblock(self):
        if self._last_block is not None:
            self._last_block = None
            try:
                self.log('RESUMED')
            except RuntimeError:
                pass

    def _daily(self, account, positions):
        realized = self.b['_mt5_daily_net']()
        if realized is None or not _finite(realized):
            return None
        floating = 0.0
        for p in positions:
            values = [getattr(p, 'profit', None), getattr(p, 'swap', 0.0)]
            if not all(_finite(v) for v in values):
                return None
            floating += sum(values)
        start = float(account.balance) - realized
        if not _finite(start) or start <= 0:
            return None
        limit = start * self.daily_loss_pct() / 100
        loss = max(0.0, -(realized + floating))
        return {'realized': round(realized, 2), 'floating': round(floating, 2), 'start_balance': round(start, 2),
                'limit_usd': round(limit, 2), 'loss_usd': round(loss, 2), 'room_usd': max(0.0, limit - loss),
                'hit': loss >= limit - 1e-9}

    # ------------------------------------------------------------ one cycle
    def tick(self):
        with self.lock:
            if not self.on:
                return
            b, mt5 = self.b, self.b['mt5']
            now = self.now()
            self.last_tick = now
            if self._stopped():
                self.halt('EMERGENCY_STOP')
                return
            env, binding = self.on['environment'], self.on['binding']
            if b['_journal_account_key']() != binding:
                self.disable('ACCOUNT_IDENTITY_CHANGED', 'AUTO_DISABLED')
                return
            account, problem = b['_mt5_manual_account_gate'](env, automation=True)
            if problem or account is None:
                if 'does not match' in str(problem or '') or 'identity' in str(problem or '').lower():
                    self.disable('ACCOUNT_MODE_OR_IDENTITY_CHANGED', 'AUTO_DISABLED')
                else:
                    self._block('ACCOUNT_UNVERIFIED', 'Paused: ' + str(problem or 'account unverifiable'))
                return
            if b['_MT5_ORDER_UNCERTAIN']:
                self._block('PREVIOUS_OUTCOME_UNKNOWN', 'Paused: an MT5 order outcome is uncertain. Inspect MT5; restart the bridge once it is understood.')
                return
            try:
                positions = mt5.positions_get()
                orders = mt5.orders_get()
            except Exception:
                positions = orders = None
            if positions is None or orders is None:
                self._block('EXPOSURE_UNVERIFIED', 'Paused: open positions / pending orders are unverifiable.')
                return
            positions, orders = list(positions), list(orders)
            if self.pending:
                if not self._reconcile_pending(positions, now):
                    return
                positions = list(mt5.positions_get() or [])
            for t in list(self.trades.values()):
                self._reconcile_trade(positions, t)
            daily = self._daily(account, positions)
            if daily is None:
                self._block('DAILY_PNL_UNVERIFIED', "Paused: today's broker P/L is unverifiable.")
                return
            self._unblock()
            today = utc_day(now)
            if self.halt_day and self.halt_day != today:
                self.halt_day = None
            if self._daily_loss_stop_enforced() and daily['hit'] and self.halt_day != today:
                self.halt_day = today
                self.log('DAILY_LIMIT_HALT', day=today, **daily)
            close = int(now // 300) * 300
            new_close = close > self.last_close and now - close >= self.policy['scanGraceSeconds']
            for t in list(self.trades.values()):
                self._manage(account, positions, new_close, close, t)
            if self._daily_loss_stop_enforced() and self.halt_day == today:
                self.state, self.reason = 'HALTED_DAILY', 'Daily loss limit (%g%%) reached; no new entries until 00:00 UTC.' % self.daily_loss_pct()
                if new_close:
                    self.last_close = close
                return
            try:
                streak_halt = self._loss_streak_gate(binding, today)
            except RuntimeError:
                return  # journal write failed: log() already switched automation OFF
            if streak_halt:
                self.state, self.reason = 'HALTED_LOSS_STREAK', ('%d consecutive losing automatic trades; no new entries until 00:00 UTC. '
                                                                 'Open positions keep their broker SL/TP and are still managed.' % self.max_consecutive_losses())
                if new_close:
                    self.last_close = close
                return
            if not new_close:
                if self.state != 'ON':
                    self.state, self.reason = 'ON', 'Automation is ON; waiting for the next finished 5-minute candle.'
                return
            self.last_close = close
            if self._demo():
                st = self.sniper
                if st['paused']:
                    self.state, self.reason = 'PAUSED', 'Sniper scanning is paused (' + env.upper() + '). Open positions keep their broker SL/TP and are still managed.'
                    return
                if not in_sessions(st['sessions'], now):
                    self.state, self.reason = 'ON', 'Outside the allowed Sniper sessions (' + ', '.join(st['sessions']) + ', UTC); no scan.'
                    return
            cap = self.max_positions()
            if orders:
                self.state, self.reason = 'ON', 'Automation is ON; a pending order is open on the account, so no new entry.'
                return
            if cap <= 1 and (self.trades or positions):
                self.state, self.reason = 'ON', 'Automation is ON; one position or pending order is open account-wide, so no new entry.'
                return
            if max(len(positions), len(self.trades)) >= cap:
                self.state, self.reason = 'ON', 'Automation is ON; %d of %d allowed positions are open, so no new entry.' % (max(len(positions), len(self.trades)), cap)
                return
            self._scan_and_enter(account, daily, close)

    # ------------------------------------------------------------ reconciliation
    def _reconcile_pending(self, positions, now):
        p, mt5 = self.pending, self.b['mt5']
        magic = self.b['MAGIC']
        mine = [x for x in positions if getattr(x, 'magic', None) == magic and getattr(x, 'comment', None) == p.get('comment')]
        if len(mine) == 1:
            pos = mine[0]
            self.log('RECONCILED', outcome='OPEN', trade_id=p['trade_id'], position=int(pos.ticket),
                     fill_price=float(pos.price_open), lots=float(pos.volume), sl=float(pos.sl), tp=float(pos.tp))
            return True
        try:
            start = datetime.datetime.fromtimestamp(p['sent_at'] - 60, datetime.timezone.utc)
            deals = mt5.history_deals_get(start, datetime.datetime.fromtimestamp(now + 60, datetime.timezone.utc))
        except Exception:
            deals = None
        if deals is None or len(mine) > 1:
            self._block('UNRESOLVED_ORDER', 'Paused: the outcome of automatic order ' + p['trade_id'] + ' is not yet proven by MT5 positions/deals.')
            return False
        filled = [d for d in deals if getattr(d, 'magic', None) == magic and getattr(d, 'comment', None) == p.get('comment')]
        if filled:
            self.log('RECONCILED', outcome='FILLED_AND_CLOSED', trade_id=p['trade_id'], deals=len(filled))
            return True
        if now - p['sent_at'] >= self.policy['unknownOutcomeReconcileSeconds']:
            self.log('RECONCILED', outcome='NOT_FILLED', trade_id=p['trade_id'])
            return True
        self._block('UNRESOLVED_ORDER', 'Paused: waiting for MT5 evidence of automatic order ' + p['trade_id'] + '.')
        return False

    def _reconcile_trade(self, positions, t=None):
        t = t or self.trade
        if not t:
            return
        live = [x for x in positions if int(getattr(x, 'ticket', 0) or 0) == int(t.get('position') or -1)]
        if live:
            return
        same = [x for x in positions if getattr(x, 'magic', None) == self.b['MAGIC'] and t.get('comment') and getattr(x, 'comment', None) == t.get('comment')]
        if len(same) == 1:
            pos = same[0]
            self.log('RECONCILED', outcome='OPEN', trade_id=t['trade_id'], position=int(pos.ticket),
                     fill_price=float(pos.price_open), lots=float(pos.volume), sl=float(pos.sl), tp=float(pos.tp))
            return
        net = None
        try:
            deals = self.b['mt5'].history_deals_get(position=int(t['position']))
            if deals:
                values = [float(getattr(d, k, 0) or 0) for d in deals for k in ('profit', 'commission', 'swap', 'fee')]
                if all(math.isfinite(v) for v in values) and any(getattr(d, 'entry', None) in (1, 3) for d in deals):
                    net = round(sum(values), 2)
        except Exception:
            net = None
        self.log('CLOSED', trade_id=t['trade_id'], symbol=t.get('symbol'), position=t.get('position'),
                 net_usd=net, net_status='BROKER_DEALS' if net is not None else 'UNVERIFIED',
                 how='broker SL/TP or outside the app')

    # ------------------------------------------------------------ management
    def _manage(self, account, positions, new_close, close, t=None):
        t, mt5, b = t or self.trade, self.b['mt5'], self.b
        if not t or t.get('position') is None:
            return
        pos = next((x for x in positions if int(getattr(x, 'ticket', 0) or 0) == int(t['position'])), None)
        if pos is None:
            return
        try:
            info, tick = mt5.symbol_info(t['mt5_symbol']), mt5.symbol_info_tick(t['mt5_symbol'])
        except Exception:
            info = tick = None
        if info is None or tick is None or not -5 <= self.now() - float(tick.time) <= b['MT5_MAX_TICK_AGE_SECONDS']:
            return
        is_buy = getattr(pos, 'type', None) == mt5.POSITION_TYPE_BUY
        if new_close:
            reading = self.reading(t['symbol'], t['mt5_symbol'])
            opposite = 'SELL' if is_buy else 'BUY'
            if reading.get('signal') == opposite:
                self._flip_close(t, pos, info, tick, reading)
                return
        tp1 = t.get('tp1')
        if not t.get('be_done') and _finite(tp1) and int(t.get('be_attempts', 0)) < self.policy['maxBreakEvenAttempts']:
            price = float(tick.bid if is_buy else tick.ask)
            if (is_buy and price >= tp1) or (not is_buy and price <= tp1):
                self._break_even(t, pos, info, tick, is_buy)

    def _break_even(self, t, pos, info, tick, is_buy):
        mt5, b = self.b['mt5'], self.b
        be = round_to_tick(float(pos.price_open), info)
        current_sl = float(getattr(pos, 'sl', 0) or 0)
        if current_sl and ((is_buy and current_sl >= be) or (not is_buy and current_sl <= be)):
            self.log('BREAK_EVEN_MOVED', trade_id=t['trade_id'], sl=current_sl, note='stop already at or beyond entry')
            return
        point = float(info.point)
        min_gap = max(point, int(getattr(info, 'trade_stops_level', 0) or 0) * point)
        price = float(tick.bid if is_buy else tick.ask)
        if (price - be if is_buy else be - price) < min_gap:
            return  # too close to the broker stop level this tick; try again next tick
        request = {'action': mt5.TRADE_ACTION_SLTP, 'position': int(pos.ticket), 'symbol': info.name,
                   'sl': be, 'tp': float(pos.tp), 'magic': b['MAGIC']}
        if self._stopped():
            return
        try:
            with b['_ORDER_LOCK']:
                if self._stopped():
                    return
                result = mt5.order_send(request)
        except Exception:
            result = None
        if result is not None and getattr(result, 'retcode', None) == getattr(mt5, 'TRADE_RETCODE_DONE', 10009):
            self.log('BREAK_EVEN_MOVED', trade_id=t['trade_id'], position=int(pos.ticket), sl=be, retcode=result.retcode)
        else:
            self.log('BREAK_EVEN_FAILED', trade_id=t['trade_id'], position=int(pos.ticket), sl=be,
                     retcode=getattr(result, 'retcode', None))

    def _flip_close(self, t, pos, info, tick, reading):
        mt5, b = self.b['mt5'], self.b
        is_buy = getattr(pos, 'type', None) == mt5.POSITION_TYPE_BUY
        order_type = mt5.ORDER_TYPE_SELL if is_buy else mt5.ORDER_TYPE_BUY
        try:
            filling = b['fillings_for'](info)[0]
        except Exception:
            self.log('FLIP_CLOSE_REJECTED', trade_id=t['trade_id'], code='FILLING_UNVERIFIED')
            return
        request = {'action': mt5.TRADE_ACTION_DEAL, 'position': int(pos.ticket), 'symbol': info.name,
                   'volume': float(pos.volume), 'type': order_type, 'price': float(tick.bid if is_buy else tick.ask),
                   'deviation': int(self.policy['maxSlippagePoints']), 'magic': b['MAGIC'],
                   'comment': (COMMENT_PREFIX + 'FLIP-' + t['trade_id'])[:31],
                   'type_time': mt5.ORDER_TIME_GTC, 'type_filling': filling}
        issue = b['request_problem'](request, info, tick, now=self.now(), max_quote_age=b['MT5_MAX_TICK_AGE_SECONDS'])
        if issue:
            self.log('FLIP_CLOSE_REJECTED', trade_id=t['trade_id'], code=issue)
            return
        self.log('FLIP_CLOSE_SENDING', trade_id=t['trade_id'], position=int(pos.ticket), signal=reading.get('signal'),
                 candle_close=reading.get('candle_close'), confidence=reading.get('confidence'))
        if self._stopped():
            self.log('FLIP_CLOSE_REJECTED', trade_id=t['trade_id'], code='EMERGENCY_STOP')
            return
        try:
            with b['_ORDER_LOCK']:
                if self._stopped():
                    self.log('FLIP_CLOSE_REJECTED', trade_id=t['trade_id'], code='EMERGENCY_STOP')
                    return
                result = mt5.order_send(request)
        except Exception:
            result = None
        outcome = b['retcode_outcome'](result) if result is not None else 'OUTCOME_UNKNOWN'
        if outcome == 'ACKNOWLEDGED':
            net = None
            try:
                deals = mt5.history_deals_get(position=int(pos.ticket))
                if deals:
                    net = round(sum(float(getattr(d, k, 0) or 0) for d in deals for k in ('profit', 'commission', 'swap', 'fee')), 2)
            except Exception:
                net = None
            self.log('FLIP_CLOSED', trade_id=t['trade_id'], position=int(pos.ticket), price=float(getattr(result, 'price', 0) or 0),
                     retcode=result.retcode, net_usd=net, net_status='BROKER_DEALS' if net is not None else 'UNVERIFIED')
        elif outcome == 'REJECTED':
            self.log('FLIP_CLOSE_REJECTED', trade_id=t['trade_id'], retcode=result.retcode)
        else:
            # The position is directly observable: the next tick sees whether it is still open.
            self.log('FLIP_CLOSE_UNKNOWN', trade_id=t['trade_id'], retcode=getattr(result, 'retcode', None))

    def _open_risk(self, positions):
        """Further loss (account currency) if every open position hit its stop from the current price.
        None when any position has no stop or its loss cannot be computed (then no new entry)."""
        mt5, total = self.b['mt5'], 0.0
        for p in positions:
            try:
                sl = float(getattr(p, 'sl', 0) or 0)
                cur = float(getattr(p, 'price_current', 0) or 0) or float(getattr(p, 'price_open', 0) or 0)
                kind = mt5.ORDER_TYPE_BUY if getattr(p, 'type', None) == mt5.POSITION_TYPE_BUY else mt5.ORDER_TYPE_SELL
                if sl <= 0 or cur <= 0:
                    return None
                v = mt5.order_calc_profit(kind, p.symbol, float(p.volume), cur, sl)
            except Exception:
                return None
            if v is None or not _finite(float(v)):
                return None
            total += max(0.0, -float(v))
        return total

    # ------------------------------------------------------------ entries
    def _scan_and_enter(self, account, daily, close):
        results, candidates = {}, []
        try:
            markets = self._resolve_markets()
        except Exception:
            self.state, self.reason = 'ON', 'Automation is ON; the signal service (local AURUM server) is unavailable, so no entry.'
            self.last_scan = {'close': close, 'at': self.now(), 'error': 'SIGNAL_UNIVERSE_UNAVAILABLE'}
            self.log('SCAN', close=close, error='SIGNAL_UNIVERSE_UNAVAILABLE')
            return
        if self._demo() and self.sniper['symbols'] is not None:
            allowed = set(self.sniper['symbols'])
            markets = [(s, n) for s, n in markets if s in allowed]
        if self._demo() and self.last_symbol and self.sniper['next_market'] == 'same':
            markets = [(s, n) for s, n in markets if s == self.last_symbol]
        elif self._demo() and self.last_symbol and self.sniper['next_market'] == 'other':
            markets = [(s, n) for s, n in markets if s != self.last_symbol]
        cap = self.max_positions()
        held = set()
        if cap > 1:
            try:
                held = {getattr(p, 'symbol', None) for p in (self.b['mt5'].positions_get() or [])}
            except Exception:
                held = set()
            held |= {t.get('mt5_symbol') for t in self.trades.values()}
            markets = [(s, n) for s, n in markets if n not in held]   # one position per market
        for symbol, name in markets:
            r = self.reading(symbol, name)
            sig = r.get('signal')
            if r.get('error'):
                results[symbol] = r['error']
                continue
            levels = all(_finite(r.get(k)) and r[k] > 0 for k in ('entry', 'stop_loss', 'tp1'))
            results[symbol] = (sig or 'WAIT') + ('' if r.get('confidence') is None else ' ' + str(r['confidence']))
            if sig in ('BUY', 'SELL') and levels and int(r['candle_close']) >= close - 300:
                candidates.append((r, symbol, name))
        candidates.sort(key=lambda c: -(c[0].get('confidence') or 0))
        chosen, outcome = None, 'NO_SIGNAL'
        # cap 1: the original rule, one attempt per finished candle. cap > 1: keep going down the ranked
        # candidates (one per market) until the free slots are filled; each entry re-checks exposure and risk.
        slots = max(0, cap - max(len(held - {None}), len(self.trades))) if cap > 1 else 1
        filled, tried = [], []
        for r, symbol, name in candidates:
            if len(filled) >= slots or not self.on:
                break
            cid = hashlib.sha256(json.dumps([self.on['binding'], symbol, r['signal'], int(r['candle_close'])]).encode()).hexdigest()[:32]
            if cid in self.used:
                results[symbol] += ' (used)'
                continue
            chosen = chosen or symbol
            if self._demo() and self.sniper['no_new_entries']:
                self._record_setup({'at': round(float(self.now()), 3), 'candidate_id': cid, 'symbol': symbol, 'side': r['signal']}, 'NO_NEW_ENTRIES')
                self.log('SKIPPED', symbol=symbol, side=r['signal'], candidate_id=cid, code='NO_NEW_ENTRIES')
                outcome = 'SKIPPED_NO_NEW_ENTRIES'
                break
            if self._demo() and self.sniper['max_trades_per_day'] is not None and self.trades_today() >= self.sniper['max_trades_per_day']:
                self._record_setup({'at': round(float(self.now()), 3), 'candidate_id': cid, 'symbol': symbol, 'side': r['signal']}, 'MAX_TRADES_PER_DAY')
                self.log('SKIPPED', symbol=symbol, side=r['signal'], candidate_id=cid, code='MAX_TRADES_PER_DAY')
                outcome = 'SKIPPED_MAX_TRADES_PER_DAY'
                break
            result = self._enter(account, daily, r, symbol, name, cid)
            tried.append(symbol + ' ' + result)
            if result == 'ORDER_FILLED':
                filled.append(symbol)
            if cap <= 1 or result == 'ORDER_OUTCOME_UNKNOWN':
                outcome = result
                break
        if cap > 1 and tried:
            outcome = ('ORDER_FILLED x%d' % len(filled) if filled else 'NO_ENTRY') + ' (' + '; '.join(tried)[:240] + ')'
        self.last_scan = {'close': close, 'at': self.now(), 'markets': len(markets), 'results': results,
                          'chosen': chosen, 'outcome': outcome, 'entered': filled, 'max_positions': cap}
        self.log('SCAN', close=close, markets=len(markets), results=results, chosen=chosen, outcome=outcome,
                 skipped_markets=getattr(self, 'market_skips', {}), **({'entered': filled, 'max_positions': cap} if cap > 1 else {}))
        self.state, self.reason = 'ON', 'Automation is ON. Last scan: ' + outcome + '.'

    def _enter(self, account, daily, r, symbol, name, cid):
        b, mt5 = self.b, self.b['mt5']
        side = r['signal']
        # Trade setup record (MEGA PRO phase 1): every field the setup panel shows, filled as it is verified.
        # None = not (yet) verified; nothing is estimated. The broker figures come from MT5 order_calc_*.
        cc = int(r['candle_close']) if _finite(r.get('candle_close')) else None
        setup = {'at': round(float(self.now()), 3), 'candidate_id': cid, 'symbol': symbol, 'mt5_symbol': name, 'side': side,
                 'environment': (self.on or {}).get('environment'), 'engine': r.get('engine') or self.policy['signalEngine'],
                 'confidence': r.get('confidence'), 'confidence_is_probability': False,
                 'signal_entry': r.get('entry'), 'entry': None, 'sl': r.get('stop_loss'), 'tp1': r.get('tp1'),
                 'tp2': r.get('tp2') if _finite(r.get('tp2')) else None, 'tp': None, 'rr_gross': None, 'net_rr': None,
                 'min_net_rr': None, 'bid': None, 'ask': None, 'spread_points': None, 'spread_stop_ratio': None,
                 'max_spread_stop_ratio': None, 'atr': r.get('atr_m5') if _finite(r.get('atr_m5')) else None,
                 'atr_timeframe': 'M5' if _finite(r.get('atr_m5')) else None,
                 'costs_usd': None, 'spread_cost_usd': None, 'slippage_cost_usd': None, 'fees_usd': None,
                 'lots': None, 'max_loss_usd': None, 'risk_pct': None, 'risk_cap_usd': None, 'margin': None,
                 'margin_free': None, 'max_margin_fraction': self.policy['maxFreeMarginFraction'],
                 'candle_close': cc, 'expires_at': cc + SETUP_EXPIRY_SECONDS if cc is not None else None,
                 'reasons': [x for x in [('Votes: ' + str(r['votes'])[:160]) if r.get('votes') else None,
                                         ('Confidence ' + str(r['confidence']) + '/100 (model score, not a probability)') if r.get('confidence') is not None else None,
                                         ('Signal gates passed: ' + str((r.get('gates') or {}).get('verdict'))) if isinstance(r.get('gates'), dict) and r['gates'].get('actionable') else None] if x]}
        def skip(code, **extra):
            self._record_setup(setup, code)
            self.log('SKIPPED', symbol=symbol, side=side, candidate_id=cid, code=code, **extra)
            return 'SKIPPED_' + code
        if self.on and self._loss_streak_gate(self.on['binding'], utc_day(self.now())):
            return skip('CONSECUTIVE_LOSS_LIMIT')
        try:
            info, tick = mt5.symbol_info(name), mt5.symbol_info_tick(name)
        except Exception:
            info = tick = None
        if info is None or tick is None:
            return skip('BROKER_STATE_UNAVAILABLE')
        if getattr(info, 'trade_mode', None) != getattr(mt5, 'SYMBOL_TRADE_MODE_FULL', 4):
            return skip('NOT_FULLY_TRADABLE')
        now = self.now()
        if not -5 <= now - float(tick.time) <= b['MT5_MAX_TICK_AGE_SECONDS']:
            return skip('STALE_QUOTE')
        bid, ask, point = float(tick.bid), float(tick.ask), float(info.point)
        if not (0 < bid <= ask) or not point > 0:
            return skip('QUOTE_INVALID')
        setup.update(bid=bid, ask=ask, spread_points=round((ask - bid) / point, 1))
        # Fail-closed news gate (owner decision 26 Dec 2026): a relevant high-impact release within 15 minutes,
        # or a calendar that cannot be verified, means no entry. Every automation mode.
        news = self.news(symbol)
        setup['news'] = {k: news.get(k) for k in ('status', 'basis', 'code', 'event') if news.get(k) is not None}
        if news.get('status') != 'CLEAR':
            code = 'NEWS_BLOCKED' if news.get('basis') == 'calendar-verified' else 'NEWS_UNVERIFIED'
            return skip(code, news_basis=str(news.get('basis') or '')[:60], **({'news_event': str(news['event'])[:80]} if news.get('event') else {}))
        if self._demo() and self.sniper['max_spread_points'] is not None and (ask - bid) / point > self.sniper['max_spread_points'] + 1e-9:
            return skip('SPREAD_ABOVE_LIMIT', spread_points=round((ask - bid) / point, 1), max_spread_points=self.sniper['max_spread_points'])
        entry = ask if side == 'BUY' else bid
        direction = 1 if side == 'BUY' else -1
        sl = round_to_tick(r['stop_loss'], info)
        tp1 = round_to_tick(r['tp1'], info)
        use_tp2 = not (self._demo() and self.sniper['take_profit'] == 'TP1')
        tp = round_to_tick(r['tp2'], info) if use_tp2 and _finite(r.get('tp2')) and r['tp2'] > 0 else tp1
        policy = b['POLICY']
        setup.update(entry=entry, sl=sl, tp1=tp1, tp=tp, min_net_rr=float(policy['minNetRR']),
                     max_spread_stop_ratio=float(policy['maxSpreadStopRatio']))
        if abs(entry - sl) > 0:
            setup.update(rr_gross=round(abs(tp - entry) / abs(entry - sl), 2), spread_stop_ratio=round((ask - bid) / abs(entry - sl), 3))
        if abs(entry - float(r['entry'])) > abs(float(r['entry']) - float(r['stop_loss'])) * policy['maxEntryDriftR']:
            return skip('LATE_ENTRY', entry=entry, signal_entry=r['entry'])
        if (entry - sl) * direction <= 0 or (tp - entry) * direction <= 0:
            return skip('PROTECTION_INVALID_AT_MARKET')
        min_distance = max(point, int(getattr(info, 'trade_stops_level', 0) or 0) * point) + (ask - bid)
        if min(abs(entry - sl), abs(tp - entry)) < min_distance:
            return skip('STOPS_TOO_CLOSE')
        order_type = mt5.ORDER_TYPE_BUY if side == 'BUY' else mt5.ORDER_TYPE_SELL
        fee_lot, slip_pts = float(b['QUALITY_FEE_PER_LOT']), float(b['QUALITY_SLIPPAGE_POINTS'])
        equity = float(account.equity)
        cap = self.max_positions()
        open_risk = 0.0
        if cap > 1:
            # Several positions: today's loss + the loss to every open stop + this trade's planned loss must
            # fit inside the daily stop, so every stop being hit at once still respects it.
            try:
                held = mt5.positions_get()
            except Exception:
                held = None
            if held is None:
                return skip('EXPOSURE_UNVERIFIED')
            held = list(held)
            if any(getattr(p, 'symbol', None) == name for p in held):
                return skip('MARKET_ALREADY_HELD')
            if len(held) >= cap:
                return skip('EXPOSURE_LIMIT', open_positions=len(held), max_positions=cap)
            if held:
                daily = self._daily(account, held)
                open_risk = self._open_risk(held)
                if daily is None or open_risk is None:
                    return skip('OPEN_POSITION_RISK_UNVERIFIED')
                if self._daily_loss_stop_enforced() and daily['room_usd'] - open_risk <= 0:
                    return skip('DAILY_ROOM_USED_BY_OPEN_POSITIONS', open_risk_usd=round(open_risk, 2), daily_room_usd=round(daily['room_usd'], 2))
        risk_cap = equity * self.risk_pct() / 100
        if self._daily_loss_stop_enforced():
            risk_cap = min(risk_cap, daily['room_usd'] - open_risk)
        try:
            loss1 = mt5.order_calc_profit(order_type, name, 1.0, entry, sl)
            spread1 = mt5.order_calc_profit(order_type, name, 1.0, entry, entry - direction * (ask - bid))
            slip1 = mt5.order_calc_profit(order_type, name, 1.0, entry, entry - direction * point * slip_pts)
            if None in (loss1, spread1, slip1):
                raise ValueError
            lots, code = size_position(equity=equity, risk_cap_usd=risk_cap, loss_per_lot=abs(float(loss1)),
                                       cost_per_lot=abs(float(spread1)) + abs(float(slip1)) + fee_lot,
                                       vmin=float(info.volume_min), vmax=float(info.volume_max), step=float(info.volume_step))
            if code:
                return skip(code, risk_cap_usd=round(risk_cap, 2))
            loss = mt5.order_calc_profit(order_type, name, lots, entry, sl)
            reward = mt5.order_calc_profit(order_type, name, lots, entry, tp)
            spread = mt5.order_calc_profit(order_type, name, lots, entry, entry - direction * (ask - bid))
            slip = mt5.order_calc_profit(order_type, name, lots, entry, entry - direction * point * slip_pts)
            margin = mt5.order_calc_margin(order_type, name, lots, entry)
            if None in (loss, reward, spread, slip, margin):
                raise ValueError
            plan = evaluate_plan(side=side, bid=bid, ask=ask, entry=entry, sl=sl, tp=tp, equity=equity,
                                 loss=float(loss), reward=float(reward), spread_cost=abs(float(spread)),
                                 slippage_cost=abs(float(slip)), fees=fee_lot * lots, risk_cap_usd=risk_cap,
                                 min_net_rr=float(policy['minNetRR']), max_spread_stop_ratio=float(policy['maxSpreadStopRatio']))
        except (TypeError, ValueError, AttributeError, OverflowError, ZeroDivisionError):
            return skip('RISK_CALCULATION_UNAVAILABLE')
        setup.update(lots=lots, risk_cap_usd=round(risk_cap, 2), margin=round(float(margin), 2) if _finite(float(margin)) else None,
                     margin_free=float(account.margin_free), spread_cost_usd=round(abs(float(spread)), 2),
                     slippage_cost_usd=round(abs(float(slip)), 2), fees_usd=round(fee_lot * lots, 2))
        try:  # the same MT5 figures evaluate_plan used: planned loss = loss to the stop + every cost reserve
            costs = abs(float(spread)) + abs(float(slip)) + fee_lot * lots
            planned = abs(float(loss)) + costs
            setup.update(costs_usd=round(costs, 2), max_loss_usd=round(planned, 2),
                         risk_pct=round(planned / equity * 100, 4) if equity > 0 else None,
                         net_rr=round((float(reward) - costs) / planned, 3) if planned > 0 else None)
        except (TypeError, ValueError, OverflowError, ZeroDivisionError):
            pass
        if not plan['ok']:
            return skip(plan['code'], lots=lots)
        if not _finite(float(margin)) or float(margin) < 0 or float(margin) > float(account.margin_free) * self.policy['maxFreeMarginFraction']:
            return skip('MARGIN', margin=float(margin) if _finite(float(margin)) else None)
        try:
            filling = b['fillings_for'](info)[0]
        except Exception:
            return skip('FILLING_UNVERIFIED')
        trade_id = secrets.token_hex(6)
        env = self.on['environment']
        comment = (COMMENT_PREFIX + env.upper() + '-' + trade_id)[:31]
        request = {'action': mt5.TRADE_ACTION_DEAL, 'symbol': name, 'volume': lots, 'type': order_type, 'price': entry,
                   'sl': sl, 'tp': tp, 'deviation': int(self.policy['maxSlippagePoints']), 'magic': b['MAGIC'],
                   'comment': comment, 'type_time': mt5.ORDER_TIME_GTC, 'type_filling': filling}
        issue = b['request_problem'](request, info, tick, now=now, max_quote_age=b['MT5_MAX_TICK_AGE_SECONDS'])
        if issue:
            return skip(issue)
        with b['_ORDER_LOCK']:
            # Final account-wide checks immediately before the single send.
            if self._stopped() or not self.on:
                return skip('EMERGENCY_STOP_OR_OFF')
            if b['_MT5_ORDER_UNCERTAIN']:
                return skip('PREVIOUS_OUTCOME_UNKNOWN')
            try:
                fresh_positions, fresh_orders = mt5.positions_get(), mt5.orders_get()
            except Exception:
                fresh_positions = fresh_orders = None
            if fresh_positions is None or fresh_orders is None:
                return skip('EXPOSURE_UNVERIFIED')
            if len(fresh_orders) or (cap <= 1 and len(fresh_positions)):
                return skip('EXPOSURE_LIMIT')
            if cap > 1 and (len(fresh_positions) >= cap or any(getattr(p, 'symbol', None) == name for p in fresh_positions)):
                return skip('EXPOSURE_LIMIT', open_positions=len(fresh_positions), max_positions=cap)
            self.log('ORDER_SENDING', trade_id=trade_id, candidate_id=cid, symbol=symbol, mt5_symbol=name, side=side,
                     lots=lots, entry=entry, sl=sl, tp=tp, tp1=tp1 if tp != tp1 else None, comment=comment,
                     environment=env, binding=self.on['binding'], signal_entry=r['entry'],
                     confidence=r.get('confidence'), candle_close=int(r['candle_close']), votes=r.get('votes'),
                     planned_loss_usd=round(plan['planned_loss'], 2), risk_pct=round(plan['risk_pct'], 4),
                     net_rr=round(plan['net_rr'], 3), costs_usd=round(plan['costs'], 2), margin=round(float(margin), 2),
                     daily_room_usd=round(daily['room_usd'], 2),
                     **({'open_risk_usd': round(open_risk, 2), 'open_positions': len(fresh_positions), 'max_positions': cap} if cap > 1 else {}))
            if self._stopped() or not self.on:
                return skip('EMERGENCY_STOP_OR_OFF')
            self._record_setup(setup, 'ORDER_SENT')
            try:
                result = mt5.order_send(request)
            except Exception:
                result = None
        outcome = b['retcode_outcome'](result) if result is not None else 'OUTCOME_UNKNOWN'
        if outcome == 'ACKNOWLEDGED':
            position = int(getattr(result, 'order', 0) or 0)
            try:
                live = [x for x in (mt5.positions_get() or []) if getattr(x, 'magic', None) == b['MAGIC'] and getattr(x, 'comment', None) == comment]
            except Exception:
                live = []
            if len(live) == 1:
                position = int(live[0].ticket)
            self.log('ORDER_FILLED', trade_id=trade_id, position=position, fill_price=float(getattr(result, 'price', entry) or entry),
                     lots=lots, retcode=result.retcode, deal=getattr(result, 'deal', None),
                     evidence='POSITION_VERIFIED' if len(live) == 1 else 'ACKNOWLEDGED_NOT_POSITION_VERIFIED')
            return 'ORDER_FILLED'
        if outcome == 'REJECTED':
            self.log('ORDER_REJECTED', trade_id=trade_id, retcode=result.retcode, broker_comment=str(getattr(result, 'comment', ''))[:80])
            return 'ORDER_REJECTED'
        b['_MT5_ORDER_UNCERTAIN'] = True
        self.log('ORDER_UNKNOWN', trade_id=trade_id, retcode=getattr(result, 'retcode', None))
        self.state, self.reason = 'BLOCKED', 'Order outcome unknown; never retried. Inspect MT5 positions/history.'
        return 'ORDER_OUTCOME_UNKNOWN'
