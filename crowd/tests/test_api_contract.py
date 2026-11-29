import asyncio
import json
import sys
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import AsyncMock, patch

import httpx
import yaml
from jsonschema import Draft7Validator, FormatChecker

from tourist_crowd.__main__ import main
from tourist_crowd.api import RunManager, create_app

ADMIN = {"Authorization": "Bearer local-admin"}
PUBLIC = {"Authorization": "Bearer local-public"}
RUNS = "/admin/traffic/runs"
CURRENT = RUNS + "/current"
SPEC = yaml.safe_load((Path(__file__).resolve().parents[2] / "contracts/admin.yaml").read_text())


def resolve(schema):
    if "$ref" in schema:
        _, _, kind, name = schema["$ref"].split("/")
        return resolve(SPEC["components"][kind][name])
    if schema.get("nullable"):
        return {"anyOf": [{"type": "null"}, resolve({k: v for k, v in schema.items() if k != "nullable"})]}
    result = dict(schema)
    if "properties" in result:
        result["properties"] = {key: resolve(value) for key, value in result["properties"].items()}
    if "oneOf" in result:
        result["oneOf"] = [resolve(choice) for choice in result["oneOf"]]
    return result


def check(schema, data):
    Draft7Validator(resolve(schema), format_checker=FormatChecker()).validate(data)


class GeneratorDouble:
    def __init__(self):
        self.started = asyncio.Event()
        self.stopped = asyncio.Event()
        self.limits = []

    async def run(self, limits):
        self.limits.append(limits)
        self.started.set()
        try:
            await asyncio.Future()
        finally:
            self.stopped.set()


class AdminTrafficContractTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.generator = GeneratorDouble()
        self.now = datetime(2026, 11, 29, tzinfo=UTC)
        temporary = self.enterContext(TemporaryDirectory())
        self.state_file = Path(temporary) / "run.json"
        self.manager, self.client = self.open_manager(self.state_file)

    def open_manager(self, state_file, *, generate=None):
        manager = RunManager(generate or self.generator.run, state_file=state_file, now=lambda: self.now)
        app = create_app(manager, admin_token="local-admin", public_token="local-public")
        client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1")
        self.addAsyncCleanup(client.aclose)
        self.addAsyncCleanup(manager.shutdown)
        return manager, client

    def assert_response(self, response, status, code=None):
        self.assertEqual(status, response.status_code, response.text)
        path = response.request.url.path
        if response.request.method == "DELETE":
            path = RUNS + "/{runId}"
        operation = SPEC["paths"][path][response.request.method.lower()]
        response_type = response.headers["content-type"]
        body = response.json()
        check(operation["responses"][str(status)]["content"][response_type]["schema"], body)
        if code:
            self.assertEqual(code, body["code"])
        if status == 201:
            check(operation["requestBody"]["content"]["application/json"]["schema"],
                  json.loads(response.request.content))
        return body

    async def test_every_operation_requires_a_local_admin_bearer(self):
        cases = (("POST", RUNS), ("GET", CURRENT), ("DELETE", RUNS + "/unknown"))
        for method, path in cases:
            response = await self.client.request(method, path, headers={"Authorization": "Bearer outsider"})
            self.assert_response(response, 401, "ADMIN_AUTH_REQUIRED")

    async def test_presets_match_the_contract_and_opening_is_a_batch(self):
        presets = [("NORMAL", 300, 15), ("BUSY", 800, 45), ("OPENING", 1500, 1500)]
        for preset, count, rate in presets:
            self.generator.started.clear()
            response = await self.client.post(RUNS, headers=ADMIN, json={"preset": preset})
            run = self.assert_response(response, 201)
            self.assertEqual((preset, count, rate, 600),
                             (run["preset"], run["targetWaiting"], run["arrivalsPerSecond"], run["remainingSeconds"]))
            starts, ends = (datetime.fromisoformat(run[key]) for key in ("startedAt", "endsAt"))
            self.assertEqual(600, (ends - starts).total_seconds())
            await asyncio.wait_for(self.generator.started.wait(), 1)
            self.assertEqual(preset == "OPENING", self.generator.limits[-1].opening)
            await self.client.delete(RUNS + "/" + run["id"], headers=ADMIN)

    async def test_serializes_start_and_stops_the_worker_before_returning(self):
        idle = self.assert_response(await self.client.get(CURRENT, headers=PUBLIC), 200)
        self.assertEqual({"cooldownUntil": None}, idle)
        responses = await asyncio.gather(*(
            self.client.post(RUNS, headers=PUBLIC, json={"preset": "BUSY"}) for _ in range(2)
        ))
        success, conflict = sorted(responses, key=lambda response: response.status_code)
        started = self.assert_response(success, 201)
        self.assert_response(conflict, 409, "TRAFFIC_ALREADY_RUNNING")
        active = self.assert_response(await self.client.get(CURRENT, headers=PUBLIC), 200)
        self.assertEqual(started["id"], active["run"]["id"])
        self.assertIsNone(active["cooldownUntil"])
        self.assertNotIn("endReason", started)
        self.assertNotIn("endReason", active["run"])
        await asyncio.wait_for(self.generator.started.wait(), 1)
        self.now += timedelta(seconds=2)
        path = RUNS + "/" + started["id"]
        stopped = self.assert_response(await self.client.delete(path, headers=PUBLIC), 200)
        self.assertTrue(self.generator.stopped.is_set())
        self.assertEqual(("STOPPED", 0, self.now),
                         (stopped["status"], stopped["remainingSeconds"], datetime.fromisoformat(stopped["endsAt"])))
        self.assertEqual("MANUAL", stopped.get("endReason"))
        self.assertEqual(stopped, self.assert_response(await self.client.delete(path, headers=PUBLIC), 200))
        self.assert_response(await self.client.delete(RUNS + "/unknown", headers=PUBLIC), 404, "TRAFFIC_RUN_NOT_FOUND")

    async def test_public_cooldown_is_five_minutes_after_stop_and_admin_can_bypass(self):
        run = self.assert_response(await self.client.post(RUNS, headers=PUBLIC, json={"preset": "NORMAL"}), 201)
        await self.client.delete(RUNS + "/" + run["id"], headers=PUBLIC)
        state = self.assert_response(await self.client.get(CURRENT, headers=PUBLIC), 200)
        self.assertEqual(self.now + timedelta(minutes=5), datetime.fromisoformat(state["cooldownUntil"]))
        self.now += timedelta(seconds=299)
        self.assert_response(await self.client.post(RUNS, headers=PUBLIC, json={"preset": "NORMAL"}),
                             429, "TRAFFIC_COOLDOWN")
        second = self.assert_response(await self.client.post(RUNS, headers=ADMIN, json={"preset": "BUSY"}), 201)
        await self.client.delete(RUNS + "/" + second["id"], headers=ADMIN)
        self.now += timedelta(minutes=5)
        self.assert_response(await self.client.post(RUNS, headers=PUBLIC, json={"preset": "NORMAL"}), 201)

    async def test_custom_limits_and_purchase_are_checked(self):
        draft = {"preset": "CUSTOM", "durationSeconds": 1, "targetWaiting": 8, "abandonmentRate": .5}
        self.assert_response(await self.client.post(RUNS, headers=PUBLIC, json=draft), 403, "DEMO_FORBIDDEN")
        cases = [
            {"durationSeconds": 601}, {"durationSeconds": 0}, {"arrivalsPerSecond": 46}, {"targetWaiting": 1501},
            {"purchase": True}, {"purchase": 0}, {"targetWaiting": True}, {"abandonmentRate": 1.01},
            {"abandonmentRate": True}, {"unexpected": 1},
        ]
        for override in cases:
            with self.subTest(override=override):
                error = self.assert_response(await self.client.post(RUNS, headers=ADMIN, json=draft | override),
                                             400, "INVALID_REQUEST")
                if override in ({"arrivalsPerSecond": 46}, {"targetWaiting": 1501}, {"purchase": True}):
                    self.assertTrue(error["detail"])
        self.assert_response(await self.client.post(RUNS, headers=ADMIN, json=["NORMAL"]), 400, "INVALID_REQUEST")
        self.assert_response(await self.client.post(RUNS, headers=ADMIN, json={"preset": "BUSY", "durationSeconds": 1}),
                             400, "INVALID_REQUEST")
        response = await self.client.post(RUNS, headers=ADMIN, json=draft)
        self.assertEqual("CUSTOM", self.assert_response(response, 201)["preset"])

    async def test_automatic_timeout_cancels_the_generator_and_records_finished(self):
        draft = {"preset": "CUSTOM", "durationSeconds": 1, "targetWaiting": 8, "arrivalsPerSecond": 2}
        run = self.assert_response(await self.client.post(RUNS, headers=ADMIN, json=draft), 201)
        await asyncio.wait_for(self.generator.stopped.wait(), 2)
        status = self.assert_response(await self.client.get(CURRENT, headers=ADMIN), 200)
        self.assertEqual((run["id"], "FINISHED", 0),
                         (status["run"]["id"], status["run"]["status"], status["run"]["remainingSeconds"]))
        self.assertEqual("FINISHED", status["run"].get("endReason"))
        public = self.assert_response(await self.client.get(CURRENT, headers=PUBLIC), 200)
        self.assertEqual(datetime.fromisoformat(run["endsAt"]) + timedelta(minutes=5),
                         datetime.fromisoformat(public["cooldownUntil"]))
        _, restarted = self.open_manager(self.state_file)
        self.assertEqual(public, self.assert_response(await restarted.get(CURRENT, headers=PUBLIC), 200))

    async def test_queue_failure_records_reason_and_applies_short_public_cooldown(self):
        bad_gateway = httpx.Response(503, request=httpx.Request("POST", "http://127.0.0.1/internal/queue"))
        for failure in (TimeoutError("queue details"), httpx.ReadTimeout("queue details"),
                        httpx.HTTPStatusError("queue details", request=bad_gateway.request, response=bad_gateway)):
            with self.subTest(failure=type(failure).__name__):
                async def fail(_limits, error=failure):
                    raise error

                state_file = self.state_file.with_name(f"{type(failure).__name__}.json")
                _, client = self.open_manager(state_file, generate=fail)
                draft = {"preset": "BUSY"}
                start = self.assert_response(await client.post(RUNS, headers=PUBLIC, json=draft), 201)
                await asyncio.sleep(0)
                reply = await client.get(CURRENT, headers=PUBLIC)
                state = self.assert_response(reply, 200)
                self.assertEqual((start["id"], "STOPPED", "FAILED", 0),
                                 (state["run"]["id"], state["run"]["status"],
                                  state["run"].get("endReason"), state["run"]["remainingSeconds"]))
                self.assertNotIn("queue details", reply.text)
                self.assertEqual(self.now + timedelta(seconds=30), datetime.fromisoformat(state["cooldownUntil"]))
                repeated_stop = await client.delete(f"{RUNS}/{start['id']}", headers=PUBLIC)
                self.assertEqual(state["run"], self.assert_response(repeated_stop, 200))
                _, restarted = self.open_manager(state_file)
                self.assertEqual(state, self.assert_response(await restarted.get(CURRENT, headers=PUBLIC), 200))
                self.now += timedelta(seconds=29)
                self.assert_response(await restarted.post(RUNS, headers=PUBLIC, json=draft), 429, "TRAFFIC_COOLDOWN")
                self.now += timedelta(seconds=1)
                retry = self.assert_response(await restarted.post(RUNS, headers=PUBLIC, json=draft), 201)
                self.assertNotEqual(start["id"], retry["id"])

    async def test_cleanup_failure_during_manual_cancellation_does_not_record_a_queue_failure(self):
        entered = asyncio.Event()

        async def generate(_limits):
            entered.set()
            try:
                await asyncio.Future()
            finally:
                raise RuntimeError("cleanup failed")

        _, client = self.open_manager(self.state_file, generate=generate)
        start = self.assert_response(await client.post(RUNS, headers=PUBLIC, json={"preset": "BUSY"}), 201)
        await asyncio.wait_for(entered.wait(), 1)
        stopped = self.assert_response(await client.delete(f"{RUNS}/{start['id']}", headers=PUBLIC), 200)
        self.assertEqual("MANUAL", stopped.get("endReason"))
        current = self.assert_response(await client.get(CURRENT, headers=PUBLIC), 200)
        self.assertEqual(self.now + timedelta(minutes=5), datetime.fromisoformat(current["cooldownUntil"]))

    async def test_legacy_terminal_record_keeps_cooldown_without_inventing_a_reason(self):
        run = self.assert_response(await self.client.post(RUNS, headers=PUBLIC, json={"preset": "NORMAL"}), 201)
        self.assert_response(await self.client.delete(f"{RUNS}/{run['id']}", headers=PUBLIC), 200)
        legacy = json.loads(self.state_file.read_text())
        legacy.pop("end_reason")
        self.state_file.write_text(json.dumps(legacy))
        _, restarted = self.open_manager(self.state_file)
        state = self.assert_response(await restarted.get(CURRENT, headers=PUBLIC), 200)
        self.assertEqual("STOPPED", state["run"]["status"])
        self.assertNotIn("endReason", state["run"])
        self.assertEqual(self.now + timedelta(minutes=5), datetime.fromisoformat(state["cooldownUntil"]))

    async def test_restart_restores_last_run_and_does_not_reset_public_cooldown(self):
        choice = {"preset": "NORMAL"}
        run = self.assert_response(await self.client.post(RUNS, headers=PUBLIC, json=choice), 201)
        stopped = self.assert_response(await self.client.delete(f"{RUNS}/{run['id']}", headers=PUBLIC), 200)
        _, restarted = self.open_manager(self.state_file)
        state = self.assert_response(await restarted.get(CURRENT, headers=PUBLIC), 200)
        self.assertEqual(stopped, state["run"])
        self.assertEqual(self.now + timedelta(minutes=5), datetime.fromisoformat(state["cooldownUntil"]))
        self.now += timedelta(seconds=299)
        self.assert_response(await restarted.post(RUNS, headers=PUBLIC, json=choice), 429, "TRAFFIC_COOLDOWN")
        self.now += timedelta(seconds=1)
        self.assert_response(await restarted.post(RUNS, headers=PUBLIC, json=choice), 201)

    async def test_restart_marks_an_interrupted_run_stopped_without_relaunching_it(self):
        run = self.assert_response(await self.client.post(RUNS, headers=PUBLIC, json={"preset": "BUSY"}), 201)
        interrupted_file = self.state_file.with_name("interrupted.json")
        interrupted_file.write_bytes(self.state_file.read_bytes())
        await self.manager.shutdown()
        self.generator.started.clear()
        self.now += timedelta(seconds=10)
        _, restarted = self.open_manager(interrupted_file)
        state = self.assert_response(await restarted.get(CURRENT, headers=PUBLIC), 200)
        restored = state["run"]
        self.assertEqual((run["id"], "STOPPED", 0), (restored["id"], restored["status"], restored["remainingSeconds"]))
        self.assertNotIn("endReason", restored)
        self.assertEqual(self.now, datetime.fromisoformat(restored["endsAt"]))
        self.assertEqual(self.now + timedelta(minutes=5), datetime.fromisoformat(state["cooldownUntil"]))
        self.assertFalse(self.generator.started.is_set())
        self.now += timedelta(seconds=10)
        _, restarted_again = self.open_manager(interrupted_file)
        self.assertEqual(state, self.assert_response(await restarted_again.get(CURRENT, headers=PUBLIC), 200))

    async def test_cli_config_applies_environment_target_limit_to_start_requests(self):
        env = {
            "CROWD_MAX_WAITING": "300",
            "CROWD_STATE_FILE": str(self.state_file),
            "CROWD_QUEUE_INTERNAL_URL": "http://127.0.0.1:18081/internal/queue",
            "CROWD_ADMIN_TOKEN": "local-admin",
            "CROWD_PUBLIC_TOKEN": "local-public",
            "TOURIST_QUEUE_CROWD_TOKEN": "local-queue",
        }
        stub = AsyncMock()
        with (
            patch.dict("os.environ", env),
            patch.object(sys, "argv", ["tourist_crowd"]),
            patch("tourist_crowd.__main__.state_file_for", return_value=self.state_file),
            patch("tourist_crowd.__main__.uvicorn.run") as serve,
            patch("tourist_crowd.__main__.Crowd.run", stub),
        ):
            main()
            app = serve.call_args.args[0]
            async with (
                app.router.lifespan_context(app),
                httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1") as client,
            ):
                for preset in ("BUSY", "OPENING"):
                    body = self.assert_response(await client.post(RUNS, headers=PUBLIC, json={"preset": preset}),
                                                400, "INVALID_REQUEST")
                    self.assertIn("300", body["detail"])
                draft = {"preset": "CUSTOM", "durationSeconds": 1, "targetWaiting": 301}
                body = self.assert_response(await client.post(RUNS, headers=ADMIN, json=draft),
                                            400, "INVALID_REQUEST")
                self.assertIn("300", body["detail"])
                normal = self.assert_response(await client.post(RUNS, headers=PUBLIC, json={"preset": "NORMAL"}), 201)
                self.assertEqual(300, normal["targetWaiting"])
