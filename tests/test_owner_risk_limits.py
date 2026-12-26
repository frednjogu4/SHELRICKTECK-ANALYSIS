"""Owner-set risk limits (owner decision 18 Dec 2026): risk per trade 0.1-5%, daily loss stop 1-80%,
one setting for manual / Market-execution orders, REAL automation and Sniper AUTO. Raising needs the exact
typed phrase in the PC-local app; lowering is immediate; a damaged journal never widens anything.
Temporary journals only; never the owner's bridge/owner_risk_limits.jsonl."""
import json
import tempfile
import unittest
from pathlib import Path

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'bridge'))
from ownerlimits import OwnerRiskLimits, confirm_phrase, STRICT_DEFAULTS  # noqa: E402


class OwnerRiskLimitTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'owner_risk_limits.jsonl'
        self.t = [1_800_000_000.0]
        self.lim = OwnerRiskLimits(self.path, clock=lambda: self.t[0])

    def test_not_set_until_the_owner_sets_it(self):
        self.assertEqual(self.lim.current(), {'risk_pct': None, 'daily_loss_pct': None})
        snap = self.lim.snapshot()
        # The journal file does not exist in this fixture: reported distinctly as
        # REAL_LIMITS_FILE_MISSING (master audit §8), while values remain "not set".
        self.assertEqual((snap['integrity'], snap['ranges']), ('REAL_LIMITS_FILE_MISSING', {'risk_pct': [0.1, 5.0], 'daily_loss_pct': [1.0, 80.0]}))
        self.assertFalse(self.path.exists(), 'reading never creates the journal')

    def test_present_but_empty_journal_is_not_set_not_missing(self):
        self.path.write_text('', encoding='utf-8')
        reloaded = OwnerRiskLimits(self.path, clock=lambda: self.t[0])
        self.assertEqual(reloaded.snapshot()['integrity'], 'NOT_SET')
        self.assertEqual(reloaded.current(), {'risk_pct': None, 'daily_loss_pct': None})

    def test_phrases(self):
        self.assertEqual(confirm_phrase('daily_loss_pct', 20), 'SET DAILY LOSS 20%')
        self.assertEqual(confirm_phrase('risk_pct', 0.5), 'SET RISK 0.5%')
        self.assertEqual(confirm_phrase('risk_pct', 2.25), 'SET RISK 2.25%')

    def test_raise_needs_the_exact_phrase_lowering_does_not(self):
        for phrase in (None, '', 'SET DAILY LOSS 2%', 'set daily loss 20%', 'SET DAILY LOSS 20'):
            ok, code, _ = self.lim.set('daily_loss_pct', 20, phrase, local_app=True)
            self.assertEqual((ok, code), (False, 'CONFIRM_PHRASE_REQUIRED'), phrase)
        self.assertEqual(self.lim.current()['daily_loss_pct'], None)
        self.assertEqual(self.lim.set('daily_loss_pct', 20, 'SET DAILY LOSS 20%', local_app=True)[:2], (True, 'RAISE'))
        self.assertEqual(self.lim.set('daily_loss_pct', 80, 'SET DAILY LOSS 80%', local_app=True)[:2], (True, 'RAISE'))
        self.assertEqual(self.lim.set('daily_loss_pct', 10, None, local_app=True)[:2], (True, 'LOWER'))
        self.assertEqual(self.lim.set('risk_pct', 5, 'SET RISK 5%', local_app=True)[:2], (True, 'RAISE'))
        self.assertEqual(self.lim.set('risk_pct', 0.1, None, local_app=True)[:2], (True, 'LOWER'))
        # A value not set yet is compared with the strictest default (0.25% / 1%).
        fresh = OwnerRiskLimits(Path(self.tmp.name) / 'other.jsonl')
        self.assertEqual(fresh.set('risk_pct', 0.2, None, local_app=True)[:2], (True, 'LOWER'))
        self.assertEqual(fresh.set('risk_pct', 0.3, None, local_app=True)[1], 'CONFIRM_PHRASE_REQUIRED')
        self.assertEqual(fresh.set('daily_loss_pct', 1.0, None, local_app=True)[:2], (True, 'LOWER'))

    def test_ranges_order_and_local_app(self):
        for field, value in (('risk_pct', 0.05), ('risk_pct', 5.01), ('daily_loss_pct', 0.5), ('daily_loss_pct', 81), ('daily_loss_pct', 100)):
            self.assertEqual(self.lim.set(field, value, confirm_phrase(field, value), local_app=True)[1], 'RISK_LIMIT_OUT_OF_RANGE', (field, value))
        for bad in ('2', True, float('nan'), float('inf'), None):
            self.assertEqual(self.lim.set('risk_pct', bad, 'x', local_app=True)[1], 'RISK_LIMIT_INVALID', bad)
        self.assertEqual(self.lim.set('max_lots', 1, 'x', local_app=True)[1], 'RISK_LIMIT_UNKNOWN', 'the 0.10-lot cap is not owner-set')
        self.assertEqual(self.lim.set('daily_loss_pct', 5, 'SET DAILY LOSS 5%', local_app=False)[1], 'LOCAL_APP_REQUIRED')
        # Risk above the daily stop is refused (an unset daily stop counts as the strictest 1%).
        self.assertEqual(self.lim.set('risk_pct', 2, 'SET RISK 2%', local_app=True)[1], 'RISK_LIMIT_DAILY_BELOW_RISK')
        self.assertTrue(self.lim.set('daily_loss_pct', 3, 'SET DAILY LOSS 3%', local_app=True)[0])
        self.assertTrue(self.lim.set('risk_pct', 2, 'SET RISK 2%', local_app=True)[0])
        self.assertEqual(self.lim.set('daily_loss_pct', 1.5, None, local_app=True)[1], 'RISK_LIMIT_DAILY_BELOW_RISK')
        self.assertFalse(self.path.read_text().count('"max_lots"'))

    def test_journal_survives_restart_and_tampering_never_widens(self):
        self.lim.set('daily_loss_pct', 40, 'SET DAILY LOSS 40%', local_app=True)
        self.t[0] += 60
        self.lim.set('risk_pct', 1.5, 'SET RISK 1.5%', local_app=True)
        again = OwnerRiskLimits(self.path)
        self.assertEqual(again.current(), {'risk_pct': 1.5, 'daily_loss_pct': 40.0})
        self.assertEqual([h['direction'] for h in again.snapshot()['history']], ['RAISE', 'RAISE'])
        rows = [json.loads(x) for x in self.path.read_text().splitlines()]
        self.assertEqual(rows[1]['prev'], rows[0]['hash'])
        # Hand-editing the file to 80% breaks the hash chain: strictest defaults, and changes are blocked.
        rows[0]['value'] = 80
        self.path.write_text('\n'.join(json.dumps(r) for r in rows) + '\n')
        tampered = OwnerRiskLimits(self.path)
        self.assertEqual(tampered.current(), STRICT_DEFAULTS)
        self.assertEqual(tampered.snapshot()['integrity'], 'JOURNAL_INVALID_DEFAULTS_USED')
        self.assertEqual(tampered.set('risk_pct', 0.1, None, local_app=True)[1], 'RISK_LIMITS_JOURNAL_INVALID')
        self.path.write_text('not json\n')
        self.assertEqual(OwnerRiskLimits(self.path).current(), STRICT_DEFAULTS)


if __name__ == '__main__':
    unittest.main()
