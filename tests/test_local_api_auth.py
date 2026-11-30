import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "bridge"))
from localapiauth import api_proxy_authorized, local_request_allowed, _RATE_BUCKETS


class LocalApiAuthTests(unittest.TestCase):
    def test_no_configured_token_blocks_proxy(self):
        self.assertFalse(api_proxy_authorized("", "", "192.168.1.23"))

    def test_loopback_also_requires_token(self):
        self.assertFalse(api_proxy_authorized("local-secret", "", "127.0.0.1"))
        self.assertFalse(api_proxy_authorized("local-secret", "", "::1"))

    def test_lan_client_requires_exact_token(self):
        self.assertTrue(api_proxy_authorized("local-secret", "local-secret", "192.168.1.23"))
        self.assertFalse(api_proxy_authorized("local-secret", "", "192.168.1.23"))
        self.assertFalse(api_proxy_authorized("local-secret", "wrong-secret", "192.168.1.23"))

    def test_rate_budget_is_bounded_and_failed_requests_do_not_reset_it(self):
        _RATE_BUCKETS.clear()
        self.assertTrue(local_request_allowed('127.0.0.1', now=100, limit=2))
        self.assertTrue(local_request_allowed('127.0.0.1', now=101, limit=2))
        self.assertFalse(local_request_allowed('127.0.0.1', now=102, limit=2))
        self.assertTrue(local_request_allowed('127.0.0.1', now=161, limit=2))
        _RATE_BUCKETS.clear()

    def test_non_loopback_address_does_not_bypass(self):
        self.assertFalse(api_proxy_authorized("local-secret", "", "8.8.8.8"))


if __name__ == "__main__":
    unittest.main()
