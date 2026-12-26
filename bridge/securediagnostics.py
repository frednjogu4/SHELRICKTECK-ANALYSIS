"""Shared MT5 diagnostic boundary. Never persist or return raw authentication/provider data."""
import datetime
import json
import logging
import math
import os
import re
import secrets
import subprocess
import threading
import time
from logging.handlers import RotatingFileHandler
from pathlib import Path

REDACTED = '[REDACTED]'
MASK = '••••'
CODES = {
    'BRIDGE_OFFLINE': ('The local bridge could not be reached.', 'Check the intended local installation and its bridge window; start it explicitly if it is not running. Do not launch another copy.', 'temporary'),
    'BRIDGE_MULTIPLE_INSTANCES': ('More than one bridge or a conflicting listener was found.', 'Inspect the PID and installation locally; the owner must choose and stop only the intended extra process. No process was stopped or restarted automatically.', 'owner'),
    'IDENTITY_BOUND': ('Identity verification failed: this bridge is already bound to a different account or server.', 'Compare the masked accounts and exact server locally. Inspect existing positions before an owner-managed restart; browser disconnect does not clear the binding. No automatic rebind, restart or login retry is performed.', 'owner'),
    'IDENTITY_MISMATCH': ('Identity verification failed: the requested and observed identities do not match.', 'Compare the masked account and exact server with MT5 and Exness Personal Area; explicitly reconnect only when they match.', 'owner'),
    'AUTHENTICATION_FAILED': ('Authentication failed or was rejected.', 'Verify the exact Exness server, selected account mode and trading password locally. Do not share credentials; explicitly retry only after reviewing the terminal.', 'owner'),
    'SERVER_MISMATCH': ('Identity verification failed: the authenticated server differs from the requested server.', 'Compare the exact server shown in MT5 and Exness Personal Area; enter that server explicitly.', 'owner'),
    'ACCOUNT_MISMATCH': ('Identity verification failed: the authenticated account differs from the requested account.', 'Compare the masked accounts locally and confirm the intended account in MT5; no account switch is performed automatically.', 'owner'),
    'CONNECTION_TIMEOUT': ('The connection or verification timed out; its outcome is unverified.', 'Inspect the terminal and wait for its result before explicitly retrying. No automatic login replay or order is performed.', 'temporary'),
    'INVALID_CONFIGURATION': ('The bridge or connection configuration is invalid or incomplete.', 'Review the local configuration and required fields without sharing credentials; correct it explicitly and retry.', 'owner'),
    'PROVIDER_UNAVAILABLE': ('The broker or a third-party provider is unavailable; no outcome is assumed.', 'Check the terminal and provider connectivity; wait for recovery and inspect the outcome before explicitly retrying.', 'temporary'),
    'UNKNOWN_BRIDGE_ERROR': ('The bridge could not complete the operation; internal details are suppressed.', 'Use the diagnostic reference and check the intended bridge console locally. Do not retry an uncertain order; inspect its outcome first.', 'temporary'),
}
ALIASES = {
    'BRIDGE_UNREACHABLE': 'BRIDGE_OFFLINE', 'BRIDGE_TRANSPORT_UNAVAILABLE': 'BRIDGE_OFFLINE', 'BRIDGE_TRANSPORT_CLOSED': 'BRIDGE_OFFLINE', 'BRIDGE_CLOSED': 'BRIDGE_OFFLINE',
    'BRIDGE_PORT_BUSY': 'BRIDGE_MULTIPLE_INSTANCES', 'PORT_IN_USE': 'BRIDGE_MULTIPLE_INSTANCES', 'MULTIPLE_INSTANCES': 'BRIDGE_MULTIPLE_INSTANCES',
    'BRIDGE_TOKEN_REJECTED': 'AUTHENTICATION_FAILED', 'BRIDGE_TOKEN_REQUIRED': 'AUTHENTICATION_FAILED', 'BRIDGE_AUTH_REQUIRED': 'AUTHENTICATION_FAILED', 'AUTHORIZATION_FAILED': 'AUTHENTICATION_FAILED', 'AUTH_REQUIRED': 'AUTHENTICATION_FAILED', 'auth_required': 'AUTHENTICATION_FAILED', 'PASSWORD_REQUIRED': 'AUTHENTICATION_FAILED', 'SESSION_AUTHENTICATION_REQUIRED': 'AUTHENTICATION_FAILED', 'SESSION_CONSENT_REQUIRED': 'AUTHENTICATION_FAILED', 'INVALID_LOGIN': 'INVALID_CONFIGURATION',
    'SERVER_REQUIRED': 'INVALID_CONFIGURATION', 'SERVER_INVALID_CHARACTERS': 'INVALID_CONFIGURATION', 'INVALID_MODE': 'INVALID_CONFIGURATION', 'BRIDGE_PROTOCOL_ERROR': 'INVALID_CONFIGURATION', 'BRIDGE_DESTINATION_REJECTED': 'INVALID_CONFIGURATION', 'TERMINAL_MISMATCH': 'INVALID_CONFIGURATION', 'TERMINAL_NOT_FOUND': 'INVALID_CONFIGURATION', 'MT5_GATEWAY_URL_INVALID': 'INVALID_CONFIGURATION', 'MT5_GATEWAY_TOKEN_NOT_CONFIGURED': 'INVALID_CONFIGURATION',
    'AUTH_TIMEOUT': 'CONNECTION_TIMEOUT', 'BRIDGE_RESPONSE_TIMEOUT': 'CONNECTION_TIMEOUT', 'BRIDGE_DIAGNOSTIC_TIMEOUT': 'CONNECTION_TIMEOUT', 'LOGIN_OUTCOME_UNVERIFIED': 'CONNECTION_TIMEOUT', 'AUTH_BUSY': 'CONNECTION_TIMEOUT',
    'BROKER_MISMATCH': 'IDENTITY_MISMATCH', 'SESSION_IDENTITY_CHANGED': 'IDENTITY_MISMATCH', 'SESSION_BROKER_MISMATCH': 'IDENTITY_MISMATCH', 'MT5_ACCOUNT_CHANGED': 'ACCOUNT_MISMATCH', 'ACCOUNT_IDENTITY_MISMATCH': 'ACCOUNT_MISMATCH',
    'TERMINAL_UNAVAILABLE': 'PROVIDER_UNAVAILABLE', 'NETWORK_DISCONNECTED': 'PROVIDER_UNAVAILABLE', 'MT5_TERMINAL_RECONNECTING': 'PROVIDER_UNAVAILABLE', 'MT5_TERMINAL_DISCONNECTED': 'PROVIDER_UNAVAILABLE', 'TERMINAL_NOT_CONNECTED': 'PROVIDER_UNAVAILABLE', 'ACCOUNT_UNAVAILABLE': 'PROVIDER_UNAVAILABLE', 'INITIALIZATION_FAILED': 'PROVIDER_UNAVAILABLE', 'CONNECTOR_ERROR': 'PROVIDER_UNAVAILABLE', 'MT5_GATEWAY_UNAVAILABLE': 'BRIDGE_OFFLINE', 'MT5_GATEWAY_AUTH_FAILED': 'AUTHENTICATION_FAILED', 'MT5_GATEWAY_PROTOCOL_UNVERIFIED': 'INVALID_CONFIGURATION',
}

