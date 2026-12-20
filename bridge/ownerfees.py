"""Owner-set round-trip trading cost per lot (owner request, 20 Dec 2026). Module: bridge/ownerfees.py.

Protected entries (manual, Market execution, Sniper and automation) need a known round-trip
commission/fee per 1.00 lot in the account currency. Until now it could only come from the
AURUM_MT5_ROUND_TRIP_FEE_PER_LOT environment setting typed into START_PROTECTED_LOCAL.bat on every
start, so the normal one-click launcher always left Auto DEMO refused with FEE_UNCONFIGURED.

The owner now saves it once from the PC-local app:

* per Exness account (login + server, stored only as a hash), so another account is never assumed
  to cost the same;
* range 0 .. 100 per lot; an explicit 0 is allowed (commission-free account) but is never assumed;
* writes only from the PC-local app (the caller passes ``local_app``) and only with the exact typed
  phrase, e.g. ``SET FEE 0`` or ``SET FEE 7``;
* every change is appended to a private, hash-chained journal (never bundled, never synced);
* the environment setting, when present, still wins (START_PROTECTED_LOCAL.bat keeps working);
* a damaged journal gives "unknown" (entries stay blocked) and refuses changes.

Pure Python; no terminal, orders or credentials.
"""
import hashlib
import json
import math
import os
import threading
import time
from pathlib import Path

FEE_RANGE = (0.0, 100.0)
VERSION = 'owner-fees-v1'
DEFAULT_PATH = Path(__file__).with_name('owner_fees.jsonl')
MAX_JOURNAL_BYTES = 1_000_000


def fmt_fee(value):
    """7 -> '7', 0.4 -> '0.4', 3.505 -> '3.51' (at most two decimals)."""
    return ('%.2f' % float(value)).rstrip('0').rstrip('.') or '0'


def confirm_phrase(value):
    return 'SET FEE %s' % fmt_fee(value)


def account_key(login, server):
    """Stable, non-reversible key for one Exness account; None when no account is bound."""
    if login in (None, '') or not server:
        return None
    return hashlib.sha256(('aurum-owner-fee|%s|%s' % (login, str(server).strip().lower())).encode('utf-8')).hexdigest()[:32]


def _num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _hash(entry):
    body = {k: entry[k] for k in sorted(entry) if k != 'hash'}
    return hashlib.sha256(json.dumps(body, sort_keys=True, separators=(',', ':')).encode('utf-8')).hexdigest()


