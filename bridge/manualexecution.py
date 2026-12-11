"""Disabled-by-default manual market-entry workflow.

No MT5 import, live adapter, credential store, automatic trading, release unlock,
STOP reset or reconciliation override. Callbacks are trusted backend dependencies,
never fields supplied by a transport request. Tests use fake callbacks only.
"""
from contextlib import contextmanager
from dataclasses import dataclass, asdict
import copy
import hashlib
import json
import math
import os
from pathlib import Path
import re
import secrets
import sqlite3
import threading
import time

# Addendum: server-side submission gate (fail closed) and explicit broker
# outcome-state classification. Pure modules, no network/credentials/execution.
from submissiongate import evaluate_submission_gate
from executionoutcome import classify_outcome

CONTRACT = 'exness-manual-market-v1'
CONSENT = 'EXNESS_REAL_MANUAL_PER_ORDER_V1'
CHECKS = ('permissions', 'broker_size', 'stops', 'costs', 'spread', 'margin', 'exposure', 'daily_loss', 'signal')
STATUSES = ('RESERVED', 'ACKNOWLEDGED', 'REJECTED', 'OUTCOME_UNKNOWN')


class ManualRejected(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def require(ok, code):
    if not ok:
        raise ManualRejected(code)


def finite(n):
    try:
        return type(n) in (int, float) and math.isfinite(n)
    except (OverflowError, ValueError):
        return False


def positive(n):
    return finite(n) and n > 0


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False)


def digest(value):
    return hashlib.sha256(canonical(value).encode()).hexdigest()


def token(value):
    return isinstance(value, str) and re.fullmatch(r'[A-Za-z0-9_-]{16,128}', value) is not None


@dataclass(frozen=True)
class ManualRiskPolicy:
    """All limits must be explicitly supplied by a reviewed backend configuration."""
    symbols: tuple
    max_lots: float
    max_risk_cash: float
    max_risk_pct: float
    max_daily_loss_cash: float
    max_daily_loss_pct: float
    max_margin_fraction: float
    max_spread_stop_ratio: float
    min_net_rr: float
    max_quote_age: float

    def __post_init__(self):
        require(type(self.symbols) is tuple and 0 < len(self.symbols) <= 32
                and all(isinstance(s, str) and re.fullmatch(r'[A-Za-z0-9_.-]{1,40}', s) for s in self.symbols)
                and len(set(self.symbols)) == len(self.symbols), 'POLICY_INVALID')
        require(all(positive(v) for k, v in asdict(self).items() if k != 'symbols'), 'POLICY_INVALID')
        require(self.max_risk_pct <= 100 and self.max_daily_loss_pct <= 100
                and self.max_margin_fraction <= 1 and self.max_quote_age <= 60, 'POLICY_INVALID')

    @property
    def fingerprint(self):
        return digest(asdict(self))