_SECRET_KEY = re.compile(r'pass(?:word|wd|phrase)?|token|secret|api[_-]?key|authorization|cookie|credential|private[_-]?key|access[_-]?key|diag(?:nostic)?[_-]?key|(?:encryption|signing|webhook)[_-]?key|(?:twilio[_-]?)?account[_-]?sid|(?:from|recipient|phone)[_-]?number|session(?:[_-]?(?:id|key|ref))?$|^_?sid$|^pat$|^ref$|auth[_-]?(?:payload|data|body|request|response)|broker[_-]?auth|^headers?$|x[-_]ai[-_]', re.I)
_ACCOUNT_KEY = re.compile(r'^(?:account(?:[_-]?(?:number|id|no|login|masked))?|login(?:[_-]?(?:id|number))?|mt5[_-]?account(?:[_-]?(?:number|id))?|accountid|loginid|requested[_-]?account[_-]?masked)$', re.I)
_MASKED = re.compile(r'^[•*x]{3,}[A-Za-z0-9]{0,4}$', re.I)
_ID = re.compile(r'^[A-Za-z0-9_.:-]{1,80}$')
_SECRET_TEXT = re.compile(r'\b(?:pat_[A-Za-z0-9_-]+|sk-[A-Za-z0-9_-]+|sk_(?:live|test)_[A-Za-z0-9_]+|pplx-[A-Za-z0-9_-]+|cfat_[A-Za-z0-9_-]+|github_pat_[A-Za-z0-9_]+|gh[pousr]_[A-Za-z0-9_]+|xox[baprs]-[A-Za-z0-9-]+|AIza[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16}|AC[a-f0-9]{32}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|Bearer\s+[^\s,;]+|Basic\s+[A-Za-z0-9+/=]+)', re.I)
_ASSIGNMENT = re.compile(r'(?i)(\b(?:[A-Za-z0-9_]*?(?:password|passwd|passphrase|token|secret|api[_-]?key|authorization|cookie|session[_-]?id)|(?:AURUM|DERIV|OPENAI|ANTHROPIC|PERPLEXITY|TWILIO|FIRECRAWL|WA)_[A-Z0-9_]+)\b["\']?\s*[:=]\s*)(?:"[^"\r\n]*"|\x27[^\x27\r\n]*\x27|[^\s,;}&]+)')
_ACCOUNT_TEXT = re.compile(r'(?i)(\b(?:account(?:[ _-]?(?:number|id|no))?|login(?:[ _-]?(?:id|number))?)\b["\']?\s*[:=#]?\s*)((?:CR|VRTC|MF|MLT|VRW|ROT)?[0-9]{4,20})(?![A-Za-z0-9])')
_BROKER_ACCOUNT = re.compile(r'\b(?:CR|VRTC|MF|MLT|VRW|ROT)[0-9]{5,20}\b', re.I)
_LONG_NUMBER = re.compile(r'(?<![A-Za-z0-9_-])(?<!pid )(?<!pid:)(?<!pid=)\d{6,20}(?![A-Za-z0-9_-])', re.I)
_PATH = re.compile(r'(?i)(?:[A-Z]:\\|\\\\[^\\\s]+\\[^\\\s]+|/(?:home|Users|var|tmp|private|workspace)/)[^\s,;"\']+')


