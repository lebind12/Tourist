#!/usr/bin/env python3
"""Serve an integrated holiday approval demo on loopback using existing booking and Redis."""
import argparse
import contextlib
import functools
import http.client
import http.server
import json
import os
import re
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib.parse import quote, urlsplit, urlunsplit

ROOT = Path(__file__).resolve().parents[2]
CATALOG = "/internal/holiday/queue-events"
HOP_HEADERS = {"connection", "host", "keep-alive", "proxy-authenticate", "proxy-authorization",
               "te", "trailer", "transfer-encoding", "upgrade"}


def demo_catalog(catalog, event_id, capacity, rate, *, require_open=False):
    events = catalog["items"]
    selected = [event for event in events if event["id"] == event_id]
    if len(selected) != 1 or selected[0]["status"] != "OPEN":
        if require_open:
            raise ValueError(f"Expected one OPEN booking catalog event named {event_id}")
        return catalog
    return {
        **catalog,
        "items": [dict(event, capacity=capacity, maxPerSecond=rate) if event["id"] == event_id
                  else event for event in events],
    }


def api_service(path):
    if path == "/admin/queue" or path == "/holiday/.well-known/jwks.json" or re.fullmatch(
        r"/holiday/events/[^/]+/queue-tickets(?:/.*)?", path
    ):
        return "queue"
    if path.startswith("/admin/traffic/"):
        return "crowd"
    if path.startswith(("/admin/auth/", "/admin/events", "/admin/payments", "/member/",
                        "/holiday/events", "/transport/", "/cart/", "/tour/", "/lodging/")):
        return "booking"
    return None


def request(port, path, method="GET", headers=None, body=None):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=8)
    try:
        connection.request(method, path, body, headers or {})
        response = connection.getresponse()
        return response.status, response.getheaders(), response.read()
    finally:
        connection.close()


class LoopbackServer(http.server.ThreadingHTTPServer):
    request_queue_size = 128


class DemoResponse(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript"}

    def log_message(self, _format, *_args):
        pass

    def respond(self, status, headers, payload):
        self.send_response(status)
        for name, value in headers:
            if name.lower() not in HOP_HEADERS | {"content-length"}:
                self.send_header(name, value)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        try:
            self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError):
            pass


def catalog_handler(args):
    class CatalogHandler(DemoResponse):
        def do_GET(self):
            if self.path != CATALOG:
                self.send_error(404)
                return
            try:
                status, _, body = request(args.booking_port, CATALOG)
                if status != 200:
                    raise ValueError("Booking catalog unavailable")
                updated = demo_catalog(json.loads(body), args.event, args.capacity, args.rate)
            except (OSError, ValueError, KeyError, http.client.HTTPException):
                self.send_error(503)
                return
            self.respond(200, [("Content-Type", "application/json")], json.dumps(updated).encode())

    return CatalogHandler


def browser_handler(args):
    ports = {"booking": args.booking_port, "queue": args.queue_port, "crowd": args.crowd_port}

    class BrowserHandler(DemoResponse):
        def document(self):
            url = urlsplit(self.path)
            path = url.path
            if path in ("/holiday", "/holiday/"):
                target = urlunsplit(("", "", f"/holiday/{quote(args.event, safe='')}", url.query, ""))
                self.respond(302, [("Location", target), ("Cache-Control", "no-store")], b"")
                return
            if path.startswith("/api/"):
                self.proxy()
                return
            section = path.lstrip("/").split("/", 1)[0]
            if not Path(path.rstrip("/")).suffix:
                if section in ("admin", "holiday"):
                    self.path = f"/{section}.html"
                elif section not in ("api", "assets", "src", "node_modules", "@") and (
                    "text/html" in self.headers.get("Accept", "")
                ):
                    self.path = "/index.html"
            if self.command == "HEAD":
                super().do_HEAD()
            else:
                super().do_GET()

        do_GET = do_HEAD = document

        def proxy(self):
            path = urlsplit(self.path).path
            service = api_service(path.removeprefix("/api")) if path.startswith("/api/") else None
            if service is None:
                self.send_error(404)
                return
            headers = {name: value for name, value in self.headers.items() if name.lower() not in HOP_HEADERS}
            body = self.rfile.read(int(self.headers.get("Content-Length", "0"))) or None
            try:
                response = request(ports[service], self.path.removeprefix("/api"), self.command, headers, body)
            except (OSError, http.client.HTTPException):
                self.send_error(502)
                return
            self.respond(*response)

        do_POST = do_PUT = do_PATCH = do_DELETE = proxy

    return functools.partial(BrowserHandler, directory=args.dist)


def start_thread(stack, server):
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    stack.callback(thread.join)
    stack.callback(server.shutdown)


def stop_child(process):
    if process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=15)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


def wait_ready(process, port, path):
    deadline = time.monotonic() + 45
    while process.poll() is None and time.monotonic() < deadline:
        try:
            if request(port, path)[0] == 200:
                return
        except (OSError, http.client.HTTPException):
            pass
        time.sleep(0.25)
    raise RuntimeError(f"Service did not become ready on port {port}; check its log")