class ManualIntentJournal:
    """Private SQLite ledger plus an OS send lease held across reservation/send/save.

    RESERVED commits before dispatch. A crash leaves an unresolved intent which
    blocks later sends, including from a different process. No record deletion or
    automatic reconciliation API exists. Never open an owner's store in tests.
    """
    def __init__(self, path):
        self.path = Path(path)
        self.lock = threading.Lock()

    @contextmanager
    def lease(self):
        require(self.lock.acquire(blocking=False), 'MANUAL_OPERATION_BUSY')
        stream = db = None
        locked = False
        try:
            self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            # Exclusive private creation; do not truncate an existing journal.
            for path in (self.path, Path(str(self.path) + '.lock')):
                try:
                    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                except FileExistsError:
                    continue
                else:
                    os.close(fd)
            stream = open(str(self.path) + '.lock', 'r+b')
            if os.name == 'nt':
                import msvcrt
                if stream.seek(0, os.SEEK_END) == 0:
                    stream.write(b'0'); stream.flush(); os.fsync(stream.fileno())
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            locked = True
            db = sqlite3.connect(self.path, timeout=0)
            db.execute('PRAGMA synchronous=FULL')
            db.execute('PRAGMA journal_mode=DELETE')
            require(db.execute('PRAGMA quick_check').fetchone() == ('ok',), 'MANUAL_JOURNAL_INVALID')
            version = db.execute('PRAGMA user_version').fetchone()[0]
            tables = db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
            names = {t[0] for t in tables}
            if version == 0 and not names:
                db.execute('CREATE TABLE intents (id TEXT PRIMARY KEY, binding TEXT NOT NULL, request_hash TEXT NOT NULL, status TEXT NOT NULL, result TEXT NOT NULL, created_at REAL NOT NULL, updated_at REAL NOT NULL)')
                db.execute('CREATE TABLE events (seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, payload TEXT NOT NULL, created_at REAL NOT NULL)')
                db.execute('PRAGMA user_version=1'); db.commit()
            else:
                # Preserve legacy journals that only contain the intents table;
                # add the append-only audit-events table when missing.
                require(version == 1 and 'intents' in names, 'MANUAL_JOURNAL_INVALID')
                if 'events' not in names:
                    db.execute('CREATE TABLE events (seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, payload TEXT NOT NULL, created_at REAL NOT NULL)')
                    db.commit()
            require(db.execute('SELECT count(*) FROM intents').fetchone()[0] <= 10000, 'MANUAL_JOURNAL_CAPACITY')
            for row in db.execute('SELECT id,binding,request_hash,status,result FROM intents'):
                require(all(isinstance(x, str) for x in row)
                        and all(re.fullmatch(r'[a-f0-9]{64}', x) for x in row[:3])
                        and row[3] in STATUSES, 'MANUAL_JOURNAL_INVALID')
                result = json.loads(row[4])
                require(isinstance(result, dict) and result.get('status') == row[3]
                        and set(result) <= {'status', 'code', 'broker_ref', 'outcome_state'}
                        and isinstance(result.get('code'), str) and re.fullmatch(r'[A-Z_]{1,64}', result['code'])
                        and (row[3] != 'ACKNOWLEDGED' or token(result.get('broker_ref'))), 'MANUAL_JOURNAL_INVALID')
            for created, updated in db.execute('SELECT created_at,updated_at FROM intents'):
                require(positive(created) and positive(updated), 'MANUAL_JOURNAL_INVALID')
            yield db
        except ManualRejected:
            raise
        except Exception:
            raise ManualRejected('MANUAL_JOURNAL_UNAVAILABLE') from None
        finally:
            if db is not None:
                db.close()
            if stream is not None:
                if locked:
                    if os.name == 'nt':
                        import msvcrt
                        stream.seek(0); msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
                    else:
                        import fcntl
                        fcntl.flock(stream.fileno(), fcntl.LOCK_UN)
                stream.close()
            self.lock.release()

    @staticmethod
    def reserve(db, key, binding, request_hash):
        row = db.execute('SELECT binding,request_hash,result FROM intents WHERE id=?', (key,)).fetchone()
        if row:
            require(row[:2] == (binding, request_hash), 'MANUAL_INTENT_CONFLICT')
            result = json.loads(row[2])
            require(result['status'] not in ('RESERVED', 'OUTCOME_UNKNOWN'), 'MANUAL_RECONCILIATION_REQUIRED')
            return result
        require(not db.execute("SELECT 1 FROM intents WHERE status IN ('RESERVED','OUTCOME_UNKNOWN') LIMIT 1").fetchone(), 'MANUAL_RECONCILIATION_REQUIRED')
        require(db.execute('SELECT count(*) FROM intents').fetchone()[0] < 10000, 'MANUAL_JOURNAL_CAPACITY')
        at = time.time()
        require(positive(at), 'MANUAL_CLOCK_INVALID')
        db.execute('INSERT INTO intents VALUES (?,?,?,?,?,?,?)', (key, binding, request_hash, 'RESERVED', canonical({'status': 'RESERVED', 'code': 'DISPATCH_NOT_CONFIRMED'}), at, at))
        db.commit()  # Must survive process death before/after the native call.
        return None

    @staticmethod
    def finish(db, key, result):
        require(result.get('status') in STATUSES[1:], 'MANUAL_RESULT_INVALID')
        require(db.execute('UPDATE intents SET status=?,result=?,updated_at=? WHERE id=? AND status=?',
                           (result['status'], canonical(result), time.time(), key, 'RESERVED')).rowcount == 1, 'MANUAL_JOURNAL_INVALID')
        db.commit()

    @staticmethod
    def record_event(db, kind, payload, clock):
        """Append a single immutable audit event. Never UPDATE/DELETE.

        Addendum section E: separate durable records for market observations,
        sniper alerts, proposed order levels, human confirmation, authorization
        decisions, order requests, broker responses, verified outcomes and
        reconciliation events. Secrets (session, grant, binding) are never stored.
        """
        require(isinstance(kind, str) and kind and isinstance(payload, dict), 'MANUAL_EVENT_INVALID')
        require(positive(clock), 'MANUAL_CLOCK_INVALID')
        db.execute('INSERT INTO events (kind, payload, created_at) VALUES (?,?,?)',
                   (kind, canonical(payload), clock))


