"""Owner-set risk limits (owner decision, 18 Dec 2026). Module: bridge/ownerlimits.py.

The account owner sets two numbers from the PC-local app:

* ``risk_pct``        risk per trade, % of equity at the stop      (0.1 .. 5)
* ``daily_loss_pct``  daily loss stop, % of the day's start balance (1 .. 80)

One setting is used by every order path that can trade: manual / Market-execution orders, REAL
automation and Sniper AUTO (DEMO and REAL). The 0.10-lot cap per order is NOT part of this setting
and stays fixed.

Safeguards:
* writes only from the PC-local app (the caller passes ``local_app``);
* RAISING a value needs the exact typed phrase, e.g. ``SET DAILY LOSS 20%`` / ``SET RISK 2%``;
  lowering is applied at once (a tighter limit is always allowed);
* every change is appended to a private, hash-chained journal (never bundled, never synced);
* until the owner sets a value (``None`` = not set) every path keeps its own reviewed default: manual
  orders 1% / 3% (bridge/manual_execution_policy.json), automation 0.25% / 1% (autotrade_policy.json).
  Once set, the value applies to all of them;
* the raise / lower decision for a value that is not set yet is made against the STRICTEST default
  (0.25% risk, 1% daily), so anything above it needs the typed phrase;
* a missing journal means "not set" and is reported distinctly as ``REAL_LIMITS_FILE_MISSING``
  (a present-but-empty journal reports ``NOT_SET`` instead); an unreadable, edited or
  out-of-range journal gives the strictest defaults (0.25% / 1%) to every path, never a wider
  limit, and blocks changes. Reading never creates the file; the first successful set does.

Pure Python; no terminal, orders or credentials.
"""
import hashlib
import json
import math
import os
import threading
import time
from pathlib import Path

RISK_RANGE = (0.1, 5.0)
DAILY_RANGE = (1.0, 80.0)
STRICT_DEFAULTS = {'risk_pct': 0.25, 'daily_loss_pct': 1.0}   # baseline for RAISE checks / damaged journal
UNSET = {'risk_pct': None, 'daily_loss_pct': None}
FIELDS = {'risk_pct': RISK_RANGE, 'daily_loss_pct': DAILY_RANGE}
VERSION = 'owner-risk-limits-v1'
DEFAULT_PATH = Path(__file__).with_name('owner_risk_limits.jsonl')
MAX_JOURNAL_BYTES = 2_000_000


def fmt_pct(value):
    """2 -> '2', 0.25 -> '0.25', 20.5 -> '20.5' (at most two decimals)."""
    return ('%.2f' % float(value)).rstrip('0').rstrip('.')


def confirm_phrase(field, value):
    label = 'RISK' if field == 'risk_pct' else 'DAILY LOSS'
    return 'SET %s %s%%' % (label, fmt_pct(value))


def _num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _in_range(field, v):
    lo, hi = FIELDS[field]
    return _num(v) and lo - 1e-12 <= float(v) <= hi + 1e-12 and round(float(v), 2) == float(v)


def _effective(values):
    return {k: (STRICT_DEFAULTS[k] if values.get(k) is None else values[k]) for k in FIELDS}


def _digest(record):
    body = {k: record[k] for k in sorted(record) if k != 'hash'}
    return hashlib.sha256(json.dumps(body, sort_keys=True, separators=(',', ':')).encode('utf-8')).hexdigest()


