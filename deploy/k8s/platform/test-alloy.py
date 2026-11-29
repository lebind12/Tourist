from collections import defaultdict
import gzip
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from queue import Empty, Queue
from socket import create_connection
from threading import Thread
from time import monotonic, sleep, time_ns
from urllib.error import URLError
from urllib.request import Request, urlopen

requests = Queue()
mock_token = "dGVzdDp0b2tlbg=="


class Sink(BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        if self.headers.get("Content-Encoding") == "gzip":
            body = gzip.decompress(body)
        requests.put((self.path, self.headers.get("Authorization"), body))
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b"{}")

    def log_message(self, *args):
        pass


def get(path):
    with urlopen(f"http://127.0.0.1:12345/{path}", timeout=1) as response:
        assert response.status == 200
        return response.read()


def post(signal, payload):
    request = Request(
        f"http://127.0.0.1:4318/v1/{signal}",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urlopen(request, timeout=3) as response:
        assert response.status == 200


with ThreadingHTTPServer(("127.0.0.1", 4319), Sink) as sink:
    Thread(target=sink.serve_forever, daemon=True).start()

    for _ in range(30):
        try:
            get("-/ready")
            break
        except URLError:
            sleep(0.25)
    else:
        raise AssertionError("Alloy readiness did not return HTTP 200")

    with create_connection(("127.0.0.1", 4317), timeout=1):
        pass

    credentials = get("api/v0/web/components/otelcol.auth.bearer.grafana")
    assert mock_token.encode() not in credentials
    assert b"(secret)" in credentials, "Alloy must redact the authorization value"

    now = time_ns()
    post("logs", {"resourceLogs": [{"scopeLogs": [{"logRecords": [
        {"timeUnixNano": str(now), "body": {"stringValue": "offline-log"}}
    ]}]}]})
    post("metrics", {"resourceMetrics": [{"scopeMetrics": [{"metrics": [
        {"name": "offline-metric", "gauge": {"dataPoints": [{"timeUnixNano": str(now), "asInt": "1"}]}}
    ]}]}]})

    def span(name, duration, status):
        trace_id = sha256(name.encode()).hexdigest()
        return {
            "traceId": trace_id[:32], "spanId": trace_id[32:48], "name": name,
            "startTimeUnixNano": str(now), "endTimeUnixNano": str(now + duration),
            "status": {"code": status},
        }

    normal = [span(f"normal-{i:03}", 1_000_000, 1) for i in range(128)]
    samples = normal + [span("offline-error", 1_000_000, 2), span("offline-slow", 1_200_000_000, 1)]
    post("traces", {"resourceSpans": [{"scopeSpans": [{"spans": samples}]}]})

    received = defaultdict(bytes)
    expected = {
        "/otlp/v1/logs": (b"offline-log",),
        "/otlp/v1/metrics": (b"offline-metric",),
        "/otlp/v1/traces": (b"offline-error", b"offline-slow", b"normal-"),
    }
    deadline = monotonic() + 35
    while not all(all(marker in received[path] for marker in markers) for path, markers in expected.items()):
        try:
            path, authorization, body = requests.get(timeout=max(0, deadline - monotonic()))
        except Empty as error:
            raise AssertionError("Timed out waiting for the required OTLP payloads") from error
        assert path in expected
        assert authorization == f"Basic {mock_token}", "Unexpected local OTLP authorization header"
        received[path] += body

    traces = received["/otlp/v1/traces"]
    assert 0 < traces.count(b"normal-") < len(normal)

print("Alloy readiness HTTP 200; OTLP logs, metrics and sampled traces received; authorization redacted.")
