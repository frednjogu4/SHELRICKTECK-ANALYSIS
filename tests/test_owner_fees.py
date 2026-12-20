"""Owner-set round-trip trading cost per lot (owner request, 20 Dec 2026): saved once per Exness account
from the PC-local app with a typed phrase, instead of only through START_PROTECTED_LOCAL.bat. Unknown stays
unknown (entries blocked, FEE_UNCONFIGURED); the environment setting still wins; a damaged journal never
unblocks anything. Temporary journals only; never the owner's bridge/owner_fees.jsonl."""
import json
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'bridge'))
from ownerfees import OwnerFees, account_key, confirm_phrase, observed_round_trip_per_lot  # noqa: E402

import test_autotrader as at_tests  # noqa: E402


class OwnerFeeStoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'owner_fees.jsonl'
        self.t = [1_800_000_000.0]
        self.fees = OwnerFees(self.path, clock=lambda: self.t[0])
        self.key = account_key(12345678, 'Exness-MT5Trial7')

    def test_unknown_until_saved_and_reading_creates_nothing(self):
        self.assertIsNone(self.fees.fee_for(self.key))
        snap = self.fees.snapshot(self.key)
        self.assertEqual((snap['saved_fee_per_lot'], snap['journal_error'], snap['range']), (None, None, [0.0, 100.0]))
        self.assertFalse(self.path.exists())

    def test_account_key_is_per_account_and_hides_the_login(self):
        self.assertIsNone(account_key(None, 'Exness-MT5Trial7'))
        self.assertIsNone(account_key(12345678, ''))
        self.assertEqual(account_key(12345678, 'Exness-MT5Trial7'), account_key('12345678', ' exness-mt5trial7 '))
        self.assertNotEqual(account_key(12345678, 'Exness-MT5Trial7'), account_key(12345678, 'Exness-MT5Real8'))
        self.assertNotIn('12345678', self.key)

    def test_phrase_range_and_local_app(self):
        self.assertEqual(confirm_phrase(0), 'SET FEE 0')
        self.assertEqual(confirm_phrase(7), 'SET FEE 7')
        self.assertEqual(confirm_phrase(3.25), 'SET FEE 3.25')
        self.assertEqual(confirm_phrase(0.4), 'SET FEE 0.4')
        self.assertEqual(self.fees.set(self.key, 7, 'SET FEE 7', local_app=False)[1], 'LOCAL_APP_REQUIRED')
        self.assertEqual(self.fees.set(None, 7, 'SET FEE 7', local_app=True)[1], 'ACCOUNT_REQUIRED')
        for bad in (-0.01, 100.01, float('nan'), float('inf'), None, True, 'seven'):
            self.assertEqual(self.fees.set(self.key, bad, 'SET FEE 7', local_app=True)[1], 'FEE_INVALID', bad)
        for phrase in (None, '', 'SET FEE 70', 'SET FEE', 'yes'):
            self.assertEqual(self.fees.set(self.key, 7, phrase, local_app=True)[1], 'CONFIRM_PHRASE_REQUIRED', phrase)
        self.assertFalse(self.path.exists(), 'refusals write nothing')
        self.assertEqual(self.fees.set(self.key, 7, ' set fee 7 ', local_app=True)[:2], (True, 'SAVED'))
        self.assertEqual(self.fees.fee_for(self.key), 7.0)

    def test_explicit_zero_and_per_account_history(self):
        other = account_key(87654321, 'Exness-MT5Real8')
        self.assertTrue(self.fees.set(self.key, 0, 'SET FEE 0', local_app=True)[0])
        self.assertEqual(self.fees.fee_for(self.key), 0.0, 'explicit 0 is kept as 0, not unknown')
        self.assertIsNone(self.fees.fee_for(other), 'another account is never assumed to cost the same')
        self.t[0] += 60
        self.assertTrue(self.fees.set(self.key, '7', 'SET FEE 7', local_app=True)[0])
        self.assertTrue(self.fees.set(other, 3.5, 'SET FEE 3.5', local_app=True)[0])
        snap = self.fees.snapshot(self.key)
        self.assertEqual([(c['fee'], c['previous']) for c in snap['recent_changes']], [(0.0, None), (7.0, 0.0)])
        self.assertEqual(self.fees.snapshot(other)['saved_fee_per_lot'], 3.5)
        # A fresh store on the same journal (bridge restart) sees the same values.
        again = OwnerFees(self.path)
        self.assertEqual((again.fee_for(self.key), again.fee_for(other)), (7.0, 3.5))
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)

    def test_damaged_journal_is_unknown_and_refuses_changes(self):
        self.assertTrue(self.fees.set(self.key, 7, 'SET FEE 7', local_app=True)[0])
        lines = self.path.read_text().splitlines()
        tampered = json.loads(lines[0])
        tampered['fee'] = 0.0
        self.path.write_text(json.dumps(tampered) + '\n')
        fresh = OwnerFees(self.path)
        self.assertIsNone(fresh.fee_for(self.key), 'an edited fee never unblocks entries')
        self.assertEqual(fresh.snapshot(self.key)['journal_error'], 'FEE_JOURNAL_DAMAGED')
        self.assertEqual(fresh.set(self.key, 7, 'SET FEE 7', local_app=True)[1], 'FEE_JOURNAL_DAMAGED')

    def test_observed_deals_are_evidence_only(self):
        D = lambda pid, entry, vol, comm=0.0, fee=0.0: types.SimpleNamespace(position_id=pid, entry=entry, volume=vol, commission=comm, fee=fee)
        self.assertEqual(observed_round_trip_per_lot([]), {'positions': 0, 'median': None, 'max': None})
        deals = [D(1, 0, 0.10, -0.35), D(1, 1, 0.10, -0.35),        # 7.00 per lot round trip
                 D(2, 0, 0.50, -1.75), D(2, 1, 0.50, -1.75),        # 7.00
                 D(3, 0, 1.00), D(3, 1, 1.00),                       # commission-free
                 D(4, 0, 0.20, -0.70)]                               # still open: ignored
        self.assertEqual(observed_round_trip_per_lot(deals), {'positions': 3, 'median': 7.0, 'max': 7.0})


