import contextlib
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("demo", Path(__file__).with_name("holiday-traffic-demo.py"))
demo = importlib.util.module_from_spec(spec)
spec.loader.exec_module(demo)


class DemoTest(unittest.TestCase):
    def test_only_the_selected_event_gets_demo_capacity(self):
        catalog = {
            "sampledAt": "2030-01-01T00:00:00Z",
            "items": [{"id": "approval", "status": "OPEN", "capacity": 2, "maxPerSecond": 2},
                      {"id": "other", "status": "OPEN", "capacity": 3, "maxPerSecond": 1}],
            "bookingStages": {"approval": {"hold": 1}},
        }
        amended = demo.demo_catalog(catalog, "approval", 20_000, 30)
        self.assertEqual(amended["items"][0]["capacity"], 20_000)
        self.assertEqual(amended["items"][0]["maxPerSecond"], 30)
        self.assertEqual(amended["items"][1], catalog["items"][1])
        self.assertEqual(amended["bookingStages"], catalog["bookingStages"])
        self.assertEqual(catalog["items"][0]["capacity"], 2)
        with self.assertRaises(ValueError):
            demo.demo_catalog(catalog, "missing", 20_000, 30, require_open=True)

    def test_runtime_catalog_passes_a_closed_or_missing_demo_event_to_queue(self):
        args = SimpleNamespace(booking_port=1, event="approval", capacity=20_000, rate=30)
        other = {"id": "other", "status": "OPEN", "capacity": 3, "maxPerSecond": 7}
        for selected in ([{"id": "approval", "status": "CLOSED", "capacity": 2}], []):
            with self.subTest(selected=selected), contextlib.ExitStack() as stack:
                snapshot = {"items": [*selected, other], "bookingStages": {}, "sampledAt": "2030-01-01T00:00:00Z"}
                request = demo.request
                stack.enter_context(patch.object(demo, "request", return_value=(200, [], json.dumps(snapshot).encode())))
                server = stack.enter_context(demo.LoopbackServer(("127.0.0.1", 0), demo.catalog_handler(args)))
                demo.start_thread(stack, server)
                status, _, body = request(server.server_port, demo.CATALOG)
                self.assertEqual(status, 200)
                self.assertEqual(json.loads(body), snapshot)
                with self.assertRaises(ValueError):
                    demo.demo_catalog(snapshot, "approval", 20_000, 30, require_open=True)

    def test_direct_document_navigation_and_missing_static_files(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.ExitStack() as stack:
            args = SimpleNamespace(dist=directory, booking_port=1, queue_port=2, crowd_port=3)
            for entry in ("index.html", "admin.html", "holiday.html"):
                (Path(directory) / entry).write_text(entry)
            server = stack.enter_context(demo.LoopbackServer(("127.0.0.1", 0), demo.browser_handler(args)))
            demo.start_thread(stack, server)
            headers = {"Accept": "text/html"}
            for path, entry in {
                "/reservations": b"index.html",
                "/reservations/demo-order?source=holiday": b"index.html",
                "/holiday/demo/payment-return": b"holiday.html",
                "/admin/traffic": b"admin.html",
            }.items():
                for method in ("GET", "HEAD"):
                    with self.subTest(path=path, method=method):
                        status, _, body = demo.request(server.server_port, path, method, headers)
                        self.assertEqual(status, 200)
                        self.assertEqual(body, entry if method == "GET" else b"")
            for path in ("/assets/missing.js", "/assets/missing", "/holiday/missing.js", "/admin/missing.css"):
                self.assertEqual(demo.request(server.server_port, path, headers=headers)[0], 404)
            self.assertEqual(demo.request(server.server_port, "/reservations", headers={"Accept": "application/json"})[0], 404)

    def test_holiday_root_uses_the_configured_demo_event(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.ExitStack() as stack:
            args = SimpleNamespace(dist=directory, booking_port=1, queue_port=2, crowd_port=3,
                                   event="alternate-approval")
            (Path(directory) / "holiday.html").write_text("holiday.html")
            server = stack.enter_context(demo.LoopbackServer(("127.0.0.1", 0), demo.browser_handler(args)))
            demo.start_thread(stack, server)
            for method, path, expected in (
                ("GET", "/holiday", "/holiday/alternate-approval"),
                ("HEAD", "/holiday/?source=admin", "/holiday/alternate-approval?source=admin"),
            ):
                with self.subTest(method=method, path=path):
                    status, headers, body = demo.request(server.server_port, path, method)
                    self.assertEqual(status, 302)
                    self.assertEqual(dict(headers)["Location"], expected)
                    self.assertEqual(dict(headers)["Cache-Control"], "no-store")
                    self.assertEqual(body, b"")
            for path in ("/holiday/alternate-approval", "/holiday/other-event"):
                status, _, body = demo.request(server.server_port, path)
                self.assertEqual((status, body), (200, b"holiday.html"))

    def test_same_origin_routes_queue_and_traffic_to_their_services(self):
        self.assertEqual(demo.api_service("/admin/queue"), "queue")
        self.assertEqual(demo.api_service("/holiday/events/approval/queue-tickets/t/admission"), "queue")
        self.assertEqual(demo.api_service("/admin/traffic/runs/current"), "crowd")
        self.assertEqual(demo.api_service("/holiday/events/approval/trips/1/seats"), "booking")
        self.assertEqual(demo.api_service("/admin/auth/login"), "booking")
        self.assertIsNone(demo.api_service("/internal/holiday/queue-events"))


if __name__ == "__main__":
    unittest.main()
