"""The bridge relays /ws/sniper to the local Node server and serves /watch.html.

A small local socket server stands in for Node. No terminal, broker or outside network is contacted.
"""
import http.client
import socket
import threading
import unittest

from test_mt5_bridge_page import PcPageTests as _Page

_SETUP, _TEARDOWN = _Page.setUpClass.__func__, _Page.tearDownClass.__func__
KEY = "dGhlIHNhbXBsZSBub25jZQ=="


class SniperRelayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        _SETUP(cls)
        cls.upstream = socket.create_server(("127.0.0.1", 0))
        cls.seen = []
        cls.old = (cls.bridge.UPSTREAM, cls.bridge._LOCAL_API_TOKEN)
        cls.bridge.UPSTREAM = "http://127.0.0.1:%d" % cls.upstream.getsockname()[1]
        cls.bridge._LOCAL_API_TOKEN = "synthetic-token-0123456789"
        threading.Thread(target=cls._serve, daemon=True).start()

    @classmethod
    def _serve(cls):
        while True:
            try:
                conn, _ = cls.upstream.accept()
            except OSError:
                return
            head = b""
            while b"\r\n\r\n" not in head:
                head += conn.recv(4096)
            cls.seen.append(head.decode())
            conn.sendall(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n\x81\x05hello")
            data = conn.recv(100)
            conn.sendall(b"\x81" + bytes([len(data)]) + data)
            conn.close()

    @classmethod
    def tearDownClass(cls):
        cls.bridge.UPSTREAM, cls.bridge._LOCAL_API_TOKEN = cls.old
        cls.upstream.close()
        _TEARDOWN(cls)

    def upgrade(self, origin=None, path="/ws/sniper", key=KEY):
        s = socket.create_connection(("127.0.0.1", self.port), 5)
        s.settimeout(5)
        s.sendall(("GET %s HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: %s\r\n%s\r\n"
                   % (path, self.port, key, "Origin: %s\r\n" % origin if origin else "")).encode())
        return s

    def read(self, s, until):
        data = b""
        while until not in data:
            chunk = s.recv(4096)
            if not chunk:
                break
            data += chunk
        return data

    def test_relays_both_ways_and_adds_the_token_itself(self):
        s = self.upgrade("http://127.0.0.1:8788")
        first = self.read(s, b"hello")
        self.assertTrue(first.startswith(b"HTTP/1.1 101"))
        self.assertNotIn(b"synthetic-token", first)
        s.sendall(b"ping!")
        self.assertIn(b"ping!", self.read(s, b"ping!"))
        s.close()
        self.assertIn("X-Aurum-Local-Api-Token: synthetic-token-0123456789", self.seen[-1])
        self.assertTrue(self.seen[-1].startswith("GET /ws/sniper HTTP/1.1"))

    def test_foreign_origin_and_bad_key_never_reach_node(self):
        before = len(self.seen)
        for args in ({"origin": "http://evil.invalid"}, {"key": "x"}):
            s = self.upgrade(**args)
            self.assertIn(b"403", self.read(s, b"\r\n"))
            s.close()
        self.assertEqual(len(self.seen), before)

    def test_server_not_running_is_a_plain_503(self):
        old = self.bridge.UPSTREAM
        with socket.create_server(("127.0.0.1", 0)) as free:
            port = free.getsockname()[1]
        self.bridge.UPSTREAM = "http://127.0.0.1:%d" % port
        try:
            s = self.upgrade()
            self.assertIn(b"503", self.read(s, b"\r\n"))
            s.close()
        finally:
            self.bridge.UPSTREAM = old

    def test_the_dashboard_page_is_served_and_can_only_be_framed_by_the_app(self):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request("GET", "/watch.html")
        r = c.getresponse()
        body = r.read()
        c.close()
        self.assertEqual(r.status, 200)
        self.assertEqual(r.getheader("X-Frame-Options"), "SAMEORIGIN")
        self.assertIn(b"Sniper target", body)


del _Page  # its own tests run in its own file

if __name__ == "__main__":
    unittest.main()
