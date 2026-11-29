import argparse
import asyncio
import json
import os
import time
from collections import Counter
from math import ceil

import httpx


async def exercise(url: str, token: str, question: str, count: int, blocking: bool) -> dict:
    async with httpx.AsyncClient(
        base_url=url, headers={"Authorization": f"Bearer {token}"}, timeout=300,
        limits=httpx.Limits(max_connections=count, max_keepalive_connections=count),
    ) as client:
        async def sample(after: int | None = None) -> dict[str, float]:
            params = {"after": after} if after is not None else None
            response = await client.get("/internal/metrics", params=params)
            response.raise_for_status()
            return {line.split()[0]: float(line.split()[1]) for line in response.text.splitlines()
                    if line and not line.startswith("#")}

        profile = await sample()
        if profile["tourist_support_blocking_llm"] != int(blocking):
            raise ValueError("동기 장애 주입 모드가 비교 대상 설정과 다릅니다")

        async def create():
            response = await client.post("/support/conversations", json={"topic": "루프 지연 검증"})
            response.raise_for_status()
            return response.json()["id"]

        ids = await asyncio.gather(*(create() for _ in range(count)))

        async def send(cid: str):
            started = time.perf_counter()
            response = await client.post(f"/support/conversations/{cid}/messages", json={"text": question})
            elapsed = time.perf_counter() - started
            grounded = False
            if response.status_code == 201:
                items = response.json()["items"]
                grounded = bool(items and items[-1]["role"] == "BOT" and items[-1]["citations"])
            return elapsed, response.status_code, grounded

        baseline = await sample()
        cursor = int(baseline["tourist_support_event_loop_lag_sequence"])
        results = await asyncio.gather(*(send(cid) for cid in ids))
        await asyncio.sleep(0.1)
        samples = await sample(after=cursor)
        measured = samples["tourist_support_event_loop_lag_sequence"] - cursor
        if measured <= 0 or measured != samples["tourist_support_event_loop_lag_samples"]:
            raise RuntimeError("실행 구간의 루프 지연 표본을 모두 가져오지 못했습니다")

    latencies = sorted(elapsed for elapsed, _, _ in results)
    return {
        "mode": "blocking" if blocking else "async",
        "requests": count,
        "statusCounts": dict(Counter(status for _, status, _ in results)),
        "groundedAnswers": sum(grounded for _, _, grounded in results),
        "responseP50Seconds": latencies[ceil(count * 0.50) - 1],
        "responseP95Seconds": latencies[ceil(count * 0.95) - 1],
        "loopP95Seconds": samples["tourist_support_event_loop_lag_p95_seconds"],
        "loopMaxSeconds": samples["tourist_support_event_loop_lag_max_seconds"],
        "loopMaxBeforeSeconds": baseline["tourist_support_event_loop_lag_max_seconds"],
    }


async def compare(args):
    token = os.environ["TOURIST_SUPPORT_LOAD_TOKEN"]
    results = [
        await exercise(args.async_url, token, args.question, args.count, False),
        await exercise(args.blocking_url, token, args.question, args.count, True),
    ]
    print(json.dumps(results, indent=2))
    return all(run["statusCounts"] == {201: args.count} and run["groundedAnswers"] == args.count for run in results)


def main():
    parser = argparse.ArgumentParser(description="L7: compare async and blocking support generation")
    parser.add_argument("--async-url", required=True)
    parser.add_argument("--blocking-url", required=True)
    parser.add_argument("--count", type=int, default=50)
    parser.add_argument("--question", default="설 열차표 취소하면 수수료 있어요?")
    args = parser.parse_args()
    if args.count < 1:
        parser.error("--count must be positive")
    if not asyncio.run(compare(args)):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
