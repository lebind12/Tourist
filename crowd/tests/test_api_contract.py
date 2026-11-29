import asyncio
import json
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import yaml
from jsonschema import Draft7Validator, FormatChecker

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
        self.manager = RunManager(self.generator.run, now=lambda: self.now)
        app = create_app(self.manager, admin_token="local-admin", public_token="local-public")
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1")
        self.addAsyncCleanup(self.client.aclose)
        self.addAsyncCleanup(self.manager.shutdown)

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
        await asyncio.wait_for(self.generator.started.wait(), 1)
        self.now += timedelta(seconds=2)
        path = RUNS + "/" + started["id"]
        stopped = self.assert_response(await self.client.delete(path, headers=PUBLIC), 200)
        self.assertTrue(self.generator.stopped.is_set())
        self.assertEqual(("STOPPED", 0, self.now),
                         (stopped["status"], stopped["remainingSeconds"], datetime.fromisoformat(stopped["endsAt"])))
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
                self.assert_response(await self.client.post(RUNS, headers=ADMIN, json=draft | override),
                                     400, "INVALID_REQUEST")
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
        public = self.assert_response(await self.client.get(CURRENT, headers=PUBLIC), 200)
        self.assertEqual(datetime.fromisoformat(run["endsAt"]) + timedelta(minutes=5),
                         datetime.fromisoformat(public["cooldownUntil"]))
