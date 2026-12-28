"""The page the PC bridge serves is the page the website serves.

bridge/mt5_bridge.py answers http://127.0.0.1:8788/app with bridge/app.html
and a few static files from bridge/pwa/. `npm run build` copies the built page
(dist/) into those places (scripts/pc-page.mjs). These tests start the bridge's
own page server and ask it, the way a browser does, for the page and for every
file the page refers to.

The MetaTrader5 package exists for Windows only, so the bridge is loaded
against an empty stand-in. Nothing here contacts a terminal, a broker or the
network outside this machine.
"""
import http.client
import importlib.util
import logging
import os
import re
import sys
import tempfile
import types
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BRIDGE_DIR = ROOT / "bridge"
DIST = ROOT / "dist"

# What the browser asks the PC for, and the built file it must receive.
SERVED = {
    "/app": "index.html",
    "/manifest.webmanifest": "manifest.webmanifest",
    "/sw.js": "sw.js",
    "/icons/icon-192.png": "icons/icon-192.png",
    "/icons/icon-512.png": "icons/icon-512.png",
    "/icons/icon-maskable-512.png": "icons/icon-maskable-512.png",
    "/icons/apple-touch-icon.png": "icons/apple-touch-icon.png",
    "/icons/favicon-32.png": "icons/favicon-32.png",
}


class PcPageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.original_modules = {name: sys.modules.get(name) for name in ("MetaTrader5", "websockets")}
        sys.path.insert(0, str(BRIDGE_DIR))
        fake_websockets = types.ModuleType("websockets")
        fake_websockets.exceptions = types.SimpleNamespace(
            ConnectionClosed=type("ConnectionClosed", (Exception,), {})
        )
        sys.modules["MetaTrader5"] = types.ModuleType("MetaTrader5")
        sys.modules["websockets"] = fake_websockets
        spec = importlib.util.spec_from_file_location("mt5_bridge_page_under_test", BRIDGE_DIR / "mt5_bridge.py")
        cls.bridge = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.bridge)
        logging.disable(logging.CRITICAL)
        cls.bridge.HOST = "127.0.0.1"
        cls.server = cls.bridge._start_http_app(0)
        if cls.server is None:
            raise AssertionError("the bridge's page server did not start")
        cls.port = cls.server.server_address[1]

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        logging.disable(logging.NOTSET)
        sys.path.remove(str(BRIDGE_DIR))
        for name, old in cls.original_modules.items():
            if old is None:
                sys.modules.pop(name, None)
            else:
                sys.modules[name] = old
        sys.modules.pop("mt5_bridge_page_under_test", None)

    def get(self, path, extra_headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            connection.putrequest("GET", path, skip_host=True)
            connection.putheader("Host", "127.0.0.1:8788")
            for name, value in (extra_headers or {}).items():
                connection.putheader(name, value)
            connection.endheaders()
            response = connection.getresponse()
            return response.status, dict((k.lower(), v) for k, v in response.getheaders()), response.read()
        finally:
            connection.close()

    def test_the_pc_serves_the_built_page_and_its_files_byte_for_byte(self):
        for path, built in SERVED.items():
            with self.subTest(path=path):
                expected = (DIST / built).read_bytes()
                status, headers, body = self.get(path)
                self.assertEqual(status, 200)
                self.assertEqual(int(headers["content-length"]), len(expected))
                self.assertEqual(body, expected, f"{path} is not dist/{built}; run \"npm run build\"")

    def test_the_page_is_sent_as_html_and_under_its_other_two_addresses(self):
        page = (DIST / "index.html").read_bytes()
        for path in ("/app", "/app/", "/index.html"):
            with self.subTest(path=path):
                status, headers, body = self.get(path)
                self.assertEqual((status, headers["content-type"]), (200, "text/html; charset=utf-8"))
                self.assertEqual(body, page)

    def test_every_file_the_page_and_its_manifest_refer_to_is_served(self):
        page = (DIST / "index.html").read_text(encoding="utf-8")
        wanted = set(re.findall(r'(?:href|src)="\.?(/(?:icons/[A-Za-z0-9._-]+|manifest\.webmanifest|sw\.js))"', page))
        wanted.update(re.findall(r'"(/sw\.js)"', page))
        manifest = (DIST / "manifest.webmanifest").read_text(encoding="utf-8")
        wanted.update(re.findall(r'"src":\s*"(/icons/[A-Za-z0-9._-]+)"', manifest))
        self.assertIn("/sw.js", wanted)
        self.assertIn("/manifest.webmanifest", wanted)
        self.assertGreaterEqual(len([name for name in wanted if name.startswith("/icons/")]), 5)
        for path in sorted(wanted):
            with self.subTest(path=path):
                self.assertIn(path, self.bridge._PWA_FILES, f"the page asks for {path}, which the bridge does not serve")
                status, _headers, body = self.get(path)
                self.assertEqual(status, 200)
                self.assertGreater(len(body), 0)

    def test_the_bridge_serves_nothing_that_the_build_does_not_keep_equal(self):
        self.assertEqual(Path(self.bridge._APP_FILE), BRIDGE_DIR / "app.html")
        self.assertEqual(set(self.bridge._PWA_FILES), set(SERVED) - {"/app"})
        for path, (file_path, _content_type) in self.bridge._PWA_FILES.items():
            self.assertEqual(Path(file_path), BRIDGE_DIR / "pwa" / path.lstrip("/"))

    def test_a_replaced_page_file_is_served_at_the_next_request_without_a_restart(self):
        """What the PC needs after app.html has been replaced: a reload of the page, not a new bridge."""
        original = self.bridge._APP_FILE
        with tempfile.TemporaryDirectory() as folder:
            page = Path(folder) / "app.html"
            page.write_bytes(b"<!doctype html><title>first</title>")
            self.bridge._APP_FILE = str(page)
            try:
                self.assertEqual(self.get("/app")[2], b"<!doctype html><title>first</title>")
                page.write_bytes(b"<!doctype html><title>second</title>")
                self.assertEqual(self.get("/app")[2], b"<!doctype html><title>second</title>")
                os.remove(page)
                status, _headers, body = self.get("/app")
                self.assertEqual(status, 404)
                self.assertIn(b"app.html missing", body)
            finally:
                self.bridge._APP_FILE = original

    # ---- release delivery: caching, revalidation and build diagnostics ----

    def test_the_page_carries_no_stale_cache_and_revalidates_with_its_etag(self):
        """The root fix for 'the old layout keeps coming back': /app is never
        freshly-cacheable, and a reload revalidates a replaced page."""
        status, headers, body = self.get("/app")
        self.assertEqual(status, 200)
        self.assertIn("no-cache", headers["cache-control"])
        etag = headers.get("etag")
        self.assertTrue(etag and etag.startswith('"'), "the page must carry an ETag")
        self.assertEqual(body, (DIST / "index.html").read_bytes())

        # A reload with If-None-Match: unchanged page -> 304, no body.
        status, headers, _body = self.get("/app", {"If-None-Match": etag})
        self.assertEqual(status, 304)
        self.assertEqual(headers.get("etag"), etag)

        # Replaced page -> the ETag changes -> a full 200 with the new bytes.
        original = self.bridge._APP_FILE
        with tempfile.TemporaryDirectory() as folder:
            page = Path(folder) / "app.html"
            page.write_bytes(b"<!doctype html><title>new build</title>")
            self.bridge._APP_FILE = str(page)
            try:
                status, headers, body = self.get("/app")
                self.assertEqual(status, 200)
                self.assertNotEqual(headers.get("etag"), etag)
                self.assertEqual(body, b"<!doctype html><title>new build</title>")
            finally:
                self.bridge._APP_FILE = original

    def test_build_json_reports_the_release_this_bridge_serves(self):
        import json as _json
        status, headers, body = self.get("/build.json")
        self.assertEqual(status, 200)
        self.assertEqual(headers["content-type"], "application/json; charset=utf-8")
        self.assertIn("no-store", headers["cache-control"], "the version probe must never be cached")
        info = _json.loads(body)
        release = _json.loads((DIST / "build.json").read_text(encoding="utf-8"))
        self.assertEqual(info["id"], release["id"], "the bridge reports the release of the page it serves")
        self.assertEqual(info["version"], release["version"])
        self.assertEqual(info["service"], "mt5-bridge")
        self.assertIn(info["mode"], ("LOCAL", "LOCAL DEV (watch)"))
        self.assertTrue(info["builtAt"], "builtAt is the mtime of app.html (when this PC last got a UI)")
        # git is a short sha inside a checkout and None inside a ZIP package — never anything else.
        self.assertTrue(info["git"] is None or (isinstance(info["git"], str) and 4 <= len(info["git"]) <= 40))

    def test_build_json_tells_a_restarted_bridge_from_an_old_one_that_reads_new_files(self):
        import json as _json
        import os as _os
        _status, headers, body = self.get("/build.json")
        info = _json.loads(body)
        self.assertIn("no-cache", headers["cache-control"])
        self.assertEqual(headers["pragma"], "no-cache")
        self.assertEqual(info["pid"], _os.getpid())
        self.assertIn("restartNonce", info)
        started_from = self.bridge._RUNNING["runningId"]
        try:
            self.bridge._RUNNING["runningId"] = "b000000000000"  # as if this process had started from the previous release
            stale = _json.loads(self.get("/build.json")[2])
            self.assertEqual((stale["runningId"], stale["restartRequired"]), ("b000000000000", True))
            self.assertEqual(stale["id"], info["id"], "the page on disk is still reported as it is")
            self.bridge._RUNNING["runningId"] = info["id"]
            self.assertFalse(_json.loads(self.get("/build.json")[2])["restartRequired"])
        finally:
            self.bridge._RUNNING["runningId"] = started_from

    def test_the_page_stamps_exactly_the_release_build_json_reports(self):
        import json as _json
        page = (DIST / "index.html").read_text(encoding="utf-8")
        meta = re.search(r'<meta name="aurum-build" content="([^"]+)">', page)
        self.assertTrue(meta, "the built page carries no release stamp")
        info = _json.loads(self.get("/build.json")[2])
        self.assertEqual(meta.group(1), info["id"])

    def test_mismatched_app_html_and_build_json_returns_503(self):
        import json as _json
        orig_app = self.bridge._APP_FILE
        with tempfile.TemporaryDirectory() as folder:
            bad_page = Path(folder) / "app.html"
            bad_page.write_text(
                '<!doctype html><head><meta name="aurum-build" content="0000000000000"></head><body>mismatch</body>',
                encoding="utf-8",
            )
            self.bridge._APP_FILE = str(bad_page)
            try:
                status_bj, _hdr, body_bj = self.get("/build.json")
                self.assertEqual(status_bj, 503)
                parsed = _json.loads(body_bj)
                self.assertEqual(parsed["error"], "mismatched_local_build")
                self.assertEqual(parsed["consistent"], False)

                status_app, _hdr2, body_app = self.get("/app")
                self.assertEqual(status_app, 503)
                self.assertIn(b"Local dashboard files are out of sync", body_app)
            finally:
                self.bridge._APP_FILE = orig_app

    def test_update_check_reports_upstream_release_and_offline_fallback(self):
        import json as _json
        orig_fetcher = self.bridge._UPSTREAM_MANIFEST_FETCHER
        try:
            current_id = _json.loads(self.get("/build.json")[2])["id"]

            self.bridge._UPSTREAM_MANIFEST_FETCHER = lambda _url, _t: {
                "id": "fffffffffffff",
                "version": "1.0.0",
                "git": "999999999999",
                "builtAt": "2026-11-23T12:00:00Z",
            }
            st1, hdr1, b1 = self.get("/update-check?force=1")
            self.assertEqual(st1, 200)
            self.assertIn("no-store", hdr1["cache-control"])
            j1 = _json.loads(b1)
            self.assertEqual(j1["ok"], True)
            self.assertEqual(j1["installedId"], current_id)
            self.assertEqual(j1["upstreamId"], "fffffffffffff")
            self.assertEqual(j1["updateAvailable"], True)

            self.bridge._UPSTREAM_MANIFEST_FETCHER = lambda _url, _t: {"id": current_id, "version": "1.0.0"}
            j2 = _json.loads(self.get("/update-check?force=1")[2])
            self.assertEqual(j2["ok"], True)
            self.assertEqual(j2["updateAvailable"], False)

            def _offline(_url, _t):
                raise OSError("network unreachable")

            self.bridge._UPSTREAM_MANIFEST_FETCHER = _offline
            j3 = _json.loads(self.get("/update-check?force=1")[2])
            self.assertEqual(j3["ok"], False)
            self.assertEqual(j3["offline"], True)
            self.assertEqual(j3["updateAvailable"], False)
        finally:
            self.bridge._UPSTREAM_MANIFEST_FETCHER = orig_fetcher

    def test_update_check_reports_build_time_recency_only_when_both_times_are_known(self):
        import json as _json
        newer = self.bridge._built_at_newer
        self.assertIs(newer("2026-12-15T14:11:00Z", "2026-11-01T08:00:00Z"), True)
        self.assertIs(newer("2026-11-01T08:00:00Z", "2026-12-15T14:11:00Z"), False)
        self.assertIsNone(newer("2026-12-15T14:11:00Z", None))
        self.assertIsNone(newer("garbage", "2026-11-01T08:00:00Z"))
        self.assertIsNone(newer("2026-12-15T14:11:00", "2026-11-01T08:00:00Z"))
        orig_fetcher = self.bridge._UPSTREAM_MANIFEST_FETCHER
        try:
            self.bridge._UPSTREAM_MANIFEST_FETCHER = lambda _url, _t: {"id": "fffffffffffff", "builtAt": "not-a-time"}
            j = _json.loads(self.get("/update-check?force=1")[2])
            self.assertEqual(j["updateAvailable"], True)
            self.assertIsNone(j["remoteNewer"])
            self.assertIn("localBuiltAt", j)
            self.assertEqual(j["localBuiltAt"], j["installedBuiltAt"])
        finally:
            self.bridge._UPSTREAM_MANIFEST_FETCHER = orig_fetcher

    def test_api_proxy_preserves_query_strings_deriv_headers_and_delete_method(self):
        import json as _json
        from http.server import BaseHTTPRequestHandler, HTTPServer
        import threading

        seen = []

        class UpstreamStub(BaseHTTPRequestHandler):
            def _capture(self):
                n = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(n).decode("utf-8") if n else ""
                seen.append({
                    "method": self.command,
                    "path": self.path,
                    "x_deriv_pat": self.headers.get("X-Deriv-Pat"),
                    "x_aurum_user": self.headers.get("X-Aurum-User"),
                    "body": body,
                })
                out = _json.dumps({"ok": True, "method": self.command, "path": self.path}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(out)))
                self.end_headers()
                self.wfile.write(out)
            do_GET = _capture
            do_POST = _capture
            do_DELETE = _capture
            def log_message(self, *args):
                pass

        upstream = HTTPServer(("127.0.0.1", 0), UpstreamStub)
        threading.Thread(target=upstream.serve_forever, daemon=True).start()
        orig_upstream = self.bridge.UPSTREAM
        old_token = self.bridge._LOCAL_API_TOKEN
        self.bridge._LOCAL_API_TOKEN = "mock-local-api-token"
        try:
            self.bridge.UPSTREAM = f"http://127.0.0.1:{upstream.server_address[1]}"
            conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
            conn.request(
                "POST",
                "/api/deriv/order?mode=1click",
                body=b'{"symbol":"EUR/USD","amount":5}',
                headers={
                    "Host": "127.0.0.1:8788",
                    "Content-Type": "application/json",
                    "X-Deriv-Pat": "pat_secret_xyz",
                    "X-Aurum-User": "fred@local",
                    "X-Aurum-Local-Api-Token": "mock-local-api-token",
                },
            )
            r1 = conn.getresponse()
            r1.read()
            self.assertEqual(r1.status, 200)

            conn.request(
                "DELETE",
                "/api/deriv/pat/acct_1?confirm=1",
                headers={"Host": "127.0.0.1:8788", "X-Aurum-User": "fred@local", "X-Aurum-Local-Api-Token": "mock-local-api-token"},
            )
            r2 = conn.getresponse()
            r2.read()
            self.assertEqual(r2.status, 200)
            conn.close()

            self.assertEqual(len(seen), 2)
            self.assertEqual(seen[0]["method"], "POST")
            self.assertEqual(seen[0]["path"], "/api/deriv/order?mode=1click")
            self.assertEqual(seen[0]["x_deriv_pat"], "pat_secret_xyz")
            self.assertIsNone(seen[0]["x_aurum_user"])
            self.assertEqual(seen[1]["method"], "DELETE")
            self.assertEqual(seen[1]["path"], "/api/deriv/pat/acct_1?confirm=1")
            self.assertIsNone(seen[1]["x_aurum_user"])
        finally:
            self.bridge.UPSTREAM = orig_upstream
            self.bridge._LOCAL_API_TOKEN = old_token
            upstream.shutdown()
            upstream.server_close()

    def test_chartgpt_proxy_forwards_only_valid_retry_after_and_keeps_head_and_body_limits(self):
        from http.server import BaseHTTPRequestHandler, HTTPServer
        import threading

        seen = []
        class UpstreamStub(BaseHTTPRequestHandler):
            def _reply(self):
                seen.append((self.command, self.path))
                if self.path.startswith('/api/chartgpt/chat'):
                    status, retry = 429, '12'
                elif self.path.startswith('/api/chartgpt/diagnostics'):
                    status, retry = 503, 'unsafe\r\nX-Injected: yes'
                elif self.path.startswith('/api/deriv/'):
                    status, retry = 429, '8'
                else:
                    status, retry = 200, None
                try:
                    self.send_response(status)
                    self.send_header('Content-Type', 'application/json')
                    if retry is not None:
                        self.send_header('Retry-After', retry)
                    self.send_header('Content-Length', '2')
                    self.end_headers()
                    if self.command != 'HEAD':
                        self.wfile.write(b'{}')
                except (ValueError, OSError):
                    pass
            do_GET = _reply
            do_HEAD = _reply
            do_POST = _reply
            def log_message(self, *args):
                pass

        upstream = HTTPServer(('127.0.0.1', 0), UpstreamStub)
        threading.Thread(target=upstream.serve_forever, daemon=True).start()
        old_upstream, old_token = self.bridge.UPSTREAM, self.bridge._LOCAL_API_TOKEN
        self.bridge.UPSTREAM = f'http://127.0.0.1:{upstream.server_address[1]}'
        self.bridge._LOCAL_API_TOKEN = 'mock-chartgpt-token'
        try:
            def request(method, path, body=None):
                conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
                try:
                    conn.request(method, path, body=body, headers={'Host':'127.0.0.1:8788','X-Aurum-Local-Api-Token':'mock-chartgpt-token','Content-Type':'application/json'})
                    r = conn.getresponse()
                    return r.status, dict((k.lower(), v) for k, v in r.getheaders()), r.read()
                finally:
                    conn.close()
            status, headers, _ = request('POST', '/api/chartgpt/chat', b'{}')
            self.assertEqual((status, headers.get('retry-after')), (429, '12'))
            status, headers, _ = request('GET', '/api/chartgpt/diagnostics')
            self.assertEqual(status, 503)
            self.assertNotIn('retry-after', headers)
            self.assertNotIn('x-injected', headers)
            status, headers, _ = request('GET', '/api/deriv/health')
            self.assertEqual(status, 429)
            self.assertNotIn('retry-after', headers)
            status, _, body = request('HEAD', '/api/chartgpt/health')
            self.assertEqual((status, body), (200, b''))
            before = len(seen)
            status, _, body = request('POST', '/api/chartgpt/chat', b'a' * 65537)
            self.assertEqual(status, 413)
            self.assertIn(b'request_too_large', body)
            self.assertEqual(len(seen), before)
        finally:
            self.bridge.UPSTREAM, self.bridge._LOCAL_API_TOKEN = old_upstream, old_token
            upstream.shutdown()
            upstream.server_close()

    def test_chartgpt_proxy_timeouts_leave_headroom_for_paid_calls(self):
        from unittest.mock import patch
        class Response:
            status = 200
            headers = {'Content-Type': 'application/json'}
            def __enter__(self): return self
            def __exit__(self, *args): return False
            def read(self): return b'{}'
        with patch('urllib.request.build_opener') as build:
            build.return_value.open.return_value = Response()
            for path, expected in [('/api/chartgpt/chat?x=1', 35), ('/api/chartgpt/health', 35), ('/api/chartgpt/diagnostics', 15), ('/api/health', 15)]:
                self.bridge._proxy_api('GET', path, None, None)
                self.assertEqual(build.return_value.open.call_args.kwargs['timeout'], expected)

    def test_cross_origin_opaque_and_rebinding_requests_have_no_cors_grant(self):
        for origin in ('https://evil.example', 'null', 'http://127.0.0.1:9999'):
            status, headers, _ = self.get('/local-config', {'Origin':origin})
            self.assertEqual(status,403)
            self.assertNotIn('access-control-allow-origin',headers)
        for path in ('/api/signals/usage','/api/deriv/health'):
            status,_,_=self.get(path)
            self.assertEqual(status,403)

    def test_exact_origin_allowlist_rejects_scheme_port_path_and_private_network_shortcuts(self):
        self.assertTrue(self.bridge._origin_allowed('http://127.0.0.1:8788'))
        for origin in ('null','file://','http://192.168.1.5:8788','https://127.0.0.1:8788','http://127.0.0.1:8788/evil','http://127.0.0.1:9999'):
            self.assertFalse(self.bridge._origin_allowed(origin),origin)

    def test_cross_site_top_level_loopback_links_open_only_public_documents(self):
        headers = {"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate",
                   "Sec-Fetch-Dest": "document"}
        for path in ("/app", "/app/", "/index.html", "/build.json"):
            with self.subTest(path=path):
                status, response_headers, _ = self.get(path, headers)
                self.assertEqual(status, 200)
                self.assertNotIn("access-control-allow-origin", response_headers)
        for path in ("/local-config", "/bridge", "/api/health", "/fresh", "/sw.js"):
            with self.subTest(path=path):
                status, _, _ = self.get(path, headers)
                self.assertEqual(status, 403)

    def test_navigation_exception_never_grants_origin_frame_fetch_or_rebinding_access(self):
        base = {"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate",
                "Sec-Fetch-Dest": "document"}
        for update in ({"Origin": "https://evil.example"}, {"Origin": "null"},
                       {"Host": "evil.example:8788"}, {"Sec-Fetch-Dest": "iframe"},
                       {"Sec-Fetch-Dest": "empty", "Sec-Fetch-Mode": "cors"},
                       {"Upgrade": "websocket"}, {"Sec-Fetch-Mode": "no-cors"}):
            with self.subTest(update=update):
                status, response_headers, _ = self.get("/build.json", {**base, **update})
                self.assertEqual(status, 403)
                self.assertNotIn("access-control-allow-origin", response_headers)
        import http.client
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.request("POST", "/app", body=b"{}", headers={**base, "Content-Type": "application/json"})
            response = conn.getresponse()
            self.assertEqual(response.status, 403)
            response.read()
        finally:
            conn.close()

    def test_sw_is_no_store_and_fresh_endpoint_clears_stale_service_worker_cache(self):
        status_sw, headers_sw, _ = self.get("/sw.js")
        self.assertEqual(status_sw, 200)
        self.assertIn("no-store", headers_sw.get("cache-control", ""))

        status, headers, body = self.get("/fresh")
        self.assertEqual(status, 200)
        self.assertIn("no-store", headers.get("cache-control", ""))
        self.assertEqual(headers.get("clear-site-data"), '"cache"')
        html = body.decode("utf-8")
        self.assertIn("serviceWorker.getRegistrations", html)
        self.assertIn("caches.keys", html)
        self.assertIn("location.replace('/app')", html)
        self.assertNotIn("localStorage.clear", html)
        self.assertNotIn("sessionStorage.clear", html)


if __name__ == "__main__":
    unittest.main()
