#!/usr/bin/env python3
import argparse
import json
import sys
import time
import uuid
from urllib.error import URLError
from urllib.request import Request, urlopen


def counters(port):
    with urlopen(f"http://127.0.0.1:{port}/metrics", timeout=3) as response:
        lines = response.read().decode().splitlines()

    def total(metric, label):
        matching = (line for line in lines if line.startswith(f"{metric}{{"))
        return sum(float(line.split()[-1]) for line in matching if label in line)

    return (
        total("otelcol_exporter_sent_spans", 'exporter="otlp_http/grafana"'),
        total("http_client_request_duration_count", 'http_response_status_code="200"'),
    )


def send_span(port, trace_id, status_code=2, duration_ns=1_000_000):
    now = time.time_ns()
    attributes = [
        {"key": key, "value": {"stringValue": value}}
        for key, value in (
            ("service.name", "otel-smoke"),
            ("service.namespace", "tourist"),
        )
    ]
    span = {
        "traceId": trace_id.hex,
        "spanId": uuid.uuid4().hex[:16],
        "name": "tourist.otel.smoke",
        "startTimeUnixNano": str(now - duration_ns),
        "endTimeUnixNano": str(now),
        "status": {"code": status_code},
    }
    body = {
        "resourceSpans": [
            {
                "resource": {"attributes": attributes},
                "scopeSpans": [{"spans": [span]}],
            }
        ]
    }
    request = Request(
        f"http://127.0.0.1:{port}/v1/traces",
        json.dumps(body).encode(),
        {"Content-Type": "application/json"},
    )
    with urlopen(request, timeout=5) as response:
        rejected = json.load(response).get("partialSuccess", {}).get("rejectedSpans", 0)
        if response.status != 200 or int(rejected):
            raise RuntimeError(
                f"Collector rejected smoke span (HTTP {response.status})"
            )


def main():
    parser = argparse.ArgumentParser(
        description="Send one span to an idle Tourist collector."
    )
    parser.add_argument("--http-port", type=int, default=4318)
    parser.add_argument("--metrics-port", type=int, default=8888)
    parser.add_argument("--timeout", type=int, default=60)
    args = parser.parse_args()

    before_spans, before_http_ok = counters(args.metrics_port)
    trace_id = uuid.uuid4()
    send_span(args.http_port, trace_id)
    print(f"Collector OTLP HTTP 200, trace ID {trace_id.hex}", flush=True)
    deadline = time.monotonic() + args.timeout
    while time.monotonic() < deadline:
        spans, http_ok = counters(args.metrics_port)
        if spans > before_spans and http_ok > before_http_ok:
            print("Grafana OTLP HTTP 200 and Collector export counter increased")
            return
        time.sleep(1)
    raise RuntimeError("Collector did not confirm a Grafana HTTP 200 export")


if __name__ == "__main__":
    try:
        main()
    except (URLError, RuntimeError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