def run(args):
    # Validate the real catalog before starting or changing the approval listener.
    status, _, payload = request(args.booking_port, CATALOG)
    if status != 200:
        raise RuntimeError(f"Booking catalog returned HTTP {status}")
    demo_catalog(json.loads(payload), args.event, args.capacity, args.rate, require_open=True)
    if args.queue_env.stat().st_mode & 0o077:
        raise ValueError("Queue environment file must be private (chmod 600)")
    env = os.environ | json.loads(args.queue_env.read_text())
    if not env.get("TOURIST_QUEUE_CROWD_TOKEN"):
        raise ValueError("Set TOURIST_QUEUE_CROWD_TOKEN in the private queue environment")
    args.state_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    if args.state_dir.stat().st_mode & 0o077:
        raise ValueError("State directory must be private (chmod 700)")
    with contextlib.ExitStack() as stack:
        frontend = stack.enter_context(LoopbackServer(("127.0.0.1", args.web_port), browser_handler(args)))
        catalog = stack.enter_context(LoopbackServer(("127.0.0.1", 0), catalog_handler(args)))
        start_thread(stack, catalog)
        env.update(
            TOURIST_QUEUE_MONITOR_EVENT_ID=args.event,
            TOURIST_QUEUE_TRANSPORT_BASE_URL=f"http://127.0.0.1:{catalog.server_port}",
            TOURIST_QUEUE_ADMIN_JWKS_URL=f"http://127.0.0.1:{args.booking_port}/member/.well-known/jwks.json",
            TOURIST_QUEUE_CROWD_REMOTE_ENABLED="true",
        )

        def launch(name, command, environment):
            log = stack.enter_context((args.state_dir / f"{name}.log").open("a"))
            process = subprocess.Popen(command, cwd=ROOT, env=environment, stdout=log, stderr=subprocess.STDOUT)
            stack.callback(stop_child, process)
            return process

        queue = launch("queue", [
            args.java, "-jar", str(args.queue_jar), "--server.address=127.0.0.1",
            f"--server.port={args.queue_port}", f"--spring.profiles.active={args.queue_profiles}",
        ], env)
        wait_ready(queue, args.queue_port, "/actuator/health")
        crowd_env = os.environ | {
            "PYTHONPATH": str(ROOT / "crowd/src"),
            "CROWD_PROFILE": "production", "CROWD_BIND_HOST": "127.0.0.1",
            "CROWD_STATE_FILE": str(args.state_dir / "run.json"),
            "CROWD_JWKS_URL": "http://booking-app:8080/member/.well-known/jwks.json",
            "CROWD_QUEUE_INTERNAL_URL": "http://queue-app:8081/internal/queue",
            "TOURIST_QUEUE_CROWD_TOKEN": env["TOURIST_QUEUE_CROWD_TOKEN"],
            "DEMO_BOOKING_PORT": str(args.booking_port), "DEMO_QUEUE_PORT": str(args.queue_port),
        }
        # Keep the production authentication path while replacing only cluster addresses with loopback.
        local_services = """
import os
from dataclasses import replace
import tourist_crowd.__main__ as crowd
load = crowd.load
def local_config():
    config = load()
    queue = os.environ['DEMO_QUEUE_PORT']
    booking = os.environ['DEMO_BOOKING_PORT']
    return replace(config, production=replace(config.production,
        queue_origin=f'http://127.0.0.1:{queue}',
        jwks_url=f'http://127.0.0.1:{booking}/member/.well-known/jwks.json'))
crowd.load = local_config
crowd.main()
"""
        crowd = launch("crowd", [sys.executable, "-c", local_services, "--port", str(args.crowd_port)], crowd_env)
        wait_ready(crowd, args.crowd_port, "/ready")
        start_thread(stack, frontend)
        origin = f"http://127.0.0.1:{args.web_port}"
        print(f"{origin}/admin/traffic | {origin}/holiday/{args.event}", flush=True)
        while queue.poll() is None and crowd.poll() is None:
            time.sleep(1)
        raise RuntimeError("A demo service stopped; check its log")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--queue-env", required=True, type=Path)
    parser.add_argument("--state-dir", required=True, type=lambda path: Path(path).resolve())
    parser.add_argument("--queue-jar", type=Path, default=ROOT / "backend/queue-app/build/libs/queue-app.jar")
    parser.add_argument("--dist", type=Path, default=ROOT / "frontend/dist")
    parser.add_argument("--java", default="java")
    parser.add_argument("--booking-port", type=int, default=18280)
    parser.add_argument("--queue-port", type=int, default=18281)
    parser.add_argument("--crowd-port", type=int, default=62712)
    parser.add_argument("--web-port", type=int, default=62752)
    parser.add_argument("--queue-profiles", default="local,reservation-events")
    parser.add_argument("--event", default="t08-task7-approval")
    parser.add_argument("--capacity", type=int, default=20_000)
    parser.add_argument("--rate", type=int, default=36)
    args = parser.parse_args()
    if min(args.capacity, args.rate) <= 0 or args.rate >= 45:
        parser.error("Use a positive capacity and a release limit below the BUSY batch limit of 45")
    if not all((args.dist / html).is_file() for html in ("index.html", "admin.html", "holiday.html")):
        parser.error("Build the frontend before starting")
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    run(args)


if __name__ == "__main__":
    main()
