"""Relay of the Sniper dashboard socket: 8788 /ws/sniper -> the local Node server.

Market data and paper-account status only. The caller has already checked Host and Origin. Nothing from this
socket reaches the trading command handlers, and the local API token is added here, never sent to the page.
"""
import ipaddress
import re
import socket
import threading
from urllib.parse import urlsplit

PATH = "/ws/sniper"
_KEY = re.compile(r"^[A-Za-z0-9+/]{22}==$")


def _loopback(host):
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host or "").is_loopback
    except ValueError:
        return False


def relay_sniper_socket(handler, upstream, token, *, connect=socket.create_connection):
    handler.close_connection = True
    parsed = urlsplit(upstream)
    key = str(handler.headers.get("Sec-WebSocket-Key") or "")
    if not token or parsed.scheme != "http" or not _loopback(parsed.hostname) or parsed.username or parsed.password \
            or not _loopback(handler.client_address[0]) or not _KEY.match(key):
        handler._send(403, "application/json", b'{"error":"sniper stream refused"}')
        return
    remote = None
    started = False
    try:
        remote = connect((parsed.hostname, parsed.port or 80), 5)
        remote.sendall(("GET %s HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                        "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: %s\r\nX-Aurum-Local-Api-Token: %s\r\n\r\n"
                        % (PATH, parsed.netloc, key, token)).encode("ascii"))
        head = b""
        while b"\r\n\r\n" not in head:
            chunk = remote.recv(4096)
            if not chunk or len(head) > 16384:
                raise ConnectionError("no answer")
            head += chunk
        if not head.startswith(b"HTTP/1.1 101"):
            raise ConnectionError("refused")
        remote.settimeout(90)  # the server pings every 30 s
        handler.connection.settimeout(90)
        handler.wfile.write(head)
        handler.wfile.flush()
        started = True

        def upward():
            try:
                while True:
                    data = handler.rfile.read1(4096)
                    if not data:
                        break
                    remote.sendall(data)
            except (OSError, ValueError):
                pass
            try:
                remote.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass

        threading.Thread(target=upward, daemon=True).start()
        while True:
            data = remote.recv(65536)
            if not data:
                break
            handler.wfile.write(data)
            handler.wfile.flush()
    except (OSError, ValueError):
        if not started:
            handler._send(503, "application/json", b'{"error":"sniper stream unavailable"}')
    finally:
        if remote is not None:
            remote.close()
