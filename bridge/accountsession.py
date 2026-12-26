"""In-memory read-only Exness session consent; never credentials or persistent data."""
import hashlib
import re
import secrets
import threading
import time

CONTRACT = 'exness-readonly-session-v1'
CONSENT = 'EXNESS_READ_ONLY_SESSION'
ACCOUNT_MODE_ONLY = True  # Code-owned; no environment, browser or query override.
SESSION_SECONDS = 900
# PC-local app sessions (owner decision 18 Dec 2026): stay connected until logout, disconnect,
# account/identity change or the bridge/PC stops. No fixed 15-minute expiry: the window slides
# forward on every verified read, so it lapses only if the PC-local app stops talking to the bridge
# for SESSION_SECONDS (e.g. the tab or PC is gone). Every socket close, login, logout and identity
# change still revokes it at once. Hosted / remote sessions keep the fixed 15-minute window.
LOCAL_SESSION_IDLE_SECONDS = SESSION_SECONDS


class SessionRejected(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def identity(account, terminal, mode):
    if terminal is None or getattr(terminal, 'connected', None) is not True:
        raise SessionRejected('SESSION_DISCONNECTED')
    login = getattr(account, 'login', None)
    server = getattr(account, 'server', None)
    company = getattr(account, 'company', None)
    currency = getattr(account, 'currency', None)
    if type(login) is not int or login <= 0:
        raise SessionRejected('SESSION_IDENTITY_UNVERIFIED')
    if not isinstance(server, str) or not server.strip() or len(server) > 128 or any(ord(c) < 32 for c in server):
        raise SessionRejected('SESSION_SERVER_UNVERIFIED')
    if not isinstance(company, str) or not re.match(r'^exness\b', company.strip(), re.I):
        raise SessionRejected('SESSION_BROKER_MISMATCH')
    if not isinstance(currency, str) or not re.fullmatch(r'[A-Z]{3}', currency):
        raise SessionRejected('SESSION_CURRENCY_UNVERIFIED')
    if mode not in ('real', 'demo'):
        raise SessionRejected('SESSION_MODE_UNVERIFIED')
    return (login, server.strip().casefold(), company.strip().casefold(), currency, mode)


class AccountSessions:
    def __init__(self, clock=time.time):
        self.now = clock
        self.lock = threading.RLock()
        self.rows = {}

    def revoke(self, session):
        if not isinstance(session, str):
            return
        with self.lock:
            self.rows.pop(session, None)

    def grant(self, session, fingerprint, consent, persistent=False):
        with self.lock:
            if not isinstance(session, str) or not session or consent != CONSENT:
                raise SessionRejected('SESSION_CONSENT_REQUIRED')
            now = self.now()
            for key in list(self.rows):
                if self.rows[key]['expires_at'] <= now:
                    self.rows.pop(key, None)
            if session not in self.rows and len(self.rows) >= 512:
                raise SessionRejected('SESSION_CAPACITY_REACHED')
            self.rows[session] = {'identity': fingerprint, 'started_at': now,
                                  'expires_at': now + (LOCAL_SESSION_IDLE_SECONDS if persistent else SESSION_SECONDS),
                                  'persistent': persistent is True, 'ref': secrets.token_hex(12)}
            return self.check(session, fingerprint)

    def persistent_alive(self, session):
        """True while a PC-local (persistent) session is inside its idle window. Read-only: never slides it."""
        if not isinstance(session, str):
            return False
        with self.lock:
            row = self.rows.get(session)
            return bool(row and row.get('persistent') and row['started_at'] <= self.now() < row['expires_at'])

    def check(self, session, fingerprint):
        if not isinstance(session, str):
            raise SessionRejected('SESSION_AUTHENTICATION_REQUIRED')
        with self.lock:
            row = self.rows.get(session)
            if not row:
                raise SessionRejected('SESSION_AUTHENTICATION_REQUIRED')
            now = self.now()
            if not row['started_at'] <= now < row['expires_at']:
                self.rows.pop(session, None)
                raise SessionRejected('SESSION_EXPIRED')
            if row['identity'] != fingerprint:
                self.rows.pop(session, None)
                raise SessionRejected('SESSION_IDENTITY_CHANGED')
            if row.get('persistent'):
                row['expires_at'] = now + LOCAL_SESSION_IDLE_SECONDS  # slides while the PC-local app is in use
            # The public reference is a non-authenticating generation fingerprint, not the internal session ID.
            public_ref = hashlib.sha256(('aurum-public-session-ref|' + row['ref']).encode()).hexdigest()[:24]
            return {'contract': CONTRACT, 'consent': 'CONSENTED_READ_ONLY', 'ref': public_ref,
                    'started_at': row['started_at'], 'expires_at': row['expires_at'],
                    'verified_at': now, 'environment': fingerprint[4], 'currency': fingerprint[3],
                    'persistent': bool(row.get('persistent')),
                    'ends_on': 'LOGOUT_DISCONNECT_OR_SHUTDOWN' if row.get('persistent') else 'FIXED_15_MINUTES'}
