"""Read-only status projection. No connector, storage, authorization or trading API.
Permission flags, authenticated identity and application execution are separate facts.
This module can only describe READ_ONLY/EMERGENCY_STOP, never grant permission.
"""
import math


def readonly_diagnostic_state(*, auth, permissions, environment, stopped, release):
    auth = auth if isinstance(auth, dict) else {}
    p = permissions if isinstance(permissions, dict) else {}
    release = release if isinstance(release, dict) else {}
    stamp = auth.get('last_success')
    auth_record_valid = (auth.get('status') == 'authenticated'
                         and type(stamp) in (int, float) and math.isfinite(stamp) and stamp > 0)
    observed = p.get('observed_at')
    current = (p.get('schema') == 'mt5-permissions-v1' and p.get('freshness') == 'CURRENT'
               and type(observed) in (int, float) and math.isfinite(observed) and observed > 0)
    identity = current and p.get('identity_verified') is True
    verified = auth_record_valid and identity and p.get('terminal_connected') is True
    flags = {'terminal_connected': True, 'identity_verified': True, 'terminal_trade_allowed': True,
             'terminal_tradeapi_disabled': False, 'account_trade_allowed': True, 'account_trade_expert': True}
    blockers = []
    if stopped is True:
        blockers.append('EMERGENCY_STOP')
    elif stopped is not False:
        blockers.append('STOP_STATE_UNVERIFIED')
    if release.get('executionAvailable') is not True:
        blockers.append('RELEASE_EXECUTION_UNAVAILABLE')
    if not auth_record_valid:
        blockers.append('AUTHENTICATION_UNVERIFIED')
    if not identity:
        blockers.append('ACCOUNT_IDENTITY_UNVERIFIED')
    if not current:
        blockers.append('PERMISSION_EVIDENCE_UNVERIFIED')
    for name, expected in flags.items():
        if p.get(name) is not expected:
            blockers.append(name.upper() + '_UNVERIFIED_OR_RESTRICTED')
    if environment == 'real':
        blockers.append('REAL_EXECUTION_DISABLED')
    elif environment != 'demo':
        blockers.append('ACCOUNT_MODE_UNVERIFIED')
    # Neither an auth record, review/sign-off nor any hypothetical release toggle
    # can turn this diagnostic projection into execution authority.
    blockers.append('DIAGNOSTIC_NOT_EXECUTION_AUTHORITY')
    return {'schema': 'mt5-readonly-state-v1', 'observed_at': p.get('observed_at'),
            'state': 'EMERGENCY_STOP' if stopped is True else 'READ_ONLY',
            'read_only': True, 'execution_enabled': False, 'entry_authorized': False,
            'authentication': 'VERIFIED' if verified else 'DENIED' if auth.get('status') == 'failed' else 'UNVERIFIED',
            'connection': 'CONNECTED' if verified else 'DISCONNECTED' if current and p.get('terminal_connected') is False else 'VERIFYING',
            'environment': environment if current and identity else None,
            'permission_flags_on': current and all(p.get(k) is v for k, v in flags.items()),
            'stop_latched': stopped if type(stopped) is bool else None,
            'code': blockers[0], 'blockers': blockers}
