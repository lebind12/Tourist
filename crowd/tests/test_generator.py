import asyncio
import json
import unittest

import httpx

from tourist_crowd.generator import Crowd, Limits, QueueClient, queue_origin, queue_port


class QueueDouble:
    def __init__(self, waiting=0, accepted=(), retry_once=(), actual_waiting=0):
        self.waiting = waiting
        self.actual_waiting = actual_waiting
        self.pointer = 100
        self.tail = 100
        self.requests = []
        self.accepted = iter(accepted)
        self.retry_once = set(retry_once)

    def handle(self, request):
        body = json.loads(request.content) if request.content else None
        self.requests.append((request.method, request.url.path, body))
        assert request.headers["X-Tourist-Actor"] == "bot"
        assert request.headers["Authorization"] == "Bearer queue-secret"
        path = request.url.path
        if path.endswith("/state"):
            return httpx.Response(200, json={"waitingActual": self.actual_waiting, "waitingSimulated": self.waiting, "pointer": self.pointer})
        if path.endswith("/arrivals"):
            accepted = next(self.accepted, body["count"])
            first = self.tail + 1
            self.tail += accepted
            self.waiting += accepted
            return httpx.Response(200, json={"tickets": [self.ticket(sequence) for sequence in range(first, first + accepted)]})
        if path.endswith("/admissions"):
            issued = []
            retryable = []
            for ticket in body["tickets"]:
                sequence = ticket["sequence"]
                if sequence in self.retry_once:
                    self.retry_once.remove(sequence)
                    retryable.append(ticket)
                else:
                    issued.append({"sequence": sequence, "token": "pass"})
            return httpx.Response(200, json={"issued": issued, "retryable": retryable})
        raise AssertionError(request.url)

    @staticmethod
    def ticket(sequence):
        return {"sequence": sequence, "identity": f"opaque-{sequence}-identity"}


