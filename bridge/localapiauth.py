"""Small, dependency-free gate for LAN requests to the local analysis API."""
import hmac
import ipaddress


def api_proxy_authorized(expected_token, supplied_token, peer_ip):
    """All API clients require the configured token, including loopback.

    Origin/Host verification is a separate mandatory HTTP boundary. No token
    configured means disabled API proxy, never an unauthenticated LAN mode.
    """
    expected = str(expected_token or "")
    supplied = str(supplied_token or "")
    return bool(expected and supplied) and hmac.compare_digest(supplied, expected)

# Bounded process-local request budget. Count the socket peer, never forwarded
# IP headers; failed auth and reconnects share the same allowance.
import threading
import time
_RATE_LOCK = threading.Lock()
_RATE_BUCKETS = {}

def local_request_allowed(peer_ip, now=None, limit=600):
    now = time.monotonic() if now is None else now
    key = str(peer_ip or '?')[:64]
    with _RATE_LOCK:
        if key not in _RATE_BUCKETS and len(_RATE_BUCKETS) >= 1024:
            for old, (started, _) in list(_RATE_BUCKETS.items()):
                if now-started >= 60:
                    _RATE_BUCKETS.pop(old, None)
            if len(_RATE_BUCKETS) >= 1024:
                return False
        start, hits = _RATE_BUCKETS.get(key, (now, 0))
        if now-start >= 60:
            start, hits = now, 0
        hits += 1
        _RATE_BUCKETS[key] = (start, hits)
        return hits <= limit
