import asyncio
import hashlib
import json
import os
import sys
from datetime import datetime

import httpx

from tourist_crowd.generator import queue_origin

RUNS = "/admin/traffic/runs"
TICKETS = "/holiday/events/seollal/queue-tickets"


async def wait_for(probe, ready, timeout=30):
    async with asyncio.timeout(timeout):
        while True:
            response = await probe()
            if response is not None and ready(response):
                return response
            await asyncio.sleep(.25)


async def response_when_up(client, path, **kwargs):
    try:
        response = await client.get(path, **kwargs)
    except httpx.TransportError:
        return None
    return response if response.is_success else None


def bearer(key):
    return {"Authorization": f"Bearer {os.environ[key]}"}


async def check(queue_port, crowd_port):
    admin = bearer("CROWD_ADMIN_TOKEN")
    public = bearer("CROWD_PUBLIC_TOKEN")
    monitor_headers = bearer("TOURIST_QUEUE_LOCAL_ADMIN_TOKEN")
    async with (
        httpx.AsyncClient(base_url=queue_origin(queue_port), trust_env=False, timeout=2) as queue,
        httpx.AsyncClient(base_url=queue_origin(crowd_port), trust_env=False, timeout=2) as crowd,
    ):
        await wait_for(lambda: response_when_up(queue, "/actuator/health"), bool)
        await wait_for(lambda: response_when_up(crowd, RUNS + "/current", headers=admin), bool)

        async def monitor():
            return (await queue.get("/admin/queue", headers=monitor_headers)).raise_for_status().json()

        async def join():
            response = await queue.post(TICKETS)
            assert response.status_code == 201, response.text
            return response.json()["id"]

        async def position(ticket):
            return (await queue.get(f"{TICKETS}/{ticket}")).raise_for_status().json()["position"]

        baseline = await position(await join())
        assert 0 <= baseline <= 1, baseline
        assert (await monitor())["totals"]["simulatedArrivals"] == 0

        started = await crowd.post(RUNS, headers=public, json={"preset": "BUSY"})
        assert started.status_code == 201, started.text
        run = started.json()
        assert (run["targetWaiting"], run["arrivalsPerSecond"], run["remainingSeconds"]) == (800, 45, 600), run
        reading = await wait_for(monitor, lambda data: sum(data["waiting"].values()) == 800)
        assert reading["totals"]["admissionsIssued"] > 0, reading["totals"]

        ticket = await join()
        initial_position = await position(ticket)
        assert initial_position >= 700, initial_position
        position_after_tick = await wait_for(lambda: position(ticket), lambda value: value < initial_position)
        joined = await monitor()
        assert joined["waiting"]["actual"] >= 1, joined["waiting"]
        fingerprint = hashlib.sha256(ticket.encode()).hexdigest()
        assert any(flow["id"] == fingerprint and flow["actor"] == "ACTUAL" for flow in joined["flows"])

        stopped = (await crowd.delete(f"{RUNS}/{run['id']}", headers=public)).raise_for_status().json()
        assert stopped["status"] == "STOPPED" and stopped["remainingSeconds"] == 0, stopped
        arrivals_on_stop = (await monitor())["totals"]["simulatedArrivals"]
        await asyncio.sleep(2.1)
        arrivals_after_stop = (await monitor())["totals"]["simulatedArrivals"]
        assert arrivals_after_stop == arrivals_on_stop

        current = (await crowd.get(RUNS + "/current", headers=public)).raise_for_status().json()
        cooldown = datetime.fromisoformat(current["cooldownUntil"]) - datetime.fromisoformat(stopped["endsAt"])
        assert cooldown.total_seconds() == 300, current
        cooling_down = await crowd.post(RUNS, headers=public, json={"preset": "NORMAL"})
        assert cooling_down.status_code == 429 and cooling_down.json()["code"] == "TRAFFIC_COOLDOWN"

        custom = {"preset": "CUSTOM", "durationSeconds": 1, "targetWaiting": 1}
        started = await crowd.post(RUNS, headers=admin, json=custom)
        assert started.status_code == 201, started.text

        async def current_run():
            return (await crowd.get(RUNS + "/current", headers=admin)).raise_for_status().json()["run"]

        finished = await wait_for(current_run, lambda value: value["status"] == "FINISHED", timeout=3)
        assert finished["id"] == started.json()["id"] and finished["remainingSeconds"] == 0, finished
        print(json.dumps({
            "preset": run["preset"],
            "waitingSimulated": reading["waiting"]["simulated"],
            "waitingActualAfterJoin": joined["waiting"]["actual"],
            "admissionsIssuedAtSample": reading["totals"]["admissionsIssued"],
            "positionBeforeTraffic": baseline,
            "positionUnderTraffic": initial_position,
            "positionAfterTick": position_after_tick,
            "simulatedArrivalsAtStop": arrivals_on_stop,
            "simulatedArrivalsAfterStop": arrivals_after_stop,
            "publicCooldownSeconds": int(cooldown.total_seconds()),
            "customDurationSeconds": custom["durationSeconds"],
            "customRunStatus": finished["status"],
        }, indent=2))


if __name__ == "__main__":
    asyncio.run(check(*sys.argv[1:]))
