"""Synthetic unit tests only: no terminal, broker, credentials or external network."""
import importlib.util
import io
import types
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("signalstream_under_test", Path(__file__).resolve().parents[1] / "bridge" / "signalstream.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class SignalStreamTests(unittest.TestCase):
    def fixture(self):
        events, chunks = [], [b": heartbeat\n\n", b"id: 1\nevent: signal.created\ndata: {}\n\n", b""]
        response = types.SimpleNamespace(status=200, getheader=lambda *args: "text/event-stream", close=lambda: events.append("response closed"))
        def read1(size):
            if len(chunks) == 2:
                self.assertIn("flushed", events, "First heartbeat must flush before waiting for another event")
            return chunks.pop(0)
        response.read1 = read1
        class Writer(io.BytesIO):
            def flush(self):
                events.append("flushed")
        handler = types.SimpleNamespace(path="/api/sniper/signals/events?after=0", headers={"Last-Event-ID": "0"}, wfile=Writer(), connection=types.SimpleNamespace(settimeout=lambda n: None),
                                        send_response=lambda n: events.append(n), send_header=lambda k, v: events.append((k, v)), end_headers=lambda: None,
                                        _send=lambda *args: events.append(args))
        connection = types.SimpleNamespace(request=lambda *args, **kwargs: events.append((args, kwargs)), getresponse=lambda: response, close=lambda: events.append("connection closed"))
        return handler, response, events, lambda *args, **kwargs: connection

    def test_heartbeat_and_events_flush_incrementally_and_credentials_stay_in_header(self):
        handler, _, events, factory = self.fixture()
        module.relay_signal_events(handler, "http://127.0.0.1:4100", "SYNTHETIC-TEST-TOKEN", connection_factory=factory)
        self.assertIn(b"event: signal.created", handler.wfile.getvalue())
        self.assertNotIn(b"SYNTHETIC-TEST-TOKEN", handler.wfile.getvalue())
        request = events[0]
        self.assertNotIn("SYNTHETIC-TEST-TOKEN", request[0][1])
        self.assertEqual(request[1]["headers"]["Last-Event-ID"], "0")
        self.assertIn("connection closed", events)

    def test_nonloopback_userinfo_and_redirect_destinations_are_rejected(self):
        for upstream in ("http://evil.example:4100", "https://127.0.0.1", "http://user:pass@127.0.0.1", "http://127.0.0.1/api", "http://127.0.0.1?url=evil"):
            with self.subTest(upstream=upstream):
                handler, _, events, factory = self.fixture()
                module.relay_signal_events(handler, upstream, "SYNTHETIC", connection_factory=factory)
                self.assertEqual(events[0][0], 502)
                self.assertEqual(handler.wfile.getvalue(), b"")

    def test_empty_token_wrong_path_and_malformed_cursor_are_rejected(self):
        for path, token, cursor in (("/api/sniper/signals/events", "", "0"), ("/api/orders", "SYNTHETIC", "0"), ("/api/sniper/signals/events", "SYNTHETIC", "not-a-cursor")):
            handler, _, events, factory = self.fixture()
            handler.path, handler.headers["Last-Event-ID"] = path, cursor
            module.relay_signal_events(handler, "http://127.0.0.1:4100", token, connection_factory=factory)
            self.assertEqual(events[0][0], 502)

    def test_upstream_non_stream_error_does_not_forward_sensitive_provider_body(self):
        handler, response, events, factory = self.fixture()
        response.status = 401
        module.relay_signal_events(handler, "http://127.0.0.1:4100", "SYNTHETIC", connection_factory=factory)
        self.assertTrue(any(isinstance(e, tuple) and e[0] == 503 for e in events))
        self.assertEqual(handler.wfile.getvalue(), b"")


if __name__ == "__main__":
    unittest.main()