class OwnerFees:
    def __init__(self, path=DEFAULT_PATH, clock=time.time):
        self.path = Path(path)
        self.clock = clock
        self._lock = threading.Lock()
        self._cache = None   # (mtime_ns, size, state)

    # ------------------------------------------------------------------ journal
    def _load(self):
        """-> {'fees': {key: value}, 'error': str|None, 'last_hash': str, 'history': [...]}."""
        try:
            st = self.path.stat()
        except FileNotFoundError:
            return {'fees': {}, 'error': None, 'last_hash': '', 'history': []}
        except OSError:
            return {'fees': {}, 'error': 'FEE_JOURNAL_UNREADABLE', 'last_hash': '', 'history': []}
        sig = (st.st_mtime_ns, st.st_size)
        if self._cache and self._cache[0] == sig:
            return self._cache[1]
        state = {'fees': {}, 'error': None, 'last_hash': '', 'history': []}
        try:
            if st.st_size > MAX_JOURNAL_BYTES:
                raise ValueError('too large')
            prev = ''
            with open(self.path, 'r', encoding='utf-8') as fh:
                for line in fh:
                    line = line.strip()
                    if not line:
                        continue
                    e = json.loads(line)
                    if (not isinstance(e, dict) or e.get('v') != VERSION or e.get('prev') != prev or e.get('hash') != _hash(e)
                            or not isinstance(e.get('key'), str) or not _num(e.get('fee'))
                            or not FEE_RANGE[0] <= e['fee'] <= FEE_RANGE[1]):
                        raise ValueError('chain')
                    state['fees'][e['key']] = float(e['fee'])
                    state['history'].append({'key': e['key'], 'at': e.get('at'), 'fee': float(e['fee']), 'previous': e.get('previous')})
                    prev = e['hash']
            state['last_hash'] = prev
        except Exception:
            state = {'fees': {}, 'error': 'FEE_JOURNAL_DAMAGED', 'last_hash': '', 'history': []}
        self._cache = (sig, state)
        return state

    def fee_for(self, key):
        """Saved fee for this account, or None (unknown / not set / damaged journal)."""
        if not key:
            return None
        state = self._load()
        if state['error']:
            return None
        return state['fees'].get(key)

    def snapshot(self, key):
        state = self._load()
        mine = [{k: h[k] for k in ('at', 'fee', 'previous')} for h in state['history'] if key and h['key'] == key][-5:] if not state['error'] else []
        return {'version': VERSION, 'range': list(FEE_RANGE), 'journal_error': state['error'],
                'saved_fee_per_lot': None if state['error'] or not key else state['fees'].get(key),
                'recent_changes': mine}

    # ------------------------------------------------------------------ change
    def set(self, key, value, phrase, local_app=False):
        """-> (ok, code, message). Never raises."""
        if local_app is not True:
            return False, 'LOCAL_APP_REQUIRED', 'The trading cost can be changed only from the PC-local app at http://127.0.0.1:8788/app.'
        if not key:
            return False, 'ACCOUNT_REQUIRED', 'Log in to the Exness account first; the cost is saved for that account only.'
        if isinstance(value, str):
            try:
                value = float(value.strip())
            except ValueError:
                value = None
        if not _num(value) or not FEE_RANGE[0] <= value <= FEE_RANGE[1]:
            return False, 'FEE_INVALID', 'Enter a round-trip cost per 1.00 lot between 0 and 100 (account currency).'
        value = round(float(value), 2)
        expected = confirm_phrase(value)
        if not isinstance(phrase, str) or phrase.strip().upper() != expected:
            return False, 'CONFIRM_PHRASE_REQUIRED', 'Type exactly: ' + expected
        with self._lock:
            self._cache = None
            state = self._load()
            if state['error']:
                return False, state['error'], 'The fee journal (bridge/owner_fees.jsonl) is damaged; entries stay blocked. Archive it after review, then set the cost again.'
            previous = state['fees'].get(key)
            entry = {'v': VERSION, 'at': int(self.clock()), 'key': key, 'fee': value, 'previous': previous, 'by': 'owner-local-app', 'prev': state['last_hash']}
            entry['hash'] = _hash(entry)
            fd = os.open(str(self.path), os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
            try:
                os.write(fd, (json.dumps(entry, sort_keys=True, separators=(',', ':')) + '\n').encode('utf-8'))
                os.fsync(fd)
            finally:
                os.close(fd)
            self._cache = None
        return True, 'SAVED', 'Round-trip cost saved for this account: %s per lot.' % fmt_fee(value)


def observed_round_trip_per_lot(deals):
    """Evidence only: MT5 commission+fee actually charged per lot on closed positions.

    ``deals`` are MT5 history deals. Returns {'positions': n, 'median': x|None, 'max': x|None}.
    Never used as the setting by itself; the owner confirms the value.
    """
    by_pos = {}
    for d in deals or ():
        try:
            pid = int(getattr(d, 'position_id', 0) or 0)
            entry = int(getattr(d, 'entry', -1))
            vol = float(getattr(d, 'volume', 0) or 0)
            cost = float(getattr(d, 'commission', 0) or 0) + float(getattr(d, 'fee', 0) or 0)
        except (TypeError, ValueError):
            continue
        if pid <= 0 or not math.isfinite(vol) or not math.isfinite(cost):
            continue
        p = by_pos.setdefault(pid, {'in_vol': 0.0, 'cost': 0.0, 'closed': False})
        p['cost'] += cost
        if entry == 0:
            p['in_vol'] += vol
        elif entry in (1, 3):
            p['closed'] = True
    per_lot = sorted(round(-p['cost'] / p['in_vol'], 2) for p in by_pos.values() if p['closed'] and p['in_vol'] > 0)
    if not per_lot:
        return {'positions': 0, 'median': None, 'max': None}
    mid = per_lot[len(per_lot) // 2] if len(per_lot) % 2 else round((per_lot[len(per_lot) // 2 - 1] + per_lot[len(per_lot) // 2]) / 2, 2)
    return {'positions': len(per_lot), 'median': max(0.0, mid), 'max': max(0.0, per_lot[-1])}