class OwnerRiskLimits:
    def __init__(self, path=None, clock=time.time):
        self.path = Path(path or os.environ.get('AURUM_RISK_LIMITS_JOURNAL') or DEFAULT_PATH)
        self.now = clock
        self.lock = threading.RLock()
        self.values = dict(UNSET)
        self.prev = ''
        self.seq = 0
        self.updated_at = None
        self.integrity = 'NOT_SET'
        self.history = []
        self._load()

    # ------------------------------------------------------------ journal
    def _load(self):
        with self.lock:
            self.values, self.prev, self.seq, self.updated_at, self.history = dict(UNSET), '', 0, None, []
            try:
                if not self.path.exists():
                    # Distinct diagnostics state (master audit §8): the limits journal file is
                    # absent on this PC. Values stay "not set" (per-path reviewed defaults,
                    # strictest defaults as the raise baseline); nothing is created by reading.
                    self.integrity = 'REAL_LIMITS_FILE_MISSING'
                    return
                raw = self.path.read_bytes()
                if len(raw) > MAX_JOURNAL_BYTES:
                    raise ValueError('too large')
                values, prev, seq, history = dict(UNSET), '', 0, []
                for line in raw.decode('utf-8').splitlines():
                    if not line.strip():
                        continue
                    rec = json.loads(line)
                    if (not isinstance(rec, dict) or rec.get('v') != VERSION or rec.get('prev') != prev
                            or rec.get('seq') != seq + 1 or rec.get('hash') != _digest(rec)
                            or rec.get('field') not in FIELDS or not _in_range(rec['field'], rec.get('value'))):
                        raise ValueError('chain')
                    values[rec['field']] = float(rec['value'])
                    if _effective(values)['daily_loss_pct'] < _effective(values)['risk_pct']:
                        raise ValueError('order')
                    prev, seq = rec['hash'], rec['seq']
                    history.append({k: rec[k] for k in ('seq', 'at', 'field', 'old', 'value', 'direction')})
                self.values, self.prev, self.seq, self.history = values, prev, seq, history[-50:]
                self.updated_at = history[-1]['at'] if history else None
                self.integrity = 'OK' if history else 'NOT_SET'
            except Exception:
                # Never widen on doubt: an edited / unreadable journal gives the safe defaults and
                # blocks further writes until the owner removes or restores the file.
                self.values, self.integrity = dict(STRICT_DEFAULTS), 'JOURNAL_INVALID_DEFAULTS_USED'

    def _append(self, field, old, value, direction):
        rec = {'v': VERSION, 'seq': self.seq + 1, 'prev': self.prev, 'at': round(float(self.now()), 3),
               'field': field, 'old': old, 'value': value, 'direction': direction, 'by': 'owner-local-app'}
        rec['hash'] = _digest(rec)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with open(self.path, 'a', encoding='utf-8') as fh:
            fh.write(json.dumps(rec, sort_keys=True, separators=(',', ':')) + '\n')
            fh.flush()
            os.fsync(fh.fileno())
        self.prev, self.seq, self.updated_at = rec['hash'], rec['seq'], rec['at']
        self.history = (self.history + [{k: rec[k] for k in ('seq', 'at', 'field', 'old', 'value', 'direction')}])[-50:]
        self.integrity = 'OK'

    # ------------------------------------------------------------ API
    def current(self):
        with self.lock:
            return dict(self.values)

    def snapshot(self):
        with self.lock:
            return {'version': VERSION, 'risk_pct': self.values['risk_pct'], 'daily_loss_pct': self.values['daily_loss_pct'],
                    'not_set_means': {'manual': {'risk_pct': 1.0, 'daily_loss_pct': 3.0}, 'automation': dict(STRICT_DEFAULTS)},
                    'strict_defaults': dict(STRICT_DEFAULTS), 'ranges': {k: list(v) for k, v in FIELDS.items()},
                    'max_lots_per_order_fixed': True, 'applies_to': ['manual', 'automation_real', 'sniper_demo', 'sniper_real'],
                    'raise_needs_phrase': {k: 'SET %s <value>%%' % ('RISK' if k == 'risk_pct' else 'DAILY LOSS') for k in FIELDS},
                    'updated_at': self.updated_at, 'integrity': self.integrity, 'history': list(self.history[-10:])}

    def set(self, field, value, phrase=None, local_app=False):
        """Change one limit. Returns (ok, code, message)."""
        with self.lock:
            if not local_app:
                return False, 'LOCAL_APP_REQUIRED', 'Risk limits can be changed only in the PC-local app on this computer.'
            if self.integrity == 'JOURNAL_INVALID_DEFAULTS_USED':
                return False, 'RISK_LIMITS_JOURNAL_INVALID', ('The risk-limit journal failed its integrity check, so the safe defaults '
                                                              '(0.25% / 1%) are in force. Restore or remove bridge/owner_risk_limits.jsonl to change them.')
            if field not in FIELDS:
                return False, 'RISK_LIMIT_UNKNOWN', 'Unknown risk limit.'
            if not _num(value):
                return False, 'RISK_LIMIT_INVALID', 'Enter a number.'
            value = round(float(value), 2)
            lo, hi = FIELDS[field]
            if not lo <= value <= hi:
                name = 'Risk per trade' if field == 'risk_pct' else 'Daily loss limit'
                return False, 'RISK_LIMIT_OUT_OF_RANGE', '%s must be between %s%% and %s%%.' % (name, fmt_pct(lo), fmt_pct(hi))
            nxt = {**self.values, field: value}
            if _effective(nxt)['daily_loss_pct'] < _effective(nxt)['risk_pct']:
                return False, 'RISK_LIMIT_DAILY_BELOW_RISK', ('The daily loss limit cannot be smaller than the risk per trade'
                                                              + (' (set the daily loss limit first; until it is set the strictest 1% applies).' if nxt['daily_loss_pct'] is None else '.'))
            old = self.values[field]
            if value == old:
                return True, 'UNCHANGED', 'No change.'
            baseline = STRICT_DEFAULTS[field] if old is None else old
            direction = 'RAISE' if value > baseline else 'LOWER'
            if direction == 'RAISE':
                want = confirm_phrase(field, value)
                if not isinstance(phrase, str) or phrase.strip() != want:
                    return False, 'CONFIRM_PHRASE_REQUIRED', 'To raise this limit type exactly: %s' % want
            try:
                self._append(field, old, value, direction)
            except OSError:
                return False, 'RISK_LIMITS_WRITE_FAILED', 'The risk-limit journal could not be written; nothing changed.'
            self.values = nxt
            return True, direction, '%s set to %s%%.' % ('Risk per trade' if field == 'risk_pct' else 'Daily loss limit', fmt_pct(value))