def mask_account(value):
    text = str(value) if value is not None and not isinstance(value, bool) else ''
    if _MASKED.fullmatch(text):
        return text
    if not text:
        return MASK
    return MASK + text[-4:] if len(text) > 4 and text[-4:].isascii() and text[-4:].isalnum() else MASK


def safe_server(value, visible=False):
    if not isinstance(value, str):
        return None
    if not value or len(value) > 256:
        return None
    probe = re.sub(r'\\u([0-9a-fA-F]{4})', lambda m: '' if int(m.group(1), 16) < 32 or int(m.group(1), 16) > 126 else m.group(), value) if visible else value
    probe = re.sub(r'%([0-9a-fA-F]{2})', lambda m: chr(int(m.group(1), 16)), probe)
    if re.search(r'(?i)(?:password|passwd|token|secret|authorization|cookie|credential|session[_-]?id|api[_-]?key|bearer|basic|https?://|[=@?&\\/])', probe):
        return REDACTED
    if re.fullmatch(r'[0-9]{5,20}', value.strip()):
        return REDACTED
    if visible:
        return ''.join(c if 32 <= ord(c) <= 126 else '\\u%04x' % ord(c) for c in value)[:256]
    return value if all(32 <= ord(c) <= 126 for c in value) else None


def safe_text(value, secrets=()):
    if not isinstance(value, (str, int, float)) or isinstance(value, bool):
        return ''
    text = str(value)
    if re.search(r'Traceback \(most recent call last\)|File ["\'][^"\']+["\'], line \d+|\bat\s+[^\n]+:\d+:\d+|(?:node:)?internal/[^\s]+|^\s*At (?:line|[A-Z]:\\|/)|CategoryInfo\s*:', text, re.I):
        return '[EXCEPTION_SUPPRESSED]'
    with _RUNTIME_LOCK:
        known = set(_RUNTIME_SECRETS)
    for secret in sorted(known | {str(s) for s in secrets if isinstance(s, (str, int)) and not isinstance(s, bool) and str(s)}, key=len, reverse=True):
        if len(secret) >= 4:
            text = text.replace(secret, REDACTED)
    text = re.sub(r'-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*', REDACTED, text)
    text = _SECRET_TEXT.sub(REDACTED, text)
    text = _ASSIGNMENT.sub(lambda m: m.group(1) + REDACTED, text)
    text = re.sub(r'(?i)(https?://)[^/\s:@]+:[^@\s/]+@', r'\1[REDACTED]@', text)
    text = re.sub(r'(?i)(https?://[^\s?&#]+)[?#][^\s"\']+', r'\1[REDACTED]', text)
    text = _ACCOUNT_TEXT.sub(lambda m: m.group(1) + mask_account(m.group(2)), text)
    text = _BROKER_ACCOUNT.sub(lambda m: mask_account(m.group()), text)
    text = _LONG_NUMBER.sub(lambda m: mask_account(m.group()), text)
    text = _PATH.sub('[PATH]', text)
    text = re.sub(r'[\x00-\x08\x0b-\x1f\x7f]', ' ', text)
    return text[:4096]


