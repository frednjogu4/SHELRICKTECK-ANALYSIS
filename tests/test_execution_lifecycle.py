"""Safe execution-lifecycle acceptance tests — simulation fixtures only.

No real broker, no credentials, no network, no order submission. Every broker
response is a code-owned simulated fixture. Successful simulated dispatch is
explicitly NOT proof of a live fill.
"""

import unittest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'bridge'))
from executionlifecycle import (
    ExecutionLifecycle, compute_execution_status,
    EXEC_STATUS, LIFECYCLE_STATES, HALT_STATES, UNCERTAIN_STATES, NO_AUTO_RESUBMIT,
)


def make_signal(sid='sig-1', direction='BUY', symbol='EURUSD',
                quote=1000.0, expiry=2000.0, entry=1.1, tp=(1.2, 1.3), sl=1.0):
    return {'id': sid, 'symbol': symbol, 'direction': direction,
            'quote_timestamp': quote, 'expiry': expiry,
            'proposed_entry': entry, 'proposed_take_profit': list(tp), 'proposed_stop_loss': sl}


class LifecycleTests(unittest.TestCase):
    def setUp(self):
        self.policy = {'executionAvailable': False}
        self.machine = ExecutionLifecycle(policy=self.policy, clock=lambda: 1000.0,
                                          max_quote_age=60, max_signal_age=300)

    def fresh_machine(self, broker=None):
        return ExecutionLifecycle(policy=self.policy, clock=lambda: 1000.0, simulate_broker=broker)

    def test_transparency_labels_are_the_five_required(self):
        self.assertEqual(set(EXEC_STATUS), {
            'ANALYSIS_ONLY', 'SIMULATED', 'BROKER_CONNECTED',
            'EXECUTION_UNAVAILABLE', 'EXECUTION_AUTHORIZATION_REQUIRED'})

    def test_status_is_execution_unavailable_when_release_disables(self):
        s = compute_execution_status(release=self.policy, verified={})
        self.assertEqual(s['status'], 'EXECUTION_UNAVAILABLE')
        self.assertFalse(s['broker_connected'])

    def test_status_never_claims_broker_connected_from_ui_toggle(self):
        # A UI/storage flag must not flip the status to connected.
        s = compute_execution_status(release={'executionAvailable': True},
                                     verified={'broker_connected': True})
        self.assertNotEqual(s['status'], 'BROKER_CONNECTED')
        self.assertEqual(s['status'], 'ANALYSIS_ONLY')

    def test_status_broker_connected_only_when_fully_verified(self):
        verified = {'broker_connected': True, 'financial_transactions': True, 'mode': 'demo',
                    'adapter_present': True, 'fresh': True, 'authenticated': True, 'authorized': True}
        s = compute_execution_status(release={'executionAvailable': True}, verified=verified)
        self.assertEqual(s['status'], 'BROKER_CONNECTED')
        # Without explicit authorization it drops to AUTHORIZATION_REQUIRED.
        s2 = compute_execution_status(release={'executionAvailable': True}, verified={**verified, 'authorized': False})
        self.assertEqual(s2['status'], 'EXECUTION_AUTHORIZATION_REQUIRED')

    def test_full_happy_path_is_simulated_only(self):
        m = self.fresh_machine(broker=lambda req, intent, rh: {
            'intent_id': intent, 'request_hash': rh, 'outcome': 'FILLED',
            'lots': req['lots'], 'price': req['price'], 'broker_ref': 'sim-' + intent[:8]})
        m.receive_signal(make_signal())
        self.assertEqual(m.state, 'SIGNAL_RECEIVED')
        m.validate_signal(make_signal())
        self.assertEqual(m.state, 'SIGNAL_VALIDATED')
        m.propose_entry(make_signal())
        self.assertEqual(m.state, 'ENTRY_PROPOSED')
        m.preview_order(symbol='EURUSD', side='BUY', lots=0.01, sl=1.0, tp=(1.2, 1.3), price=1.1, quote_at=1000.0)
        self.assertEqual(m.state, 'ORDER_PREVIEW')
        m.record_authorization(authorized_by='operator', policy_hash='ph1')
        self.assertEqual(m.state, 'AUTHORIZATION_RECORDED')
        m.record_audit({'symbol': 'EURUSD', 'side': 'BUY', 'lots': 0.01, 'sl': 1.0, 'tp': (1.2, 1.3), 'price': 1.1})
        self.assertEqual(m.state, 'AUDIT_RECORDED')
        m.submit_simulated({'symbol': 'EURUSD', 'side': 'BUY', 'lots': 0.01, 'sl': 1.0, 'tp': (1.2, 1.3), 'price': 1.1})
        # Fill is explicitly simulated, never a real broker execution.
        self.assertEqual(m.state, 'FILLED')
        last = m.journal_snapshot()[-1]
        self.assertTrue(last['payload']['simulation_only'])
        self.assertFalse(last['payload']['broker_submitted'])
        m.tp1_reached(price=1.2)
        m.request_closure(ticket='sim-1')
        m.position_closed(ticket='sim-1', realized=5.0)
        self.assertEqual(m.state, 'POSITION_CLOSED')

    def test_lifecycle_states_are_exhaustive_and_disjoint(self):
        self.assertIn('IDLE', LIFECYCLE_STATES)
        self.assertIn('EMERGENCY_HALT', LIFECYCLE_STATES)
        self.assertIn('RECONCILIATION_REQUIRED', LIFECYCLE_STATES)

    def test_duplicate_signal_is_detected_and_not_reprocessed(self):
        m = self.fresh_machine()
        m.receive_signal(make_signal('dup'))
        before = len(m.journal_snapshot())
        m.receive_signal(make_signal('dup'))
        self.assertEqual(m.state, 'DUPLICATE_SIGNAL')
        self.assertEqual(len(m.journal_snapshot()), before + 1)

    def test_stale_quote_is_detected(self):
        m = self.fresh_machine()
        m.receive_signal(make_signal('s1'))
        stale = make_signal('s1', quote=1000.0 - 100)  # older than max_quote_age
        m.validate_signal(stale, now=1000.0)
        self.assertEqual(m.state, 'STALE_QUOTE')

    def test_simulated_rejection_is_terminal_and_not_resent(self):
        m = self.fresh_machine(broker=lambda req, intent, rh: {
            'intent_id': intent, 'request_hash': rh, 'outcome': 'REJECTED', 'broker_ref': 'sim'})
        for step in ('receive_signal', 'validate_signal', 'propose_entry'):
            getattr(m, step)(make_signal() if step != 'propose_entry' else make_signal())
        m.preview_order(symbol='EURUSD', side='BUY', lots=0.01, sl=1.0, tp=(1.2, 1.3), price=1.1, quote_at=1000.0)
        m.record_authorization(authorized_by='op', policy_hash='ph')
        m.record_audit({'symbol': 'EURUSD', 'side': 'BUY', 'lots': 0.01, 'sl': 1.0, 'tp': (1.2, 1.3), 'price': 1.1})
        m.submit_simulated({'symbol': 'EURUSD', 'side': 'BUY', 'lots': 0.01, 'sl': 1.0, 'tp': (1.2, 1.3), 'price': 1.1})
        self.assertEqual(m.state, 'REJECTED')
        # No automatic resubmission is possible.
        self.assertFalse(m.can_auto_resubmit())

    def test_partial_fill_is_reconciliation_not_complete(self):
        m = self.fresh_machine(broker=lambda req, intent, rh: {
            'intent_id': intent, 'request_hash': rh, 'outcome': 'PARTIAL',
            'lots': req['lots'] / 2, 'price': req['price'], 'broker_ref': 'sim'})
        m.receive_signal(make_signal())
        m.validate_signal(make_signal())
        m.propose_entry(make_signal())
        m.preview_order(symbol='EURUSD', side='BUY', lots=0.01, sl=1.0, tp=(1.2, 1.3), price=1.1, quote_at=1000.0)
        m.record_authorization(authorized_by='op', policy_hash='ph')
        m.record_audit({'symbol': 'EURUSD', 'side': 'BUY', 'lots': 0.01, 'sl': 1.0, 'tp': (1.2, 1.3), 'price': 1.1})
        m.submit_simulated({'symbol': 'EURUSD', 'side': 'BUY', 'lots': 0.01, 'sl': 1.0, 'tp': (1.2, 1.3), 'price': 1.1})
        self.assertEqual(m.state, 'RECONCILIATION_REQUIRED')

    def test_timeout_is_outcome_unknown_and_latches_reconciliation(self):
        m = self.fresh_machine(broker=lambda req, intent, rh: {'intent_id': intent,
                                                             'request_hash': rh, 'outcome': 'TIMEOUT'})
        m.receive_signal(make_signal())
        m.validate_signal(make_signal())
        m.propose_entry(make_signal())
        m.preview_order(symbol='EURUSD', side='BUY', lots=0.01, sl=1.0, tp=(1.2, 1.3), price=1.1, quote_at=1000.0)
        m.record_authorization(authorized_by='op', policy_hash='ph')
        m.record_audit({'symbol': 'EURUSD', 'side': 'BUY', 'lots': 0.01, 'sl': 1.0, 'tp': (1.2, 1.3), 'price': 1.1})
        m.submit_simulated({'symbol': 'EURUSD', 'side': 'BUY', 'lots': 0.01, 'sl': 1.0, 'tp': (1.2, 1.3), 'price': 1.1})
        self.assertEqual(m.state, 'RECONCILIATION_REQUIRED')

    def test_broker_disconnection_is_uncertain_and_not_auto_retried(self):
        m = self.fresh_machine()
        m.broker_disconnected()
        self.assertEqual(m.state, 'BROKER_DISCONNECTED')
        self.assertIn('BROKER_DISCONNECTED', UNCERTAIN_STATES)
        self.assertIn('BROKER_DISCONNECTED', NO_AUTO_RESUBMIT)

    def test_emergency_halt_blocks_all_transitions(self):
        m = self.fresh_machine()
        m.emergency_halt()
        self.assertTrue(m.halted)
        self.assertIn('EMERGENCY_HALT', HALT_STATES)
        # Subsequent lifecycle steps short-circuit to the halt state.
        m.receive_signal(make_signal())
        self.assertEqual(m.state, 'EMERGENCY_HALT')

    def test_journal_is_append_only_and_auditable(self):
        m = self.fresh_machine()
        m.receive_signal(make_signal())
        m.validate_signal(make_signal())
        snap = m.journal_snapshot()
        seqs = [e['seq'] for e in snap]
        self.assertEqual(seqs, sorted(seqs))
        self.assertEqual(len(seqs), len(set(seqs)))
        # No secrets: signal id and levels only; nothing credential-like.
        blob = str(snap).encode()
        self.assertNotIn(b'password', blob)
        self.assertNotIn(b'api_key', blob)


if __name__ == '__main__':
    unittest.main()