class ManualExecution:
    """Account-bound grant -> preview -> one explicitly confirmed market entry.

    release() defaults closed. step_up(), context(), plan() and dispatch() must
    be backend-owned. No production instance or broker adapter is installed by
    this module. Successful mocked dispatch is not proof of a live fill.
    """
    def __init__(self, *, journal, policy, context, plan, dispatch, step_up=None,
                 release=lambda: False, clock=time.time):
        require(type(policy) is ManualRiskPolicy, 'POLICY_INVALID')
        self.journal, self.policy = journal, policy
        self.context, self.plan, self.dispatch = context, plan, dispatch
        self.step_up, self.release, self.now = step_up, release, clock
        self.guard = threading.RLock()
        self.grants, self.previews = {}, {}
        self.broken = False
        self.last_clock = None
        self.generation = 0

    def _time(self):
        now = self.now()
        if not (finite(now) and (self.last_clock is None or now >= self.last_clock)):
            self.broken = True
            self.grants.clear(); self.previews.clear()
            raise ManualRejected('MANUAL_CLOCK_INVALID')
        self.last_clock = now
        return now

    def _context(self, session):
        require(self.release() is True, 'MANUAL_RELEASE_DISABLED')
        require(not self.broken, 'MANUAL_RECONCILIATION_REQUIRED')
        require(token(session), 'MANUAL_SESSION_REQUIRED')
        try:
            c = copy.deepcopy(self.context(session))
        except Exception:
            raise ManualRejected('MANUAL_CONTEXT_UNAVAILABLE') from None
        now = self._time()
        require(isinstance(c, dict) and c.get('broker') == 'EXNESS' and c.get('environment') == 'real'
                and c.get('currency') == 'USD' and c.get('verified') is True
                and c.get('connected') is True and c.get('permissions') is True
                and c.get('local_persistent_transport') is True, 'MANUAL_ACCOUNT_UNVERIFIED')
        require(c.get('stopped') is False and type(c.get('stop_generation')) is int and c['stop_generation'] >= 0, 'MANUAL_STOPPED')
        require(token(c.get('binding')) and token(c.get('session_ref'))
                and finite(c.get('expires_at')) and c['expires_at'] > now, 'MANUAL_SESSION_EXPIRED')
        return c

    def _binding(self, c):
        return digest({k: c[k] for k in ('broker', 'environment', 'currency', 'binding', 'session_ref', 'stop_generation')})

    def revoke(self, session):
        # Deliberately does not wait on provider I/O / the operation lock.
        # One active operator generation; conservative invalidation of all
        # outstanding grants also prevents concurrent-tab authority surviving.
        self.generation += 1
        self.grants.clear()
        self.previews.clear()

    def _prune(self):
        now = self._time()
        self.grants = {k: v for k, v in self.grants.items() if v['expires_at'] > now}
        self.previews = {k: v for k, v in self.previews.items() if v['expires_at'] > now}

    def grant(self, session, *, consent, proof):
        with self.guard:
            self.revoke(session)
            require(consent == CONSENT and self.step_up is not None, 'MANUAL_STEP_UP_REQUIRED')
            generation = self.generation
            policy_hash = self.policy.fingerprint
            c = self._context(session)
            try:
                verified = self.step_up(session, proof, self._binding(c), policy_hash)
            except Exception:
                raise ManualRejected('MANUAL_STEP_UP_REJECTED') from None
            require(verified is True and generation == self.generation, 'MANUAL_STEP_UP_REJECTED')
            after = self._context(session)
            require(self._binding(c) == self._binding(after) and policy_hash == self.policy.fingerprint, 'MANUAL_IDENTITY_OR_POLICY_CHANGED')
            self._prune()
            require(len(self.grants) < 128, 'MANUAL_GRANT_CAPACITY')
            ref = secrets.token_urlsafe(32)
            self.grants[ref] = {'session': session, 'binding': self._binding(c), 'generation': generation, 'policy_hash': self.policy.fingerprint,
                                'expires_at': min(c['expires_at'], after['expires_at'], self._time() + 300)}
            return {'contract': CONTRACT, 'grant': ref, 'expires_at': self.grants[ref]['expires_at'],
                    'action': 'MARKET_ENTRY', 'policy_hash': self.policy.fingerprint,
                    'per_order_confirmation': True}

    def _authorized(self, session, ref):
        try:
            c = self._context(session)
        except Exception:
            self.revoke(session)
            raise
        g = self.grants.get(ref) if isinstance(ref, str) else None
        if not (g and g['generation'] == self.generation and g['policy_hash'] == self.policy.fingerprint and g['session'] == session and self._time() < g['expires_at']
                and g['binding'] == self._binding(c)):
            self.revoke(session)
            raise ManualRejected('MANUAL_AUTHORIZATION_EXPIRED_OR_CHANGED')
        return c, g

    def _plan(self, session, request):
        require(isinstance(request, dict) and set(request) == {'symbol', 'side', 'lots', 'sl', 'tp'}
                and request.get('symbol') in self.policy.symbols and request.get('side') in ('BUY', 'SELL')
                and all(positive(request.get(k)) for k in ('lots', 'sl', 'tp')), 'MANUAL_REQUEST_INVALID')
        try:
            p = copy.deepcopy(self.plan(session, copy.deepcopy(request)))
        except Exception:
            raise ManualRejected('MANUAL_PLAN_UNAVAILABLE') from None
        fields = {'symbol', 'side', 'lots', 'sl', 'tp', 'price', 'risk_cash', 'risk_pct', 'daily_loss_cash',
                  'daily_loss_pct', 'margin_fraction', 'spread_stop_ratio', 'net_rr', 'quote_at',
                  'signal_expires_at', 'signal_ref', 'checks'}
        require(isinstance(p, dict) and set(p) == fields and all(p.get(k) == v for k, v in request.items()), 'MANUAL_PLAN_INVALID')
        require(isinstance(p['checks'], dict) and set(p['checks']) == set(CHECKS)
                and all(v is True for v in p['checks'].values()), 'MANUAL_BACKEND_CHECK_FAILED')
        require(all(positive(p[k]) for k in ('lots', 'sl', 'tp', 'price', 'risk_cash', 'risk_pct', 'net_rr'))
                and all(finite(p[k]) and p[k] >= 0 for k in ('daily_loss_cash', 'daily_loss_pct', 'margin_fraction', 'spread_stop_ratio')),
                'MANUAL_PLAN_INVALID')
        now = self._time()
        require(finite(p['quote_at']) and 0 <= now - p['quote_at'] <= self.policy.max_quote_age
                and finite(p['signal_expires_at']) and p['signal_expires_at'] > now
                and token(p['signal_ref']), 'MANUAL_MARKET_EVIDENCE_EXPIRED')
        require((p['sl'] < p['price'] < p['tp']) if p['side'] == 'BUY' else (p['tp'] < p['price'] < p['sl']), 'MANUAL_PROTECTION_INVALID')
        require(p['lots'] <= self.policy.max_lots and p['risk_cash'] <= self.policy.max_risk_cash
                and p['risk_pct'] <= self.policy.max_risk_pct
                and p['daily_loss_cash'] + p['risk_cash'] <= self.policy.max_daily_loss_cash
                and p['daily_loss_pct'] + p['risk_pct'] <= self.policy.max_daily_loss_pct
                and p['margin_fraction'] <= self.policy.max_margin_fraction
                and p['spread_stop_ratio'] <= self.policy.max_spread_stop_ratio
                and p['net_rr'] >= self.policy.min_net_rr, 'MANUAL_RISK_LIMIT')
        return p

    @staticmethod
    def _facts(plan):
        # A newer timestamp alone does not change an otherwise exact preview.
        return {k: v for k, v in plan.items() if k != 'quote_at'}

    def preview(self, session, ref, request):
        with self.guard:
            c, g = self._authorized(session, ref)
            p = self._plan(session, request)
            after, _ = self._authorized(session, ref)
            require(self._binding(c) == self._binding(after), 'MANUAL_IDENTITY_CHANGED')
            self._prune()
            require(len(self.previews) < 128, 'MANUAL_PREVIEW_CAPACITY')
            key = secrets.token_urlsafe(32)
            expires = min(g['expires_at'], c['expires_at'], after['expires_at'], self._time()+30, p['signal_expires_at'])
            self.previews[key] = {'session': session, 'grant': ref, 'binding': self._binding(c),
                                  'expires_at': expires, 'request': copy.deepcopy(request), 'plan': p}
            return {'contract': CONTRACT, 'preview_id': key, 'expires_at': expires,
                    'policy_hash': self.policy.fingerprint, 'plan': copy.deepcopy(p),
                    'order_sent': False, 'confirmation_required': True}

    def submit(self, session, ref, preview_id, *, confirmed, volume=None):
        with self.guard:
            require(confirmed is True, 'MANUAL_CONFIRMATION_REQUIRED')
            c, g = self._authorized(session, ref)
            p = self.previews.get(preview_id) if isinstance(preview_id, str) else None
            require(p and p['session'] == session and p['grant'] == ref and p['binding'] == self._binding(c), 'MANUAL_PREVIEW_REQUIRED')
            require(self._time() < p['expires_at'], 'MANUAL_PREVIEW_EXPIRED')
            # A confirmation is bound to the exact ticket volume; a changed volume
            # invalidates the previous confirmation and forces a fresh review.
            if volume is not None:
                require(volume == p['request']['lots'], 'MANUAL_VOLUME_MISMATCH')
            now = self._time()
            # Section C: server-side submission gate — fail closed on any missing or
            # unavailable check. Connectivity is never treated as a transaction.
            gate_code = evaluate_submission_gate(c, {**p['request'], 'plan': p['plan']}, g,
                                                 self.policy, now, confirmed=True,
                                                 allowed_modes=('real',), binding=self._binding(c))
            require(gate_code is None, gate_code or 'MANUAL_GATE_FAILED')
            key = digest(preview_id)
            request_hash = digest({'binding': p['binding'], 'policy': self.policy.fingerprint, 'facts': self._facts(p['plan'])})
            with self.journal.lease() as db:
                cached = self.journal.reserve(db, key, p['binding'], request_hash)
                if cached is not None:
                    return {**cached, 'replayed': True, 'intent_id': key}
                plan = p['plan']
                # Section E: append-only audit records for the full lifecycle.
                self.journal.record_event(db, 'market_observation',
                    {'symbol': plan['symbol'], 'quote_at': plan['quote_at'], 'price': plan['price'],
                     'source': 'broker_quote_reference'}, now)
                self.journal.record_event(db, 'sniper_alert',
                    {'signal_ref': plan['signal_ref'], 'signal_expires_at': plan['signal_expires_at'],
                     'symbol': plan['symbol']}, now)
                self.journal.record_event(db, 'proposed_order',
                    {'symbol': plan['symbol'], 'side': plan['side'], 'lots': plan['lots'], 'sl': plan['sl'],
                     'tp': plan['tp'], 'price': plan['price'], 'order_type': 'MARKET'}, now)
                self.journal.record_event(db, 'authorization_decision',
                    {'policy_hash': self.policy.fingerprint, 'action': 'MARKET_ENTRY'}, now)
                self.journal.record_event(db, 'human_confirmation', {'confirmed': True}, now)
                self.journal.record_event(db, 'order_request',
                    {'intent_id': key, 'request_hash': request_hash}, now)
                try:
                    # Fresh backend evidence after durable reservation and directly
                    # before dispatch; no provider I/O is hidden after this check.
                    fresh = self._plan(session, p['request'])
                    current, _ = self._authorized(session, ref)
                    require(self._facts(fresh) == self._facts(p['plan']), 'MANUAL_PREVIEW_CHANGED')
                    require(self._binding(current) == p['binding'] and self._time() < p['expires_at'], 'MANUAL_PREVIEW_EXPIRED_OR_CHANGED')
                except Exception:
                    self.journal.record_event(db, 'reconciliation_event',
                        {'intent_id': key, 'reason': 'FINAL_VALIDATION_FAILED'}, self._time())
                    self.journal.finish(db, key, {'status': 'REJECTED', 'code': 'FINAL_VALIDATION_FAILED'})
                    raise ManualRejected('MANUAL_FINAL_VALIDATION_FAILED') from None
                try:
                    ack = self.dispatch(copy.deepcopy(fresh), key, request_hash)
                    # Section D: a broker response alone is never proof of a fill.
                    # Classify only against exact echoed intent/request evidence.
                    state = classify_outcome(ack, key, request_hash, fresh['lots'])
                    broker_ref = ack.get('broker_ref') if isinstance(ack, dict) else None
                    outcome = ack.get('outcome') if isinstance(ack, dict) else None
                    self.journal.record_event(db, 'broker_response',
                        {'intent_id': key, 'outcome': outcome, 'broker_ref': broker_ref}, self._time())
                    if state == 'FILLED':
                        internal, code = 'ACKNOWLEDGED', 'MATCHED_FILL'
                    elif state == 'REJECTED':
                        internal, code = 'REJECTED', 'BROKER_REJECTED_NO_RETRY'
                    elif state == 'PARTIALLY_FILLED':
                        internal, code = 'OUTCOME_UNKNOWN', 'PARTIAL_FILL_NOT_VERIFIED'
                    else:
                        internal, code = 'OUTCOME_UNKNOWN', 'BROKER_EVIDENCE_UNVERIFIED'
                    result = {'status': internal, 'code': code, 'outcome_state': state, 'broker_ref': broker_ref}
                    self.journal.record_event(db, 'verified_outcome',
                        {'intent_id': key, 'outcome_state': state, 'broker_ref': broker_ref}, self._time())
                except Exception:
                    self.journal.record_event(db, 'reconciliation_event',
                        {'intent_id': key, 'reason': 'DISPATCH_OUTCOME_UNKNOWN'}, self._time())
                    result = {'status': 'OUTCOME_UNKNOWN', 'code': 'DISPATCH_OUTCOME_UNKNOWN', 'outcome_state': 'OUTCOME_UNKNOWN'}
                if result['status'] == 'OUTCOME_UNKNOWN':
                    self.journal.record_event(db, 'reconciliation_event',
                        {'intent_id': key, 'reason': result['code']}, self._time())
                try:
                    self.journal.finish(db, key, result)
                except Exception:
                    self.broken = True
                    self.revoke(session)
                    raise ManualRejected('MANUAL_OUTCOME_UNKNOWN_JOURNAL_FAILED') from None
                if result['status'] == 'OUTCOME_UNKNOWN':
                    self.revoke(session)
                return {**result, 'intent_id': key, 'replayed': False}
