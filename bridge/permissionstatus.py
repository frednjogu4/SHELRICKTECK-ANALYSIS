"""Read-only permission evidence: no MT5 import, credentials, settings or orders."""
import math

MAX_PERMISSION_AGE_SECONDS = 45
FLAG_NAMES = (
    'terminal_connected', 'terminal_trade_allowed', 'terminal_tradeapi_disabled',
    'account_trade_allowed', 'account_trade_expert', 'identity_verified',
)


def flag(value):
    """A missing connector field is UNKNOWN, never False or permission ON."""
    return value if isinstance(value, bool) else None


def permission_snapshot(terminal, account, *, observed_at, identity_verified=None):
    return {
        'observed_at': observed_at,
        'terminal_available': terminal is not None,
        'account_available': account is not None,
        'terminal_connected': flag(getattr(terminal, 'connected', None)),
        'terminal_trade_allowed': flag(getattr(terminal, 'trade_allowed', None)),
        'terminal_tradeapi_disabled': flag(getattr(terminal, 'tradeapi_disabled', None)),
        'account_trade_allowed': flag(getattr(account, 'trade_allowed', None)),
        'account_trade_expert': flag(getattr(account, 'trade_expert', None)),
        'identity_verified': flag(identity_verified),
    }


def permission_report(snapshot, *, now, refresh_state='CURRENT', automation_locked=True):
    snapshot = snapshot or {}
    observed = snapshot.get('observed_at')
    valid_time = (not isinstance(observed, bool) and isinstance(observed, (int, float))
                  and math.isfinite(observed) and observed > 0)
    age = now-observed if valid_time else None
    if refresh_state in ('BUSY', 'REFRESH_FAILED'):
        freshness = refresh_state
    elif age is None or age < -5:
        freshness = 'UNKNOWN'
    elif age > MAX_PERMISSION_AGE_SECONDS:
        freshness = 'STALE'
    else:
        freshness = 'CURRENT'
    checks = []
    definitions = (
        ('terminal_connected', True, 'BROKER_DISCONNECTED', 'Terminal broker connectivity'),
        ('identity_verified', True, 'IDENTITY_UNVERIFIED', 'Bound Exness account identity'),
        ('account_trade_allowed', True, 'ACCOUNT_TRADE_RESTRICTED', 'Account trading permission'),
        ('account_trade_expert', True, 'ACCOUNT_PROGRAMMATIC_RESTRICTED', 'Account programmatic/EA permission'),
        ('terminal_trade_allowed', True, 'TERMINAL_TRADE_PERMISSION_OFF', 'Terminal Algo Trading / programmatic permission'),
        ('terminal_tradeapi_disabled', False, 'PYTHON_API_DISABLED', 'External Python trading API restriction'),
    )
    for name, expected, code, label in definitions:
        value = flag(snapshot.get(name))
        status = 'UNKNOWN' if freshness != 'CURRENT' or value is None else 'PASSED' if value == expected else 'FAILED'
        checks.append({'name': name, 'label': label, 'status': status, 'code': code})
    failed = [c['code'] for c in checks if c['status'] == 'FAILED']
    unknown = [c['name'] for c in checks if c['status'] == 'UNKNOWN']
    return {
        'schema': 'mt5-permissions-v1',
        'source': 'Local MT5 terminal_info/account_info',
        'observed_at': observed if valid_time else None,
        'age_seconds': round(max(0, age), 3) if age is not None and math.isfinite(age) else None,
        'max_age_seconds': MAX_PERMISSION_AGE_SECONDS,
        'freshness': freshness,
        **{name: flag(snapshot.get(name)) for name in FLAG_NAMES},
        'terminal_available': flag(snapshot.get('terminal_available')),
        'account_available': flag(snapshot.get('account_available')),
        'checks': checks,
        'blockers': failed,
        'unknown': unknown,
        'status': 'BLOCKED' if failed else 'UNKNOWN' if unknown else 'FLAGS_ON_NOT_AUTHORIZATION',
        'app_automated_entries': 'DISABLED_DURING_REPAIR' if automation_locked else 'NOT_VERIFIED',
        'app_automatic_position_management': 'DISABLED_DURING_REPAIR' if automation_locked else 'NOT_VERIFIED',
        'entry_authorized': False,
        'diagnostic_only': True,
        'note': 'MT5 terminal/programmatic permission is separate from application automation. No setting changed, no order sent, queued or retried. Flags ON do not authorize execution.',
    }
