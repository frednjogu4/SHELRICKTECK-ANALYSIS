"""Read-only MT5 readiness review and session-bound operator attestations.
No order_send, login, terminal setting change or execution-policy override.
Passing order_check is validation only (success retcode 0), never a fill.
"""
import hashlib
import json
import math
import os
import secrets
import threading
import time
from pathlib import Path


class ReviewRejected(Exception):
    pass


def number(value, positive=False):
    return type(value) in (int, float) and math.isfinite(value) and (not positive or value > 0)


class SupervisorGate:
    def __init__(self, *, context, validate, audit, clock=time.time):
        self.context, self.validate, self.audit, self.now = context, validate, audit, clock
        self.lock = threading.RLock()
        self.reviews = {}
        self.generation = 0

    def report(self):
        c = self.context()
        checks = []
        def add(name, passed, code, action):
            checks.append({'name': name, 'status': 'PASSED' if passed is True else 'FAILED' if passed is False else 'UNKNOWN', 'code': code, 'action': action})
        add('identity', c.get('identity_verified'), 'ACCOUNT_IDENTITY_UNVERIFIED', 'Connect explicitly to the expected Exness account.')
        add('connection', c.get('connected'), 'MT5_DISCONNECTED', 'Inspect MT5 connection; refresh diagnostics. No automatic login.')
        add('mode', c.get('environment') == 'demo', 'DEMO_VERIFICATION_REQUIRED', 'Use an explicitly verified DEMO account for validation.')
        for flag, expected, code in [('terminal_trade_allowed', True, 'TERMINAL_PERMISSION_OFF'), ('terminal_tradeapi_disabled', False, 'PYTHON_API_DISABLED'),
                                     ('account_trade_allowed', True, 'ACCOUNT_PERMISSION_OFF'), ('account_trade_expert', True, 'ACCOUNT_EXPERT_PERMISSION_OFF')]:
            value = c.get(flag)
            add(flag, value == expected if isinstance(value, bool) else None, code, 'Review the terminal/account permission locally; this app changes no setting.')
        add('snapshot', c.get('snapshot_complete'), 'POSITIONS_OR_ORDERS_UNVERIFIED', 'Refresh positions and pending orders.')
        add('flat', c.get('flat'), 'EXPOSURE_REQUIRES_REVIEW', 'Inspect existing positions and pending orders in MT5.')
        add('outcome', c.get('outcome_known'), 'OUTCOME_RECONCILIATION_REQUIRED', 'Reconcile unknown outcomes against broker history; do not retry.')
        add('currency', c.get('currency') == 'USD', 'USD_ACCOUNT_REQUIRED', 'USD-only validation; no inferred currency conversion.')
        add('costs', c.get('costs_verified'), 'COSTS_UNVERIFIED', 'Configure verified round-trip fees privately on the bridge.')
        add('release', c.get('release_enabled'), 'RELEASE_EXECUTION_UNAVAILABLE', 'Execution release checklist is incomplete; operator review cannot override it.')
        add('manual_entries', c.get('manual_entries_enabled'), 'MANUAL_ENTRY_ENGINE_DISABLED', 'Complete independent release verification; a browser flag cannot enable the engine.')
        add('manual_closes', c.get('manual_closes_enabled'), 'MANUAL_CLOSE_ENGINE_DISABLED', 'Manual close engine is unavailable; inspect/manage positions in MT5.')
        add('capabilities', c.get('capabilities_verified'), 'EXECUTION_CAPABILITIES_INCOMPLETE', 'Complete and independently test entries, order amendments, partial closes and automation adapters.')
        stopped = c.get('stopped')
        add('stop', not stopped if isinstance(stopped, bool) else None, 'EMERGENCY_STOP' if stopped is True else 'STOP_STATE_UNVERIFIED', 'Use explicit Release Stop review; restart never clears a STOP.')
        blockers = [r for r in checks if r['status'] != 'PASSED']
        # Readiness is deliberately not EXECUTING. Only an actual acknowledged request is executing.
        return {'schema': 'supervisor-gate-v1', 'observed_at': self.now(), 'state': 'EMERGENCY_STOP' if stopped is True else 'READ_ONLY',
                'connection': 'CONNECTED' if c.get('identity_verified') is True and c.get('connected') is True else 'DISCONNECTED',
                'checks': checks, 'blockers': [r['code'] for r in blockers], 'stop_latched': stopped,
                'code': 'EMERGENCY_STOP' if stopped is True else blockers[0]['code'] if blockers else 'OPERATOR_AUTHORIZATION_REQUIRED',
                'execution_authorized': False, 'note': 'Readiness is not execution authority. order_check sends no order and cannot prove a fill.'}

    def review(self, msg, session):
        if not session:
            raise ReviewRejected('PERSISTENT_AUTHENTICATED_SOCKET_REQUIRED')
        with self.lock:
            generation = self.generation
            before = self.context()
            # Diagnostics remain visible even while STOP/release are blocking.
            allowed = ['identity_verified', 'connected', 'terminal_trade_allowed', 'account_trade_allowed', 'account_trade_expert',
                       'snapshot_complete', 'flat', 'outcome_known', 'costs_verified']
            if before.get('environment') != 'demo' or before.get('terminal_tradeapi_disabled') is not False or before.get('currency') != 'USD' or any(before.get(k) is not True for k in allowed):
                raise ReviewRejected('DEMO_VALIDATION_PREREQUISITES_FAILED')
            result = self.validate(msg)
            after = self.context()
            if before != after or generation != self.generation:
                raise ReviewRejected('CONTEXT_CHANGED_DURING_VALIDATION')
            if result.get('ok') is not True:
                self.audit({'event': 'ORDER_CHECK_REJECTED', 'at': self.now(), 'retcode': result.get('retcode')})
                raise ReviewRejected(result.get('code', 'ORDER_CHECK_REJECTED'))
            token = secrets.token_urlsafe(32)
            proof = {'id': token, 'session': session, 'binding': before['binding'], 'context': before, 'at': self.now(),
                     'expires_at': self.now() + 60, 'validation': result}
            self.reviews = {k: v for k, v in self.reviews.items() if self.now() <= v['expires_at']}
            if len(self.reviews) >= 32:
                raise ReviewRejected('REVIEW_LIMIT_REACHED')
            self.reviews[token] = proof
            self.audit({'event': 'ORDER_CHECK_PASSED', 'at': self.now(), **result})
            return {'review_id': token, 'expires_at': proof['expires_at'], 'validation': result, 'execution_authorized': False}

    def signoff(self, msg, session):
        with self.lock:
            proof = self.reviews.pop(str(msg.get('review_id', '')), None)
            if msg.get('confirmed') is not True or not proof or proof['session'] != session or not 0 <= self.now() - proof['at'] <= 60:
                raise ReviewRejected('FRESH_OPERATOR_REVIEW_REQUIRED')
            if self.context() != proof['context']:
                raise ReviewRejected('AUTHORIZATION_CONTEXT_CHANGED')
            # Store no raw login, server, credential, challenge or session token.
            record = {'event': 'OPERATOR_DIAGNOSTIC_SIGNOFF', 'at': self.now(), 'account_fingerprint': hashlib.sha256(proof['binding'].encode()).hexdigest(),
                      'validation': proof['validation'], 'execution_authorized': False}
            self.audit(record)
            return {**record, 'code': 'SIGNOFF_RECORDED_NOT_EXECUTION_AUTHORITY'}

    def revoke(self):
        # STOP must not wait for a slow order_check/audit while a review holds its lock.
        self.generation += 1
        self.reviews = {}


def append_audit(path, record):
    """Private append-only, fsynced diagnostic audit. Failure must propagate to caller."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and path.stat().st_size > 5_000_000:
        raise OSError('AUDIT_FULL')
    line = json.dumps(record, allow_nan=False) + '\n'
    fd = os.open(path, os.O_CREAT | os.O_APPEND | os.O_WRONLY, 0o600)
    with os.fdopen(fd, 'a', encoding='utf-8') as stream:
        stream.write(line)
        stream.flush()
        os.fsync(stream.fileno())