class CrowdTest(unittest.IsolatedAsyncioTestCase):
    async def test_fills_only_the_deficit_and_caps_each_tick(self):
        queue = QueueDouble(waiting=5)
        async with self.client(queue) as client:
            crowd = Crowd(QueueClient(client), Limits(12, 4))
            for _ in range(3):
                await crowd.tick()
        bodies = [body for _, path, body in queue.requests if path.endswith("/arrivals")]
        self.assertEqual([4, 3], [body["count"] for body in bodies])
        self.assertEqual((7, 12, 0, 0), (
            crowd.metrics.introduced, crowd.metrics.waiting, crowd.metrics.admitted, crowd.metrics.abandoned,
        ))

    async def test_counts_actual_and_simulated_waiting_toward_the_goal(self):
        for actual, simulated, expected in ((300, 0, []), (190, 105, [5])):
            with self.subTest(actual=actual, simulated=simulated):
                queue = QueueDouble(waiting=simulated, actual_waiting=actual)
                async with self.client(queue) as client:
                    crowd = Crowd(QueueClient(client), Limits(300, 15))
                    await crowd.tick()
                arrivals = [body["count"] for _, path, body in queue.requests if path.endswith("/arrivals")]
                self.assertEqual(expected, arrivals)

    async def test_one_opening_batch_then_no_refill(self):
        queue = QueueDouble()
        async with self.client(queue) as client:
            crowd = Crowd(QueueClient(client), Limits(1500, 1500, opening=True))
            await crowd.tick()
            queue.waiting = 1490
            queue.pointer += 10
            await crowd.tick()
        batches = [body for _, path, body in queue.requests if path.endswith("/arrivals")]
        self.assertEqual([{"count": 1500, "targetWaiting": 1500, "opening": True}], batches)
        self.assertEqual(10, crowd.metrics.admitted)

    async def test_opening_retries_zero_acceptance_then_stops_after_one_accepted_batch(self):
        for accepted in (1500, 800):
            with self.subTest(accepted=accepted):
                queue = QueueDouble(accepted=(0, accepted))
                async with self.client(queue) as client:
                    crowd = Crowd(QueueClient(client), Limits(1500, 1500, opening=True))
                    await crowd.tick()
                    self.assertEqual(0, crowd.metrics.introduced)
                    await crowd.tick()
                    await crowd.tick()
                arrivals = [body for _, path, body in queue.requests if path.endswith("/arrivals")]
                self.assertEqual([{"count": 1500, "targetWaiting": 1500, "opening": True}] * 2, arrivals)
                self.assertEqual(accepted, crowd.metrics.introduced)

    async def test_stopping_a_rate_limited_opening_cancels_the_retry(self):
        queue = QueueDouble(accepted=(0,))
        first_tick = asyncio.Event()

        async def hold_before_retry(seconds):
            self.assertEqual(1, seconds)
            first_tick.set()
            await asyncio.Future()

        async with self.client(queue) as client:
            crowd = Crowd(QueueClient(client), Limits(1500, 1500, opening=True), sleep=hold_before_retry)
            task = asyncio.create_task(crowd.run())
            await asyncio.wait_for(first_tick.wait(), timeout=1)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
        self.assertEqual(["GET", "POST"], [method for method, _, _ in queue.requests])
        self.assertEqual(0, crowd.metrics.introduced)

    async def test_redeems_only_ready_bots_together_and_abandons_selected_bots(self):
        queue = QueueDouble()
        draws = iter([0.1, 0.9, 0.8])
        async with self.client(queue) as client:
            crowd = Crowd(QueueClient(client), Limits(5, 5, .25), random=lambda: next(draws))
            await crowd.tick()
            queue.pointer = 103
            queue.waiting = 2
            await crowd.tick()
        batches = [body for _, path, body in queue.requests if path.endswith("/admissions")]
        self.assertEqual([{"tickets": [queue.ticket(102), queue.ticket(103)]}], batches)
        self.assertEqual(2, crowd.metrics.admitted)
        self.assertEqual(1, crowd.metrics.abandoned)

    async def test_partial_signing_failure_retries_the_original_ticket_without_another_draw(self):
        queue = QueueDouble(accepted=(2, 0, 0), retry_once=(102,))
        draws = iter([.9, .9])
        async with self.client(queue) as client:
            crowd = Crowd(QueueClient(client), Limits(2, 2, .1), random=lambda: next(draws))
            await crowd.tick()
            queue.pointer = 102
            queue.waiting = 0
            await crowd.tick()
            self.assertEqual((1, 0), (crowd.metrics.admitted, crowd.metrics.expired))
            await crowd.tick()
            await crowd.tick()
        batches = [body for _, path, body in queue.requests if path.endswith("/admissions")]
        self.assertEqual([
            {"tickets": [queue.ticket(101), queue.ticket(102)]}, {"tickets": [queue.ticket(102)]},
        ], batches)
        self.assertEqual((2, 0, 0), (crowd.metrics.admitted, crowd.metrics.expired, crowd.metrics.abandoned))

    async def test_lost_admission_response_retries_the_same_ticket(self):
        queue = QueueDouble(accepted=(1, 0, 0))
        lost = False

        def lose_first_admission_response(request):
            nonlocal lost
            response = queue.handle(request)
            if not lost and request.url.path.endswith("/admissions"):
                lost = True
                raise httpx.ReadError("response lost", request=request)
            return response

        async with QueueClient.open(
            "8081", "queue-secret", transport=httpx.MockTransport(lose_first_admission_response),
        ) as client:
            crowd = Crowd(QueueClient(client), Limits(1, 1))
            await crowd.tick()
            queue.pointer = 101
            queue.waiting = 0
            await crowd.tick()
            self.assertEqual((0, 0), (crowd.metrics.admitted, crowd.metrics.expired))
            await crowd.tick()
        batches = [body for _, path, body in queue.requests if path.endswith("/admissions")]
        self.assertEqual([{"tickets": [queue.ticket(101)]}] * 2, batches)
        self.assertEqual((1, 0), (crowd.metrics.admitted, crowd.metrics.expired))

    async def test_cancellation_stops_further_requests(self):
        queue = QueueDouble()
        first_tick = asyncio.Event()

        async def hold_after_tick(_):
            first_tick.set()
            await asyncio.Future()

        async with self.client(queue) as client:
            crowd = Crowd(QueueClient(client), Limits(45, 45), sleep=hold_after_tick)
            task = asyncio.create_task(crowd.run())
            await asyncio.wait_for(first_tick.wait(), timeout=1)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
        self.assertEqual(["GET", "POST"], [method for method, _, _ in queue.requests])

    async def test_rejects_external_targets_and_invalid_limits(self):
        self.assertEqual("http://127.0.0.1:18081", queue_origin("18081"))
        self.assertEqual("18081", queue_port("http://localhost:18081/internal/queue"))
        self.assertEqual("18081", queue_port("http://127.0.0.1:18081/internal/queue"))
        for url in (
            "https://example.com/internal/queue", "http://localhost:18081@other/internal/queue",
            "http://localhost:18081/other", "http://localhost:18081/internal/queue?next=elsewhere",
        ):
            with self.subTest(url=url), self.assertRaises(ValueError):
                queue_port(url)
        for value in ("0", "65536", "https://example.com", "8081@invalid", "+80"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                queue_origin(value)
        for args in ((1501, 45), (800, 46), (1500, 1501), (0, 1), (1, 1, 1.1), (1500, 45, 0, True)):
            with self.subTest(args=args), self.assertRaises(ValueError):
                Limits(*args)

    @staticmethod
    def client(queue):
        return QueueClient.open("8081", "queue-secret", transport=httpx.MockTransport(queue.handle))
