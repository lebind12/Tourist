import importlib.util
import unittest
from pathlib import Path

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
            demo.demo_catalog(catalog, "missing", 20_000, 30)

    def test_same_origin_routes_queue_and_traffic_to_their_services(self):
        self.assertEqual(demo.api_service("/admin/queue"), "queue")
        self.assertEqual(demo.api_service("/holiday/events/approval/queue-tickets/t/admission"), "queue")
        self.assertEqual(demo.api_service("/admin/traffic/runs/current"), "crowd")
        self.assertEqual(demo.api_service("/holiday/events/approval/trips/1/seats"), "booking")
        self.assertEqual(demo.api_service("/admin/auth/login"), "booking")
        self.assertIsNone(demo.api_service("/internal/holiday/queue-events"))


if __name__ == "__main__":
    unittest.main()
