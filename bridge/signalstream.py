"""Bounded SSE relay for the authenticated threaded 8788 HTTP server only.
No credential URLs, redirects, environment proxies, arbitrary destinations or broker commands.
The caller must enforce the normal Host/Origin/rate/token checks before invoking this helper.
"""
import http.client
import ipaddress
import time
from urllib.parse import urlsplit


def relay_signal_events(handler, upstream, token, *, connection_factory=None, monotonic=time.monotonic):
    response = None
    connection = None
    headers_sent = False
    try:
        parsed = urlsplit(upstream)
        host = parsed.hostname or ""
        try:
            local = host == "localhost" or ipaddress.ip_address(host).is_loopback
        except ValueError:
            local = False
        if parsed.scheme != "http" or not local or parsed.username or parsed.password or parsed.path not in ("", "/") or parsed.query or parsed.fragment:
            raise ValueError("unsafe upstream")
        path = handler.path
        if path.split("?", 1)[0] != "/api/sniper/signals/events" or not token:
            raise ValueError("invalid relay")
        factory = connection_factory or http.client.HTTPConnection
        connection = factory(host, parsed.port or 80, timeout=10)
        headers = {"Accept": "text/event-stream", "X-Aurum-Local-Api-Token": token}
        last_id = handler.headers.get("Last-Event-ID")
        if last_id:
            if not str(last_id).isdigit() or len(str(last_id)) > 16:
                raise ValueError("invalid cursor")
            headers["Last-Event-ID"] = str(last_id)
        connection.request("GET", path, headers=headers)
        response = connection.getresponse()
        if response.status != 200 or "text/event-stream" not in response.getheader("Content-Type", ""):
            handler._send(503, "application/json", b'{"error":"signal stream unavailable"}')
            return
        handler.send_response(200)
        handler.send_header("Content-Type", "text/event-stream; charset=utf-8")
        handler.send_header("Cache-Control", "no-store, no-transform")
        handler.send_header("X-Accel-Buffering", "no")
        handler.send_header("X-Content-Type-Options", "nosniff")
        handler.send_header("Connection", "close")
        handler.end_headers()
        headers_sent = True
        handler.close_connection = True
        handler.connection.settimeout(15)
        started, size = monotonic(), 0
        # Reconnect uses the durable event cursor. Bound each relay's lifetime/bytes.
        while monotonic() - started < 55 and size < 2_000_000:
            chunk = response.read1(16384)
            if not chunk:
                break
            handler.wfile.write(chunk)
            handler.wfile.flush()
            size += len(chunk)
    except Exception:
        if not headers_sent:
            handler._send(502, "application/json", b'{"error":"signal stream unavailable"}')
    finally:
        if response is not None:
            response.close()
        if connection is not None:
            connection.close()
