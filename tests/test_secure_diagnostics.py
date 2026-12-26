"""Synthetic redaction and wire-boundary checks. No broker, network or live orders."""
import contextlib
import io
import json
import logging
import os
import stat
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from bridge import securediagnostics as sd


class SecureDiagnosticTests(unittest.TestCase):
    def test_known_and_runtime_secrets_accounts_paths_urls_and_stack_traces(self):
        with patch.dict(os.environ, {'AURUM_TEST_DIAGNOSTIC_TOKEN': 'SYNTHETIC_ENV_SECRET_4837'}):
            sd.register_secrets('SYNTHETIC_RUNTIME_SECRET_4838')
            text = ('SYNTHETIC_ENV_SECRET_4837 SYNTHETIC_RUNTIME_SECRET_4838 '
                    'password=hidden-value account 1234567890 PID 123456 '
                    'C:\\Users\\PrivateOwner\\Exness MT5\\terminal64.exe '
                    '\\\\private-host\\share\\terminal64.exe /home/private-owner/install '
                    'https://user:pass@example.invalid/path?token=abc123')
            result = sd.safe_text(text, sd.environment_secrets())
            for secret in ('SYNTHETIC_ENV_SECRET_4837', 'SYNTHETIC_RUNTIME_SECRET_4838', 'hidden-value',
                           '1234567890', 'PrivateOwner', 'private-host', 'private-owner', 'abc123'):
                self.assertNotIn(secret, result)
            self.assertIn('••••7890', result)
            self.assertIn('PID 123456', result)
            self.assertIn('[PATH]', result)
            self.assertIn('[REDACTED]', result)
        for token in ('pat_SYNTHETIC_123', 'sk-SYNTHETIC123', 'sk_live_SYNTHETIC123',
                      'pplx-SYNTHETIC123', 'xoxb-SYNTHETIC123', 'AIza' + 'A' * 25,
                      'AC' + 'a' * 32, 'Bearer synthetic-token', 'Basic c3ludGhldGlj'):
            with self.subTest(token=token):
                self.assertNotIn(token, sd.safe_text('provider: ' + token))
        for trace in ('Traceback (most recent call last):\n  File "C:\\Users\\PrivateOwner\\x.py", line 9',
                      'Error: failure\n    at Object.run (/home/private-owner/app.js:9:3)',
                      'At C:\\Users\\PrivateOwner\\x.ps1:9 char:4'):
            self.assertEqual(sd.safe_text(trace), '[EXCEPTION_SUPPRESSED]')

    def test_recursive_redaction_masks_identity_and_omits_credentials(self):
        value = {'account': 1234567890, 'login': '1234567890', 'accountMasked': '1234567890',
                 'server': 'Exness-Exact', 'password': 'synthetic-password', 'token': 'synthetic-token',
                 'nested': [{'authorization': 'Bearer synthetic'}, {'account_id': '1234567890'}],
                 'stack': 'private stack', 'accountKey': 'a' * 32, 'journal_account_key': 'mock-journal-binding'}
        clean = sd.redact(value)
        self.assertEqual(clean['account'], '••••7890')
        self.assertEqual(clean['login'], '••••7890')
        self.assertEqual(clean['accountMasked'], '••••7890')
        self.assertEqual(clean['server'], 'Exness-Exact')
        self.assertEqual(clean['password'], '[REDACTED]')
        self.assertEqual(clean['nested'][0]['authorization'], '[REDACTED]')
        self.assertEqual(clean['nested'][1]['account_id'], '••••7890')
        self.assertEqual(clean['accountKey'], 'a' * 32)
        self.assertEqual(clean['journal_account_key'], 'mock-journal-binding')
        self.assertNotIn('private stack', json.dumps(clean))
        omitted = sd.redact(value, omit_secrets=True)
        self.assertNotIn('password', omitted)
        self.assertNotIn('token', omitted)
        self.assertNotIn('stack', omitted)
        self.assertEqual(sd.safe_server('Exness\u200b-Exact', visible=True), 'Exness\\u200b-Exact')
        self.assertEqual(sd.safe_server(r'Exness\u200b-Exact', visible=True), r'Exness\u200b-Exact')
        self.assertEqual(sd.safe_server(r'Exness\u002f-Exact', visible=True), '[REDACTED]')
        self.assertEqual(sd.safe_server('Exness%2fExact', visible=True), '[REDACTED]')
        self.assertEqual(sd.safe_server('pass%77ord=synthetic', visible=True), '[REDACTED]')
        self.assertEqual(sd.safe_server('password=synthetic'), '[REDACTED]')
        self.assertEqual(sd.safe_text('account CR12345678 VRTC87654321 PID=123456'), 'account ••••5678 ••••4321 PID=123456')
        cycle = {}; cycle['self'] = cycle
        self.assertEqual(sd.redact(cycle), {'self': '[CIRCULAR]'})

    def test_diagnostics_references_history_and_safe_logger(self):
        reference = 'diag-' + 'a' * 24
        self.assertEqual(sd.canonical_code('AUTHORIZATION_FAILED'), 'AUTHENTICATION_FAILED')
        self.assertEqual(sd.canonical_code('not-a-code'), 'UNKNOWN_BRIDGE_ERROR')
        detail = sd.diagnostic('AUTHORIZATION_FAILED', 'mt5-bridge', reference, evidence={'account': 1234567890, 'token': 'synthetic'})
        self.assertEqual(detail['diagnostic_id'], reference)
        self.assertEqual(detail['code'], 'AUTHENTICATION_FAILED')
        self.assertEqual(detail['evidence']['account'], '••••7890')
        self.assertEqual(detail['evidence']['token'], '[REDACTED]')
        reply = sd.error_reply('AUTHORIZATION_FAILED', 'Authorization failed', reference=reference)
        self.assertEqual(reply['legacy_code'], 'AUTHORIZATION_FAILED')
        self.assertEqual(reply['diagnostic_id'], reference)
        clock = [100]
        history = sd.DiagnosticHistory(limit=2, retention_seconds=10, clock=lambda: clock[0])
        history.add(detail); history.add(sd.diagnostic('BRIDGE_OFFLINE')); history.add(sd.diagnostic('IDENTITY_BOUND'))
        self.assertEqual(len(history.snapshot()), 2)
        clock[0] += 11
        self.assertEqual(history.snapshot(), [])
        record = logging.LogRecord('aurum-test', logging.ERROR, __file__, 1, 'password=synthetic %s', ('1234567890',), (ValueError, ValueError('private stack'), None))
        line = sd.SafeFormatter().format(record)
        self.assertNotIn('synthetic', line)
        self.assertNotIn('1234567890', line)
        self.assertNotIn('private stack', line)
        self.assertEqual(json.loads(line)['level'], 'error')

    def test_owner_private_file_logger_rotates_without_raw_data(self):
        with tempfile.TemporaryDirectory() as root, contextlib.redirect_stderr(io.StringIO()):
            directory = Path(root) / 'logs'
            file = directory / 'bridge-123.jsonl'
            logger = sd.configure_logger('aurum.synthetic.rotation', file=file, max_bytes=180, backups=2)
            try:
                logger.info('fixture password=%s account %s', 'synthetic-password', '1234567890')
                logger.info('second fixture')
                logger.info('third fixture')
                self.assertTrue(file.exists())
                self.assertTrue((directory / 'bridge-123.jsonl.1').exists())
                for path in directory.iterdir():
                    raw = path.read_text(encoding='utf-8')
                    self.assertNotIn('synthetic-password', raw)
                    self.assertNotIn('1234567890', raw)
                    if os.name != 'nt':
                        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
                if os.name != 'nt':
                    self.assertEqual(stat.S_IMODE(directory.stat().st_mode), 0o700)
            finally:
                for handler in list(logger.handlers):
                    logger.removeHandler(handler)
                    handler.close()

    def test_primary_successful_wire_diagnostics_redact_nested_data(self):
        import test_mt5_auth_service as fixture
        case = fixture.AuthenticationTests(); case.setUp()
        try:
            reply = case.bridge._wire_reply({'type': 'diagnostics', 'diagnostics': {'permissions': {'freshness': 'CURRENT', 'account': '1234567890', 'server': 'Exness-Exact', 'nested': {'password': 'synthetic-password', 'stack': 'private stack'}}, 'binding': {'account_masked': '1234567890'}}}, 'diagnostics')
            data = reply['diagnostics']
            self.assertEqual(data['permissions']['freshness'], 'CURRENT')
            self.assertEqual(data['permissions']['account'], '••••7890')
            self.assertEqual(data['permissions']['server'], 'Exness-Exact')
            self.assertEqual(data['binding']['account_masked'], '••••7890')
            self.assertNotIn('password', data['permissions']['nested'])
            self.assertNotIn('stack', data['permissions']['nested'])
            self.assertNotIn('synthetic-password', json.dumps(reply))
            self.assertNotIn('1234567890', json.dumps(reply))
        finally:
            case.tearDown()

    def test_primary_direct_and_wire_replies_keep_native_evidence(self):
        import test_mt5_auth_service as fixture
        case = fixture.AuthenticationTests(); case.setUp()
        try:
            case.mt5.login.return_value = False
            direct = case.bridge.handle_login(case.request)
            self.assertEqual(direct['code'], 'AUTHORIZATION_FAILED')
            self.assertEqual(direct['mt5_code'], -6)
            wire = case.bridge._wire_reply(direct, 'login')
            self.assertEqual(wire['code'], 'AUTHENTICATION_FAILED')
            self.assertEqual(wire['legacy_code'], 'AUTHORIZATION_FAILED')
            self.assertEqual(wire['mt5_code'], -6)
            self.assertEqual(wire['diagnostic']['code'], 'AUTHENTICATION_FAILED')
            case.mt5.login.side_effect = RuntimeError(case.request['password'])
            direct = case.bridge.handle_login(case.request)
            self.assertEqual(direct['code'], 'CONNECTOR_ERROR')
            self.assertEqual(case.bridge._wire_reply(direct, 'login')['code'], 'PROVIDER_UNAVAILABLE')
            self.assertNotIn(case.request['password'], json.dumps(direct))
            self.assertEqual(case.bridge._terminal_label(r'C:\Users\PrivateOwner\Exness MT5\terminal64.exe'), '"Exness MT5\\terminal64.exe"')
            self.assertNotIn('PrivateOwner', case.bridge._terminal_label(r'C:\Users\PrivateOwner\terminal64.exe'))
        finally:
            case.tearDown()


if __name__ == '__main__':
    unittest.main()
