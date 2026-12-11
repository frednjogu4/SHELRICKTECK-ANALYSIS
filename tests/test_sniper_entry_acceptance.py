"""Sniper Entry addendum acceptance tests — controlled, no real account.

Every scenario uses fake callbacks and a private in-memory/local SQLite journal.
No MT5, no credentials, no network, no broker adapter. Successful mocked dispatch
is explicitly NOT proof of a live fill.
"""

import json
import os
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'bridge'))
from manualexecution import (ManualExecution, ManualIntentJournal, ManualRejected,
                             ManualRiskPolicy, CONSENT, CHECKS)
from submissiongate import evaluate_submission_gate
from executionoutcome import classify_outcome, OUTCOME_STATES
from sniperalert import build_signal, validate_signal, INFORMATIONAL_LABEL, SIGNAL_STATUSES


class SniperEntryAcceptanceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'manual.sqlite3'
        self.clock = 1800000000.0
        self.session = 'fixture-session-123456789'
        self.ctx = {'broker': 'EXNESS', 'environment': 'real', 'currency': 'USD',
                    'verified': True, 'connected': True, 'permissions': True,
                    'local_persistent_transport': True, 'stopped': False, 'stop_generation': 0,
                    'binding': 'fixture-binding-123456789', 'session_ref': 'fixture-reference-123456789',
                    'expires_at': self.clock + 900}
        self.request = {'symbol': 'EURUSD', 'side': 'BUY', 'lots': 0.01, 'sl': 99.0, 'tp': 104.0}
        self.facts = {**self.request, 'price': 100.0, 'risk_cash': 1.0, 'risk_pct': 0.1,
                      'daily_loss_cash': 0.0, 'daily_loss_pct': 0.0, 'margin_fraction': 0.1,
                      'spread_stop_ratio': 0.01, 'net_rr': 3.0, 'quote_at': self.clock,
                      'signal_expires_at': self.clock + 100, 'signal_ref': 'fixture-signal-123456789',
                      'checks': {k: True for k in CHECKS}}
        self.policy = ManualRiskPolicy(symbols=('EURUSD',), max_lots=0.01, max_risk_cash=2.0,
                                       max_risk_pct=0.25, max_daily_loss_cash=10.0, max_daily_loss_pct=1.0,
                                       max_margin_fraction=0.8, max_spread_stop_ratio=0.2, min_net_rr=2.0,
                                       max_quote_age=5)
        self.calls = []
        self.dispatch = lambda plan, intent, rh: (
            self.calls.append((plan, intent, rh)) or
            {'intent_id': intent, 'request_hash': rh, 'outcome': 'FILLED',
             'lots': plan['lots'], 'price': plan['price'], 'broker_ref': 'brk-' + intent[:16]})
        self.engine = self.make_engine()

    def make_engine(self):
        return ManualExecution(journal=ManualIntentJournal(self.path), policy=self.policy,
                               context=lambda s: self.ctx, plan=lambda s, r: self.facts,
                               dispatch=self.dispatch, step_up=lambda s, proof, binding, ph: True,
                               release=lambda: True, clock=lambda: self.clock)

    def grant(self):
        return self.engine.grant(self.session, consent=CONSENT, proof='mock-factor')['grant']

    def preview(self):
        ref = self.grant()
        return ref, self.engine.preview(self.session, ref, self.request)['preview_id']

    def submit(self, ref, preview, **kw):
        return self.engine.submit(self.session, ref, preview, confirmed=True, **kw)

    def assert_code(self, code, fn):
        with self.assertRaises(ManualRejected) as cm:
            fn()
        self.assertEqual(cm.exception.code, code)

    # --- A. Signal alert data model -------------------------------------
    def test_alert_carries_full_informational_model_and_cannot_be_an_order(self):
        alert = build_signal(symbol='EUR/USD', timeframe='M5', side='BUY', entry=1.1,
                             stop_loss=1.09, tp1=1.12, tp2=1.13, rr=2.1,
                             candle_close_at=1800000000000, source='fixture',
                             current_quote=1.1, quote_timestamp=1800000000000,
                             rationale='closed-bar breakout', indicators={'atr': 0.001},
                             confidence=None)
        validate_signal(alert)
        self.assertFalse(alert['execution_eligible'])
        self.assertEqual(alert['informational_label'], INFORMATIONAL_LABEL)
        self.assertEqual(alert['status'], 'ACTIVE')
        self.assertIn(alert['status'], SIGNAL_STATUSES)
        # An alert is information, not an execution request.
        self.assertNotIn('submit', alert)
        self.assertNotIn('order', alert)
        self.assertNotIn('execute', alert)

    def test_alert_proposed_prices_are_reference_not_confirmed_execution(self):
        alert = build_signal(symbol='EUR/USD', timeframe='M5', side='SELL', entry=1.2,
                             stop_loss=1.21, tp1=1.18, tp2=1.17, rr=2.0,
                             candle_close_at=1800000000000, source='fixture')
        self.assertIn('INFORMATIONAL SIGNAL', alert['informational_label'])
        self.assertIn('not a fill', alert['evidence']['notice'].lower())

    # --- F. Acceptance criteria -----------------------------------------
    def test_alerts_cannot_submit_orders(self):
        ref = self.grant()
        # A raw signal/alert has no execution path; submit requires a preview_id.
        self.assert_code('MANUAL_PREVIEW_REQUIRED',
                         lambda: self.engine.submit(self.session, ref, 'not-a-preview-123456789', confirmed=True))
        self.assertEqual(self.calls, [])

    def test_expired_alerts_cannot_populate_confirmation(self):
        ref = self.grant()
        self.facts['signal_expires_at'] = self.clock - 1
        self.assert_code('MANUAL_MARKET_EVIDENCE_EXPIRED',
                         lambda: self.engine.preview(self.session, ref, self.request))
        self.assertEqual(self.calls, [])

    def test_changing_account_invalidates_confirmation(self):
        ref, preview = self.preview()
        self.ctx['binding'] = 'different-binding-123456789'
        self.assert_code('MANUAL_AUTHORIZATION_EXPIRED_OR_CHANGED', lambda: self.submit(ref, preview))
        self.assertEqual(self.calls, [])

    def test_changing_volume_invalidates_confirmation(self):
        ref, preview = self.preview()
        # A different ticket volume cannot ride the previous confirmation.
        self.assert_code('MANUAL_VOLUME_MISMATCH', lambda: self.submit(ref, preview, volume=0.02))
        self.assertEqual(self.calls, [])
        # The originally confirmed volume still executes under its own confirmation.
        result = self.submit(ref, preview)
        self.assertEqual(result['status'], 'ACKNOWLEDGED')
        self.assertEqual(len(self.calls), 1)

    def test_revoked_authorization_blocks_submission(self):
        ref, preview = self.preview()
        self.engine.revoke(self.session)
        self.assert_code('MANUAL_AUTHORIZATION_EXPIRED_OR_CHANGED', lambda: self.submit(ref, preview))
        self.assertEqual(self.calls, [])

    def test_emergency_stop_blocks_submission(self):
        ref, preview = self.preview()
        self.ctx['stopped'] = True
        self.assert_code('MANUAL_STOPPED', lambda: self.submit(ref, preview))
        self.assertEqual(self.calls, [])

    def test_stale_quote_blocks_submission(self):
        ref, preview = self.preview()
        self.facts['quote_at'] = self.clock - 10
        # The final re-validation blocks the stale quote (fail closed, no dispatch).
        with self.assertRaises(ManualRejected):
            self.submit(ref, preview)
        self.assertEqual(self.calls, [])

    def test_duplicate_requests_are_rejected(self):
        ref, preview = self.preview()
        r1 = self.submit(ref, preview)
        self.assertEqual(r1['status'], 'ACKNOWLEDGED')
        r2 = self.submit(ref, preview)
        self.assertTrue(r2['replayed'])
        self.assertEqual(r2['intent_id'], r1['intent_id'])
        # Exactly one dispatch occurred — the duplicate was not resent.
        self.assertEqual(len(self.calls), 1)

    def test_partial_fill_not_reported_as_complete(self):
        ref, preview = self.preview()

        def partial(plan, intent, rh):
            self.calls.append((plan, intent, rh))
            return {'intent_id': intent, 'request_hash': rh, 'outcome': 'PARTIAL',
                    'lots': plan['lots'] / 2, 'price': plan['price'], 'broker_ref': 'brk-' + intent[:16]}

        self.engine.dispatch = partial
        result = self.submit(ref, preview)
        self.assertEqual(result['outcome_state'], 'PARTIALLY_FILLED')
        # Partial fills are never reported as ACKNOWLEDGED/FILLED.
        self.assertEqual(result['status'], 'OUTCOME_UNKNOWN')

    def test_timeout_results_in_outcome_unknown(self):
        # A transport timeout and an explicit TIMEOUT outcome must both be uncertain.
        # Each scenario uses a fresh, isolated journal because an OUTCOME_UNKNOWN
        # correctly latches the engine into reconciliation (no auto-resubmit).
        def make(dispatch):
            path = Path(self.tmp.name) / ('to-' + os.urandom(4).hex() + '.sqlite3')
            return ManualExecution(journal=ManualIntentJournal(path), policy=self.policy,
                                   context=lambda s: self.ctx, plan=lambda s, r: self.facts,
                                   dispatch=dispatch, step_up=lambda s, p, b, ph: True,
                                   release=lambda: True, clock=lambda: self.clock)

        eng = make(lambda plan, intent, rh: (_ for _ in ()).throw(TimeoutError('broker timeout')))
        ref = eng.grant(self.session, consent=CONSENT, proof='mock-factor')['grant']
        preview = eng.preview(self.session, ref, self.request)['preview_id']
        res = eng.submit(self.session, ref, preview, confirmed=True)
        self.assertEqual(res['status'], 'OUTCOME_UNKNOWN')
        self.assertEqual(res['outcome_state'], 'OUTCOME_UNKNOWN')

        eng2 = make(lambda plan, intent, rh: {'intent_id': intent, 'request_hash': rh,
                                             'outcome': 'TIMEOUT', 'broker_ref': 'brk'})
        ref2 = eng2.grant(self.session, consent=CONSENT, proof='mock-factor')['grant']
        preview2 = eng2.preview(self.session, ref2, self.request)['preview_id']
        res2 = eng2.submit(self.session, ref2, preview2, confirmed=True)
        self.assertEqual(res2['outcome_state'], 'OUTCOME_UNKNOWN')

    def test_restart_recovery_does_not_auto_resubmit(self):
        # Simulate a crash that left a RESERVED intent (dispatch never finished).
        db = sqlite3.connect(self.path)
        db.execute('PRAGMA journal_mode=DELETE')
        db.execute('CREATE TABLE IF NOT EXISTS intents '
                   '(id TEXT PRIMARY KEY, binding TEXT NOT NULL, request_hash TEXT NOT NULL, '
                   'status TEXT NOT NULL, result TEXT NOT NULL, created_at REAL NOT NULL, updated_at REAL NOT NULL)')
        db.execute('PRAGMA user_version=1')
        db.execute('INSERT INTO intents VALUES (?,?,?,?,?,?,?)',
                   ('a' * 64, 'b' * 64, 'c' * 64, 'RESERVED',
                    json.dumps({'status': 'RESERVED', 'code': 'DISPATCH_NOT_CONFIRMED'}),
                    self.clock, self.clock))
        db.commit()
        db.close()
        # A fresh engine on the same journal must require reconciliation, not resubmit.
        engine = self.make_engine()
        ref = engine.grant(self.session, consent=CONSENT, proof='mock-factor')['grant']
        preview = engine.preview(self.session, ref, self.request)['preview_id']
        self.assert_code('MANUAL_RECONCILIATION_REQUIRED', lambda: engine.submit(self.session, ref, preview, confirmed=True))
        self.assertEqual(self.calls, [])

    def test_journal_records_remain_consistent(self):
        ref, preview = self.preview()
        result = self.submit(ref, preview)
        self.assertEqual(result['status'], 'ACKNOWLEDGED')
        db = sqlite3.connect(self.path)
        rows = db.execute('SELECT seq, kind, payload FROM events ORDER BY seq').fetchall()
        kinds = [r[1] for r in rows]
        expected = ['market_observation', 'sniper_alert', 'proposed_order',
                    'authorization_decision', 'human_confirmation', 'order_request',
                    'broker_response', 'verified_outcome']
        for k in expected:
            self.assertIn(k, kinds)
        # Append-only: strictly increasing sequence numbers, no duplicates.
        seqs = [r[0] for r in rows]
        self.assertEqual(seqs, sorted(seqs))
        self.assertEqual(len(seqs), len(set(seqs)))
        # A replayed duplicate must not create new audit events.
        again = self.submit(ref, preview)
        self.assertTrue(again['replayed'])
        count = sqlite3.connect(self.path).execute('SELECT count(*) FROM events').fetchone()[0]
        self.assertEqual(count, len(rows))
        # Secrets are never persisted in the journal.
        blob = json.dumps(rows).encode()
        for secret in [self.session.encode(), b'fixture-factor',
                       self.ctx['binding'].encode(), self.ctx['session_ref'].encode()]:
            self.assertNotIn(secret, blob)

    # --- C. Submission gate fails closed on every check ------------------
    def test_submission_gate_fails_closed_on_each_check(self):
        ctx = dict(self.ctx)
        grant = {'binding': ctx['binding'], 'session': self.session, 'expires_at': self.clock + 900}
        request = {**self.request, 'plan': dict(self.facts)}
        base = dict(context=ctx, request=request, grant=grant, policy=self.policy,
                    now=self.clock, allowed_modes=('real',), binding=ctx['binding'])
        self.assertIsNone(evaluate_submission_gate(**base))
        self.assertEqual(evaluate_submission_gate(**{**base, 'context': {**ctx, 'verified': False}}), 'GATE_AUTHENTICATION')
        self.assertEqual(evaluate_submission_gate(**{**base, 'binding': 'x'}), 'GATE_ACCOUNT_IDENTITY')
        self.assertEqual(evaluate_submission_gate(**{**base, 'grant': {**grant, 'expires_at': self.clock - 1}}), 'GATE_AUTHORIZATION')
        self.assertEqual(evaluate_submission_gate(**{**base, 'context': {**ctx, 'environment': 'demo'}}), 'GATE_ACCOUNT_MODE')
        self.assertEqual(evaluate_submission_gate(**{**base, 'confirmed': 'yes'}), 'GATE_HUMAN_CONFIRMATION')
        self.assertEqual(evaluate_submission_gate(**{**base, 'request': {**request, 'plan': {**self.facts, 'signal_expires_at': self.clock - 1}}}), 'GATE_SIGNAL_VALIDITY')
        self.assertEqual(evaluate_submission_gate(**{**base, 'request': {**request, 'plan': {**self.facts, 'quote_at': self.clock - 10}}}), 'GATE_QUOTE_FRESHNESS')
        self.assertEqual(evaluate_submission_gate(**{**base, 'request': {**request, 'symbol': 'USDJPY'}}), 'GATE_SYMBOL_SPECIFICATIONS')
        self.assertEqual(evaluate_submission_gate(**{**base, 'request': {**request, 'lots': 0.5}}), 'GATE_REQUESTED_VOLUME')
        self.assertEqual(evaluate_submission_gate(**{**base, 'request': {**request, 'plan': {**self.facts, 'net_rr': 0.5}}}), 'GATE_EXPOSURE_RISK_LIMITS')
        self.assertEqual(evaluate_submission_gate(**{**base, 'request': {**request, 'plan': {**self.facts, 'margin_fraction': 0.99}}}), 'GATE_AVAILABLE_MARGIN')
        self.assertEqual(evaluate_submission_gate(**{**base, 'duplicate_check': lambda: True}), 'GATE_DUPLICATE_REQUEST')
        self.assertEqual(evaluate_submission_gate(**{**base, 'context': {**ctx, 'stopped': True}}), 'GATE_EMERGENCY_STOP')

    # --- D. Outcome classification vocabulary ----------------------------
    def test_classify_outcome_states(self):
        intent = 'i' * 32
        rh = 'r' * 32
        self.assertEqual(classify_outcome(
            {'intent_id': intent, 'request_hash': rh, 'outcome': 'FILLED', 'lots': 0.01, 'price': 100, 'broker_ref': 'b'},
            intent, rh, 0.01), 'FILLED')
        self.assertEqual(classify_outcome(
            {'intent_id': intent, 'request_hash': rh, 'outcome': 'PARTIAL', 'lots': 0.005, 'price': 100, 'broker_ref': 'b'},
            intent, rh, 0.01), 'PARTIALLY_FILLED')
        self.assertEqual(classify_outcome(
            {'intent_id': intent, 'request_hash': rh, 'outcome': 'REJECTED', 'broker_ref': 'b'},
            intent, rh, 0.01), 'REJECTED')
        self.assertEqual(classify_outcome(
            {'intent_id': intent, 'request_hash': rh, 'outcome': 'TIMEOUT'}, intent, rh, 0.01), 'OUTCOME_UNKNOWN')
        self.assertEqual(classify_outcome(
            {'intent_id': 'wrong', 'request_hash': rh, 'outcome': 'FILLED', 'lots': 0.01, 'price': 100, 'broker_ref': 'b'},
            intent, rh, 0.01), 'OUTCOME_UNKNOWN')
        self.assertEqual(classify_outcome(None, intent, rh, 0.01), 'OUTCOME_UNKNOWN')
        for required in ('DRAFT', 'AWAITING_CONFIRMATION', 'REJECTED', 'SUBMISSION_PENDING',
                        'FILLED', 'PARTIALLY_FILLED', 'OUTCOME_UNKNOWN', 'RECONCILIATION_REQUIRED'):
            self.assertIn(required, OUTCOME_STATES)


if __name__ == '__main__':
    unittest.main()