_RUNTIME_SECRETS = set()
_RUNTIME_LOCK = threading.RLock()


def register_secrets(*values):
    with _RUNTIME_LOCK:
        for value in values:
            if isinstance(value, str) and 4 <= len(value) <= 4096:
                _RUNTIME_SECRETS.add(value)


def environment_secrets(env=None):
    env = os.environ if env is None else env
    values = [v for k, v in env.items() if isinstance(v, str) and v and _SECRET_KEY.search(k) and len(v) >= 4]
    if env is os.environ:
        with _RUNTIME_LOCK:
            values.extend(_RUNTIME_SECRETS)
    return tuple(values)


def redact(value, secrets=(), *, depth=0, active=None, omit_secrets=False):
    """Bounded, cycle-safe, no accessors. Account fields are masked, not removed."""
    if depth > 8:
        return '[TRUNCATED]'
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value if not isinstance(value, float) or math.isfinite(value) else None
    if isinstance(value, str):
        return safe_text(value, secrets)
    if isinstance(value, (Exception, BaseException)):
        return '[EXCEPTION_SUPPRESSED]'
    if isinstance(value, (tuple, list)):
        return [redact(item, secrets, depth=depth + 1, active=active, omit_secrets=omit_secrets) for item in value[:100]]
    if not isinstance(value, dict):
        return '[UNSUPPORTED]'
    active = set() if active is None else active
    if id(value) in active:
        return '[CIRCULAR]'
    active.add(id(value))
    try:
        out = {}
        for key, item in list(value.items())[:100]:
            key = str(key)[:128]
            auth_object = key.lower() in ('auth', 'authentication') and (isinstance(item, (dict, list, tuple)) or str(item).lower() not in ('verified', 'unverified', 'failed', 'required', 'none', 'not_authenticated'))
            if _SECRET_KEY.search(key) or auth_object:
                if omit_secrets:
                    continue
                out[key] = REDACTED
            elif _ACCOUNT_KEY.fullmatch(key):
                out[key] = mask_account(item) if isinstance(item, (str, int)) and not isinstance(item, bool) else None
            elif key in ('server', 'selected_server', 'account_snapshot_server'):
                out[key] = safe_server(item)
            elif key == 'requested_server_visible':
                out[key] = safe_server(item, visible=True)
            elif key in ('accountKey', 'account_key', 'journal_account_key'):
                out[key] = item if isinstance(item, str) and re.fullmatch(r'[a-f0-9]{32}|[A-Za-z0-9_-]{1,64}', item) and not re.search(r'(?i)(password|token|secret)', item) else REDACTED
            elif key in ('source_fingerprint', 'disk_source_fingerprint', 'install_label', 'terminal_path_label'):
                out[key] = item if isinstance(item, str) and re.fullmatch(r'[a-f0-9]{6,64}', item) else None
            elif key in ('stack', 'stack_trace', 'traceback', 'exception', 'cause'):
                if omit_secrets:
                    continue
                out[key] = '[EXCEPTION_SUPPRESSED]'
            else:
                out[key] = redact(item, secrets, depth=depth + 1, active=active, omit_secrets=omit_secrets)
        return out
    finally:
        active.remove(id(value))


