"""Controlled native-handler tests. No SDK installation, credentials or broker access.
All writes are temporary; production execution flags are never changed on disk.
"""
import copy
import json
from pathlib import Path
import sys
import tempfile
import time
import types
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'bridge'))
from demosniper import DemoSniper, Rejected
from mt5support import filling_modes, request_problem, retcode_outcome, closed_deal_components
import test_demo_sniper_pipeline as pipeline


class NativeSupportTests(unittest.TestCase):
    def setUp(self):
        self.info = types.SimpleNamespace(name='US30Cash', volume_min=.01, volume_max=10., volume_step=.01,
                                          digits=2, point=.01, trade_tick_size=.05, filling_mode=3, trade_exemode=2)
        self.tick = types.SimpleNamespace(bid=100., ask=100.05, time=1000)
        self.request = dict(symbol='US30Cash', type=0, volume=.01, price=100.05, sl=99., tp=103.)

    def check(self):
        return request_problem(self.request, self.info, self.tick, now=1001.)

    def test_volume_precision_does_not_round_up(self):
        self.assertIsNone(self.check())
        for volume in (.015, True, float('nan'), 0, 20):
            self.request['volume'] = volume
            self.assertEqual(self.check(), 'VOLUME_PRECISION_INVALID')

    def test_price_precision_uses_tick_size_not_just_digits(self):
        self.request['sl'] = 99.01
        self.assertEqual(self.check(), 'PRICE_PRECISION_INVALID')
        self.request['sl'] = 99.
        self.info.trade_tick_size = None
        self.assertEqual(self.check(), 'PRICE_METADATA_UNVERIFIED')

    def test_stale_future_crossed_and_millisecond_quote(self):
        for stamp in (900, 1100, True, None):
            self.tick.time = stamp
            self.assertEqual(self.check(), 'QUOTE_STALE_OR_UNVERIFIED')
        self.tick.time_msc = 1000500
        self.assertIsNone(self.check())
        self.tick.bid = 101
        self.assertEqual(self.check(), 'QUOTE_INVALID')

    def test_symbol_and_side_schema_fail_closed(self):
        self.request['symbol'] = 'EURUSD'
        self.assertEqual(self.check(), 'REQUEST_SYMBOL_OR_SIDE_INVALID')
        self.request['symbol'] = 'US30Cash'; self.request['type'] = False
        self.assertEqual(self.check(), 'REQUEST_SYMBOL_OR_SIDE_INVALID')

    def test_filling_mask_mapping_and_market_return_prohibition(self):
        self.assertEqual(filling_modes(self.info), [0, 1])
        self.info.filling_mode = 0
        with self.assertRaises(ValueError): filling_modes(self.info)
        self.info.trade_exemode = 1
        self.assertEqual(filling_modes(self.info), [2])
        self.info.filling_mode = None
        with self.assertRaises(ValueError): filling_modes(self.info)

    def test_retcode_classification_never_treats_timeout_as_rejection(self):
        for code in (None, True, '10009', 10008, 10010, 10011, 10012, 10031, 99999):
            self.assertEqual(retcode_outcome(types.SimpleNamespace(retcode=code)), 'OUTCOME_UNKNOWN')
        for code in (10004, 10006, 10014, 10017, 10019, 10026, 10027):
            self.assertEqual(retcode_outcome(types.SimpleNamespace(retcode=code)), 'REJECTED')
        self.assertEqual(retcode_outcome(types.SimpleNamespace(retcode=10009)), 'ACKNOWLEDGED')


class JournalSupportTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / 'journal.jsonl'
        self.b = {'_MT5_ORDER_UNCERTAIN': False}
        self.engine = DemoSniper(self.b, None, journal=self.path)
        self.row = dict(intent_id='snp_fixture123456789', candidate_id='fixture-signal', binding='protected-binding',
                        symbol='US30Cash', status='SENDING', at=1000.)

    def restart(self):
        self.b['_MT5_ORDER_UNCERTAIN'] = False
        return DemoSniper(self.b, None, journal=self.path)

    def test_restart_sending_latches_uncertainty_and_dedup(self):
        self.engine.save(self.row)
        other = self.restart()
        self.assertTrue(self.b['_MT5_ORDER_UNCERTAIN']); self.assertIn(self.row['candidate_id'], other.used_signals)
        self.assertEqual(other.records[self.row['intent_id']]['status'], 'SENDING')

    def test_restart_torn_write_retains_exact_bytes(self):
        raw = json.dumps(self.row).encode(); self.path.write_bytes(raw)
        other = self.restart()
        self.assertEqual(other.journal_error, 'JOURNAL_UNVERIFIABLE')
        self.assertTrue(self.b['_MT5_ORDER_UNCERTAIN']); self.assertEqual(self.path.read_bytes(), raw)
        with self.assertRaises(Rejected): other.save(self.row)

    def test_schema_and_nonfinite_rows_quarantine_without_partial_replay(self):
        for bad in ({}, [], dict(self.row, at=float('nan')), dict(self.row, status='READY')):
            self.path.write_text(json.dumps(self.row)+'\n'+json.dumps(bad)+'\n')
            other = self.restart()
            self.assertEqual(other.journal_error, 'JOURNAL_UNVERIFIABLE'); self.assertEqual(other.records, {})

    def test_binding_rewrite_or_terminal_regression_is_not_replayed(self):
        for update in (dict(binding='another-account'), dict(status='SENDING')):
            done = dict(self.row, status='EXECUTED')
            self.path.write_text(json.dumps(done)+'\n'+json.dumps(dict(done, **update))+'\n')
            self.assertEqual(self.restart().journal_error, 'JOURNAL_UNVERIFIABLE')

    def test_live_process_detects_truncation_not_recover_by_forgetting(self):
        self.engine.save(self.row); self.path.write_text('')
        with self.assertRaises(Rejected):
            with self.engine.journal_lease(): pass
        self.assertTrue(self.b['_MT5_ORDER_UNCERTAIN']); self.assertEqual(self.path.read_text(), '')

    def test_failed_fsync_latches_uncertainty_and_does_not_publish_ack(self):
        from unittest.mock import patch
        self.engine.save(self.row)
        terminal = dict(self.row, status='EXECUTED')
        with patch('demosniper.os.fsync', side_effect=OSError('fixture disk failure')):
            with self.assertRaises(Rejected): self.engine.save(terminal)
        self.assertTrue(self.b['_MT5_ORDER_UNCERTAIN'])
        self.assertEqual(self.engine.records[self.row['intent_id']]['status'], 'SENDING')


class NativeHandlerSupportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls): pipeline.DemoPipelineTests.setUpClass()

    @classmethod
    def tearDownClass(cls): pipeline.DemoPipelineTests.tearDownClass()

    def setUp(self):
        self.h = pipeline.DemoPipelineTests(); self.h.setUp(); self.addCleanup(self.h.tearDown)
        self.b, self.m = self.h.b, self.h.m

    def test_final_request_precision_blocks_existing_native_send(self):
        preview = self.h.preview(); arm = self.h.arm()
        self.m.symbol_info.return_value.trade_tick_size = .3
        reply = self.h.execute(preview, arm)
        self.assertEqual(reply['data']['ack']['code'], 'PRICE_PRECISION_INVALID')
        self.m.order_send.assert_not_called()

    def test_unknown_native_retcode_is_durable_uncertain_and_redacted(self):
        self.m.order_send.return_value.retcode = 10012
        self.m.order_send.return_value.comment = 'FIXTURE_PASSWORD_DO_NOT_LOG'
        reply = self.h.execute()
        self.assertEqual(reply['status'], 'OUTCOME_UNKNOWN', reply)
        self.assertTrue(self.b._MT5_ORDER_UNCERTAIN)
        text = self.h.engine.journal.read_text()
        self.assertNotIn('FIXTURE_PASSWORD_DO_NOT_LOG', text)
        self.assertNotIn('preview_id', text)
        self.assertNotIn('arm_id', text)
        self.assertEqual(self.m.order_send.call_count, 1)

    def test_explicit_native_rejection_is_recorded_once_without_retry(self):
        self.m.order_send.return_value.retcode = 10006
        p = self.h.preview(); arm = self.h.arm()
        reply = self.h.execute(p, arm)
        self.assertEqual(reply['status'], 'REJECTED', reply)
        self.assertEqual(reply['data']['ack']['retcode'], 10006)
        self.assertFalse(self.b._MT5_ORDER_UNCERTAIN)
        self.h.execute(p, arm)
        self.assertEqual(self.m.order_send.call_count, 1)

    def test_partial_fill_is_not_retried(self):
        self.m.order_send.return_value.retcode = 10010
        p = self.h.preview(); arm = self.h.arm()
        reply = self.h.execute(p, arm)
        self.assertEqual(reply['status'], 'OUTCOME_UNKNOWN')
        self.h.execute(p, arm)
        self.assertEqual(self.m.order_send.call_count, 1)

    def test_done_missing_complete_ack_is_not_a_fill(self):
        def send(req):
            return types.SimpleNamespace(retcode=10009, order=7, deal=8, request=types.SimpleNamespace(**req),
                                         request_id=9, price=100., volume=.005)
        self.m.order_send.side_effect = send
        reply = self.h.execute()
        self.assertEqual(reply['status'], 'OUTCOME_UNKNOWN', reply)
        self.assertTrue(self.b._MT5_ORDER_UNCERTAIN)

    def test_existing_journal_contains_safe_validation_and_signal_evidence(self):
        reply = self.h.execute()
        self.assertEqual(reply['status'], 'EXECUTED', reply)
        row = reply['data']
        self.assertEqual(row['broker'], 'exness-mt5'); self.assertEqual(row['side'], 'BUY')
        self.assertTrue(row['authorization']['risk_preview_passed'])
        self.assertGreater(row['validated_preview']['quote_time'], 0)
        self.assertEqual(row['request']['lots'], .01); self.assertIn('candle_close', row['signal'])
        self.assertNotIn(str(self.b._LOCKED_LOGIN), self.h.engine.journal.read_text())

    def test_real_mode_is_still_blocked_even_in_mock_enabled_engine(self):
        self.m.account_info.return_value.trade_mode = 2
        reply = self.b.handle_order_preview(self.h.fixture.demo_request(environment='real'))
        self.assertIn('REAL_EXECUTION_DISABLED', reply['message'])
        self.m.order_send.assert_not_called()

    def test_stop_during_final_native_validation_never_sends(self):
        preview = self.h.preview(); arm = self.h.arm()
        self.b._EMERGENCY_STOP = True
        self.assertFalse(self.h.execute(preview, arm)['ok'])
        self.m.order_send.assert_not_called()

    def test_settlement_requires_flat_balanced_unique_owned_history(self):
        def deal(ticket, entry, volume):
            return types.SimpleNamespace(ticket=ticket, entry=entry, type=0 if entry==0 else 1,
                volume=volume, position_id=42, symbol='US30Cash', magic=self.b.MAGIC,
                profit=0 if entry==0 else 4., commission=-.2, swap=0., fee=0.)
        rows = [deal(12,0,.01), deal(13,1,.01)]
        args = dict(position_id=42, symbol='US30Cash', magic=self.b.MAGIC, exit_ticket=13)
        net, tickets = closed_deal_components(rows, **args)
        self.assertAlmostEqual(net, 3.6); self.assertEqual(tickets, [12,13])
        for bad in ([rows[0], rows[1], rows[1]], [rows[0]], [rows[0], deal(13,1,.005)]):
            with self.assertRaises(ValueError): closed_deal_components(bad, **args)
        record = dict(intent_id='snc_fixture123456789', candidate_id='close:42', binding=self.h.binding,
                      symbol='US30Cash', position_id=42, status='CLOSED', ack={'deal':13}, at=time.time())
        self.h.engine.save(record)
        self.m.history_deals_get.return_value = rows
        self.m.positions_get.return_value = [types.SimpleNamespace(ticket=42)]
        self.h.engine.reconcile_closed(self.h.binding)
        self.assertNotIn('realized_net', self.h.engine.records[record['intent_id']])
        self.m.positions_get.return_value = []
        self.h.engine.reconcile_closed(self.h.binding)
        saved = self.h.engine.records[record['intent_id']]
        self.assertEqual(saved['realized_net_status'], 'LINKED_DEAL_COMPONENTS_OBSERVED')
        self.assertFalse(saved['costs_verified'])


if __name__ == '__main__': unittest.main()
