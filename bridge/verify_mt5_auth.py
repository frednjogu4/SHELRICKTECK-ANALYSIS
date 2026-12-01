"""Owner-operated, loopback-only authentication check. Never submits orders.
Run only after START_MT5_AUTH_TEST.bat; do not send credentials to anyone.
"""
import getpass
import json
import re
import secrets
import sys
import urllib.request
from pathlib import Path


def verify():
    # Fixed loopback destination; ignore system proxies and never follow redirects.
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return None
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    token = (Path(__file__).resolve().parent / 'bridge_token.txt').read_text(encoding='utf-8-sig').strip()
    sid = secrets.token_urlsafe(24)

    def send(kind, **values):
        payload = dict(type=kind, token=token, _sid=sid, **values)
        request = urllib.request.Request('http://127.0.0.1:8788/bridge',
                                         data=json.dumps(payload).encode(),
                                         headers={'Content-Type': 'application/json', 'X-Aurum-Session': sid})
        with opener.open(request, timeout=25) as response:
            return json.load(response)

    state = send('diagnostics')
    if not state.get('diagnostics', {}).get('auth_test_mode') or state.get('diagnostics', {}).get('execution_enabled'):
        print('BLOCKED: restart the bridge using START_MT5_AUTH_TEST.bat. Execution must be disabled.')
        return 2
    if input('Authenticate your own account locally, with ALL app execution disabled? Type YES: ') != 'YES':
        print('BLOCKED: owner authorization not supplied.')
        return 2
    login = input('MT5 account number (digits only): ').strip()
    server = input('Exact Exness MT5 server from Personal Area: ').strip()
    environment = input('Account mode (real/demo): ').strip().lower()
    if not re.fullmatch(r'[0-9]{1,20}', login) or environment not in ('real', 'demo') or not server:
        print('FAIL: invalid local account/server/mode configuration; nothing sent.')
        return 1
    if not sys.stdin.isatty():
        print('BLOCKED: use an interactive local console for hidden password input.')
        return 2
    password = getpass.getpass('MT5 password (hidden, not saved): ')
    try:
        result = send('login', login=login, password=password, server=server, environment=environment)
    finally:
        password = None  # Python immutable strings cannot be guaranteed securely zeroed.
    success = result.get('type') == 'logged'
    # Print an allowlist, not a raw reply: broker text could contain sensitive input.
    report = {key: result.get('diagnostics', {}).get(key) for key in (
        'package_version', 'terminal_path_configured', 'configured_terminal_exists',
        'terminal_initialized', 'terminal_connected', 'status', 'step', 'last_error_code',
        'environment', 'last_success', 'auth_test_mode', 'execution_enabled')}
    # Nested evidence is projected to primitive allowlisted fields, never raw replies.
    permissions = result.get('diagnostics', {}).get('permissions', {})
    report['permissions'] = {key: permissions.get(key) for key in (
        'schema', 'observed_at', 'age_seconds', 'freshness', 'status',
        'terminal_connected', 'identity_verified', 'terminal_trade_allowed',
        'terminal_tradeapi_disabled', 'account_trade_allowed', 'account_trade_expert',
        'app_automated_entries', 'app_automatic_position_management', 'entry_authorized')
        if isinstance(permissions.get(key), (str, int, float, bool, type(None)))}
    report['read_only'] = result.get('read_only') if success else None
    print(('PASS' if success else 'FAIL') + ': owner-local authentication ' + ('verified' if success else 'not verified'))
    print(json.dumps(report, indent=2))
    print('No orders sent. Stop this test bridge when finished. Do not share credentials.')
    return 0 if success else 1


if __name__ == '__main__':
    try:
        raise SystemExit(verify())
    except (OSError, ValueError):
        # Never dump exceptions that might include request bodies or local paths.
        print('BLOCKED: local bridge/token unavailable or response invalid. Check the test bridge is running.')
        raise SystemExit(2)
