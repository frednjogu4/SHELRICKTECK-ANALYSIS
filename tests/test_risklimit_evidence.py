import unittest
from bridge.risklimits import validate_open_positions

class StrictPositionEvidence(unittest.TestCase):
    def test_malformed_snapshot_and_coerced_limits_fail_closed(self):
        for positions in ['', {}, set(), 0, True]:
            self.assertFalse(validate_open_positions(positions, 1)['ok'])
        for limit in [True, False, 1.9, '2', float('nan'), float('inf')]:
            self.assertFalse(validate_open_positions([], limit)['ok'])
    def test_compatibility_helper_cannot_authorize_broker_execution(self):
        for positions in [[], (), [object()]]:
            result = validate_open_positions(positions, 10)
            self.assertTrue(result['ok'])
            self.assertFalse(result['executionAuthorized'])