def canonical_code(code):
    return code if isinstance(code, str) and code in CODES else ALIASES.get(code, 'UNKNOWN_BRIDGE_ERROR') if isinstance(code, str) else 'UNKNOWN_BRIDGE_ERROR'


def correlation(value=None):
    if isinstance(value, str) and re.fullmatch(r'diag-(?:[a-f0-9]{24}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})', value):
        return value
    return 'diag-' + secrets.token_hex(12)


def timestamp(value=None):
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return datetime.datetime.fromtimestamp(value, datetime.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def diagnostic(code='UNKNOWN_BRIDGE_ERROR', component='mt5-bridge', reference=None, *, description=None, recovery=None, now=None, evidence=None):
    canonical = canonical_code(code)
    default, action, kind = CODES[canonical]
    result = {'code': canonical, 'description': safe_text(description) if isinstance(description, str) and description else default,
              'timestamp': timestamp(now), 'component': str(component)[:64] if isinstance(component, str) and re.fullmatch(r'[A-Za-z0-9_.-]{1,64}', component) else 'mt5-bridge',
              'diagnostic_id': correlation(reference), 'recovery': safe_text(recovery) if isinstance(recovery, str) and recovery else action,
              'intervention': kind, 'temporary': kind == 'temporary'}
    if isinstance(evidence, dict):
        result['evidence'] = redact(evidence)
    return result


def error_reply(code, message, component='mt5-bridge', reference=None, *, step=None, **fields):
    canonical = canonical_code(code)
    diag = diagnostic(canonical, component, reference)
    reply = {'type': 'error', 'code': canonical, 'message': safe_text(message) if isinstance(message, str) else diag['description'],
             'diagnostic': diag, 'diagnostic_code': canonical, 'diagnostic_id': diag['diagnostic_id']}
    if code != canonical:
        reply['legacy_code'] = code
    if isinstance(step, str):
        reply['step'] = step
    for key, value in fields.items():
        if key not in ('diagnostic', 'diagnostic_code', 'diagnostic_id', 'code', 'message', 'type', 'step'):
            reply[key] = redact(value)
    return reply


def provider_message(value):
    """Only fixed phrases can cross the third-party boundary; never echo arbitrary provider text."""
    text = str(value or '').lower()
    for pattern, safe in ((r'authorization failed|auth failed|invalid account', 'Authorization failed'),
                          (r'ipc timeout|timed out|timeout', 'IPC timeout'), (r'no ipc connection|ipc connection', 'No IPC connection'),
                          (r'no connection|network', 'No connection'), (r'invalid params|invalid parameter', 'Invalid parameters'),
                          (r'not found|not exist', 'Not found'), (r'terminal: success|^success$|request completed|^done$', 'Success'),
                          (r'trade disabled|not allowed|forbidden', 'Trading not permitted'), (r'too many requests', 'Too many requests'),
                          (r'not enough money|no money', 'Insufficient funds'), (r'invalid stops', 'Invalid stops'), (r'market closed', 'Market closed'), (r'requote', 'Requote')):
        if re.search(pattern, text):
            return safe
    return 'Provider details suppressed.'


class DiagnosticHistory:
    """Bounded process memory; never stores raw payloads, session IDs or credentials."""
    def __init__(self, limit=100, retention_seconds=86400, clock=time.time):
        self.limit, self.retention_seconds, self.clock = limit, retention_seconds, clock
        self.rows = []
        self.lock = threading.RLock()

    def add(self, item):
        if not isinstance(item, dict) or item.get('code') not in CODES:
            return None
        clean = diagnostic(item['code'], item.get('component', 'mt5-bridge'), item.get('diagnostic_id'),
                           description=item.get('description'), recovery=item.get('recovery'), evidence=item.get('evidence'))
        if isinstance(item.get('timestamp'), str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}T[0-9:.]+Z', item['timestamp']):
            clean['timestamp'] = item['timestamp']
        with self.lock:
            self.rows = [row for row in self.rows if row[1]['diagnostic_id'] != clean['diagnostic_id']]
            self.rows.append((self.clock(), clean))
            self._prune()
        return dict(clean)

    def _prune(self):
        cutoff = self.clock() - self.retention_seconds
        self.rows = [(at, row) for at, row in self.rows if at >= cutoff][-self.limit:]

    def snapshot(self):
        with self.lock:
            self._prune()
            return [dict(row) for _, row in reversed(self.rows)]


class SafeFormatter(logging.Formatter):
    def format(self, record):
        message = record.getMessage()
        event = {'timestamp': timestamp(record.created), 'level': record.levelname.lower(), 'component': safe_text(record.name), 'message': safe_text(message, environment_secrets())}
        if getattr(record, 'diagnostic', None):
            event['diagnostic'] = redact(record.diagnostic)
        if getattr(record, 'correlation_id', None):
            event['diagnostic_id'] = correlation(record.correlation_id)
        # Do not include exc_info, stack_info, args, request bodies or paths.
        return json.dumps(event, ensure_ascii=False, separators=(',', ':'))


def protect_diagnostic_path(path, directory=False):
    """Fail closed on Windows ACL errors; POSIX uses owner-only modes."""
    path = str(path)
    if os.name != 'nt':
        os.chmod(path, 0o700 if directory else 0o600)
        return
    system = os.path.join(os.environ.get('SystemRoot', r'C:\Windows'), 'System32')
    flags = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
    owner = subprocess.run([os.path.join(system, 'whoami.exe'), '/user', '/fo', 'csv', '/nh'], capture_output=True, text=True, timeout=10, creationflags=flags, check=False)
    match = re.search(r'S-1-\d+(?:-\d+)+', owner.stdout or '', re.I) if owner.returncode == 0 else None
    if not match:
        raise OSError('Diagnostic log owner unavailable')
    result = subprocess.run([os.path.join(system, 'icacls.exe'), path, '/inheritance:r', '/grant:r', '*' + match.group() + (':(OI)(CI)F' if directory else ':F')], capture_output=True, timeout=10, creationflags=flags, check=False)
    if result.returncode != 0:
        raise OSError('Diagnostic log permissions unavailable')


class PrivateRotatingFileHandler(RotatingFileHandler):
    def _open(self):
        fd = os.open(self.baseFilename, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
        try:
            protect_diagnostic_path(self.baseFilename)
            return os.fdopen(fd, self.mode, encoding=self.encoding, errors=self.errors)
        except Exception:
            os.close(fd)
            raise

    def handleError(self, record):
        # Never let logging's default traceback expose a path or exception to stderr.
        try:
            self.close()
        except Exception:
            pass


class PrivateStreamHandler(logging.StreamHandler):
    def handleError(self, record):
        pass


def configure_logger(name, *, file=None, max_bytes=1048576, backups=5, retention_days=7):
    logger = logging.getLogger(name)
    logger.setLevel(logging.INFO)
    logger.propagate = False
    if not any(getattr(h, '_aurum_secure', False) and not isinstance(h, RotatingFileHandler) for h in logger.handlers):
        handler = PrivateStreamHandler()
        handler._aurum_secure = True
        handler.setFormatter(SafeFormatter())
        logger.addHandler(handler)
    if file:
        try:
            path = Path(file)
            if any(getattr(h, 'baseFilename', None) == os.path.abspath(path) for h in logger.handlers):
                return logger
            path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            protect_diagnostic_path(path.parent, directory=True)
            handler = PrivateRotatingFileHandler(path, maxBytes=max_bytes, backupCount=backups, encoding='utf-8')
            handler._aurum_secure = True
            handler.setFormatter(SafeFormatter())
            logger.addHandler(handler)
            cutoff = time.time() - retention_days * 86400
            prefix = path.stem.rsplit('-', 1)[0]
            for old in path.parent.glob(prefix + '-*.jsonl*'):
                try:
                    if old.stat().st_mtime < cutoff:
                        old.unlink()
                except OSError:
                    pass
        except (OSError, subprocess.SubprocessError):
            pass  # stdout remains; never expose a path or exception
    return logger