class OwnerFeeBridgeTests(unittest.TestCase):
    """The bridge resolves the fee from the saved value for the bound account; env wins; unknown blocks."""

    @classmethod
    def setUpClass(cls):
        at_tests.AutoTraderTests.setUpClass()

    @classmethod
    def tearDownClass(cls):
        at_tests.AutoTraderTests.tearDownClass()

    def setUp(self):
        h = at_tests.AutoTraderTests('enable')   # reuse the autotrader fixture (fake MT5, temporary journal)
        h.setUp()
        self.addCleanup(h.doCleanups)
        self.h, self.b, self.m, self.tmp, self.enable = h, h.b, h.m, h.tmp, h.enable
        self.at = h.at
        b = self.b
        self.fee_path = Path(self.tmp.name) / 'owner_fees.jsonl'
        patches = {'_OWNER_FEES': OwnerFees(self.fee_path), '_QUALITY_FEE_TEXT': '', 'QUALITY_FEE_PER_LOT': None,
                   '_FEE_LAST_SYNCED': None}
        for name, value in patches.items():
            p = patch.object(b, name, value)
            p.start()
            self.addCleanup(p.stop)
        self.assertIsNotNone(account_key(b._LOCKED_LOGIN, b._LOCKED_SERVER), 'the fixture binds an account')
        self.m.history_deals_get = Mock(return_value=())
        self.m.account_info.return_value.currency = 'USD'

    def cfg(self, **msg):
        return self.b.handle_fee_config(msg)

    def test_fee_unconfigured_then_saved_then_enable_passes(self):
        self.assertEqual(self.enable()['code'], 'FEE_UNCONFIGURED')
        r = self.cfg()
        self.assertEqual((r['type'], r['configured'], r['fee_per_lot'], r['source'], r['currency']), ('fee_config', False, None, 'not set', 'USD'))
        self.assertEqual(r['phrase_format'], 'SET FEE <value>')
        # Remote / browser callers cannot change it; a wrong phrase changes nothing.
        self.assertEqual(self.cfg(set={'value': 0, 'confirm_phrase': 'SET FEE 0'})['code'], 'LOCAL_APP_REQUIRED')
        self.assertEqual(self.cfg(set={'value': 0, 'confirm_phrase': 'SET FEE 1'}, _local_app=self.b._LOCAL_APP_PEER)['code'], 'CONFIRM_PHRASE_REQUIRED')
        self.assertEqual(self.cfg(set='0', _local_app=self.b._LOCAL_APP_PEER)['code'], 'FEE_INVALID')
        self.assertIsNone(self.b.QUALITY_FEE_PER_LOT)
        r = self.cfg(set={'value': 0, 'confirm_phrase': 'SET FEE 0'}, _local_app=self.b._LOCAL_APP_PEER)
        self.assertEqual((r['ok'], r['code'], r['fee_per_lot'], r['source'], r['configured']), (True, 'SAVED', 0.0, 'saved', True))
        self.assertEqual(self.b.QUALITY_FEE_PER_LOT, 0.0)
        r = self.enable()
        self.assertTrue(r['ok'], r)
        self.assertTrue(self.at.on)

    def test_other_account_is_unknown_and_env_wins(self):
        self.cfg(set={'value': 7, 'confirm_phrase': 'SET FEE 7'}, _local_app=self.b._LOCAL_APP_PEER)
        self.assertEqual(self.b.QUALITY_FEE_PER_LOT, 7.0)
        with patch.object(self.b, '_LOCKED_LOGIN', 99999999):
            self.assertIsNone(self.b._sync_fee(), 'a different account is never assumed to cost the same')
            self.assertEqual(self.cfg()['source'], 'not set')
        self.assertEqual(self.b._sync_fee(), 7.0)
        # Started with START_PROTECTED_LOCAL.bat: the environment value is used and cannot be overridden here.
        with patch.object(self.b, '_QUALITY_FEE_TEXT', '3'), patch.object(self.b, 'QUALITY_FEE_PER_LOT', 3.0):
            r = self.cfg(set={'value': 0, 'confirm_phrase': 'SET FEE 0'}, _local_app=self.b._LOCAL_APP_PEER)
            self.assertEqual((r['ok'], r['code'], r['fee_per_lot'], r['source']), (False, 'FEE_SET_BY_ENVIRONMENT', 3.0, 'environment'))
            self.assertEqual(self.b._sync_fee(), 3.0)

    def test_value_set_directly_is_never_replaced(self):
        # Something other than the saved store (tests, START_PROTECTED_LOCAL) set the value: sync leaves it alone.
        self.b.QUALITY_FEE_PER_LOT = 2.5
        self.cfg(set={'value': 7, 'confirm_phrase': 'SET FEE 7'}, _local_app=self.b._LOCAL_APP_PEER)
        self.assertEqual(self.b.QUALITY_FEE_PER_LOT, 2.5)

    def test_damaged_journal_keeps_entries_blocked(self):
        self.cfg(set={'value': 0, 'confirm_phrase': 'SET FEE 0'}, _local_app=self.b._LOCAL_APP_PEER)
        self.fee_path.write_text('{"v":"owner-fees-v1","fee":0}\n')
        self.b._OWNER_FEES._cache = None
        r = self.cfg()
        self.assertEqual((r['configured'], r['journal_error']), (False, 'FEE_JOURNAL_DAMAGED'))
        self.assertIsNone(self.b.QUALITY_FEE_PER_LOT)
        self.assertEqual(self.enable()['code'], 'FEE_UNCONFIGURED')

    def test_handler_is_registered_behind_the_session_guard(self):
        self.assertIn('fee_config', self.b._NEED_AUTH)
        self.assertIsNot(self.b.HANDLERS['fee_config'], self.b.handle_fee_config)


if __name__ == '__main__':
    unittest.main()
