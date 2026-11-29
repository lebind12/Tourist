import json
import os
import socket
import subprocess
import sys
import threading
import time
from contextlib import closing, contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx
import pytest

from tourist_crowd.__main__ import own_state_file, state_file_for
from tourist_crowd.generator import queue_origin

RUNS = "/admin/traffic/runs"
PUBLIC = {"Authorization": "Bearer test-public"}


class QueueDouble(BaseHTTPRequestHandler):
    def do_GET(self):
        assert self.path == "/internal/queue/state"
        body = b'{"waitingActual":300,"waitingSimulated":0,"pointer":0}'
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        pass


@pytest.fixture
def local_runtime(tmp_path):
    with ThreadingHTTPServer(("127.0.0.1", 0), QueueDouble) as queue:
        worker = threading.Thread(target=queue.serve_forever, daemon=True)
        worker.start()
        queue_url = queue_origin(str(queue.server_port)) + "/internal/queue"
        state_file = state_file_for(str(queue.server_port))
        assert not state_file.parent.exists()
        env = os.environ | {
            "CROWD_QUEUE_INTERNAL_URL": queue_url,
            "CROWD_STATE_FILE": str(tmp_path / "legacy.json"),
            "CROWD_MAX_WAITING": "1500",
            "CROWD_ADMIN_TOKEN": "test-admin",
            "CROWD_PUBLIC_TOKEN": "test-public",
            "TOURIST_QUEUE_CROWD_TOKEN": "test-queue",
        }
        try:
            yield state_file, env
        finally:
            queue.shutdown()
            worker.join()
            state_file.unlink(missing_ok=True)
            state_file.with_name("run.json.lock").unlink(missing_ok=True)
            if state_file.parent.exists():
                state_file.parent.rmdir()


def free_port():
    with closing(socket.socket()) as candidate:
        candidate.bind(("127.0.0.1", 0))
        return str(candidate.getsockname()[1])


@contextmanager
def process(port, env, *, cwd=None):
    with subprocess.Popen(
        [sys.executable, "-m", "tourist_crowd", "--port", port],
        env=env,
        cwd=cwd,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    ) as child:
        try:
            yield child
        finally:
            if child.poll() is None:
                child.terminate()
                try:
                    child.communicate(timeout=5)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.communicate(timeout=5)


@contextmanager
def live_client(port, child):
    with httpx.Client(base_url=queue_origin(port), trust_env=False, timeout=0.5) as client:
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline and child.poll() is None:
            try:
                response = client.get(RUNS + "/current", headers=PUBLIC)
            except httpx.TransportError:
                time.sleep(.05)
                continue
            assert response.status_code == 200, response.text
            yield client
            return
        pytest.fail(f"Crowd process did not start (exit code {child.poll()})")


def start_run(client):
    response = client.post(RUNS, headers=PUBLIC, json={"preset": "NORMAL"})
    assert response.status_code == 201, response.text
    return response.json()


@pytest.mark.parametrize("same_port", [True, False], ids=["same-port", "another-port"])
def test_duplicate_process_cannot_change_state_or_run(local_runtime, same_port):
    state_file, env = local_runtime
    original_port = free_port()
    with process(original_port, env) as owner, live_client(original_port, owner) as client:
        run = start_run(client)
        persisted = state_file.read_bytes()
        other_port = original_port if same_port else free_port()
        with process(other_port, env) as duplicate:
            output, _ = duplicate.communicate(timeout=3)
        assert state_file.read_bytes() == persisted
        assert duplicate.returncode != 0, output
        assert "state file is already in use" in output
        active = client.get(RUNS + "/current", headers=PUBLIC).raise_for_status().json()
        assert (active["run"]["id"], active["run"]["status"]) == (run["id"], "RUNNING")
        assert client.post(RUNS, headers=PUBLIC, json={"preset": "NORMAL"}).status_code == 409


@pytest.mark.parametrize("forced", [False, True], ids=["normal-exit", "forced-exit"])
def test_new_owner_restores_run_after_previous_process_exits(local_runtime, forced):
    state_file, env = local_runtime
    port = free_port()
    with process(port, env) as owner, live_client(port, owner) as client:
        run = start_run(client)
        if forced:
            owner.kill()
        else:
            owner.terminate()
        owner.communicate(timeout=5)

    recorded = json.loads(state_file.read_text())
    assert recorded["status"] == ("RUNNING" if forced else "STOPPED")
    with process(port, env) as replacement, live_client(port, replacement) as client:
        restored = client.get(RUNS + "/current", headers=PUBLIC).raise_for_status().json()
        assert (restored["run"]["id"], restored["run"]["status"], restored["run"]["remainingSeconds"]) == (
            run["id"], "STOPPED", 0,
        )
        assert restored["cooldownUntil"] is not None
        retry = client.post(RUNS, headers=PUBLIC, json={"preset": "NORMAL"})
        assert (retry.status_code, retry.json()["code"]) == (429, "TRAFFIC_COOLDOWN")


def test_queue_target_shares_ownership_and_cooldown_across_working_directories(local_runtime, tmp_path):
    _, env = local_runtime
    original_dir = tmp_path / "owner"
    replacement_dir = tmp_path / "replacement"
    original_dir.mkdir()
    replacement_dir.mkdir()
    original, replacement = free_port(), free_port()
    owner_env = env | {"CROWD_STATE_FILE": str(original_dir / "state.json")}
    other_env = env | {"CROWD_STATE_FILE": str(replacement_dir / "other.json")}
    other_env["CROWD_QUEUE_INTERNAL_URL"] = env["CROWD_QUEUE_INTERNAL_URL"].replace("127.0.0.1", "localhost")
    with process(original, owner_env, cwd=original_dir) as child, live_client(original, child) as client:
        run = start_run(client)
        with process(replacement, other_env, cwd=replacement_dir) as duplicate:
            output, _ = duplicate.communicate(timeout=3)
        assert duplicate.returncode != 0, output
        assert "state file is already in use" in output

    with process(replacement, other_env, cwd=replacement_dir) as child, live_client(replacement, child) as client:
        current = client.get(RUNS + "/current", headers=PUBLIC).raise_for_status().json()
        assert current["run"]["id"] == run["id"]
        retry = client.post(RUNS, headers=PUBLIC, json={"preset": "NORMAL"})
        assert (retry.status_code, retry.json()["code"]) == (429, "TRAFFIC_COOLDOWN")


@pytest.mark.parametrize("invalid", ["permissions", "owner", "symlink"])
def test_invalid_state_directory_is_rejected_before_opening_lock(tmp_path, monkeypatch, invalid):
    directory = tmp_path / "state"
    if invalid == "symlink":
        target = tmp_path / "target"
        target.mkdir(mode=0o700)
        directory.symlink_to(target, target_is_directory=True)
    else:
        directory.mkdir(mode=0o700)
        if invalid == "permissions":
            directory.chmod(0o755)
        else:
            monkeypatch.setattr(os, "getuid", lambda: directory.stat().st_uid + 1)

    with (
        pytest.raises(ValueError, match="owned by the current user with mode 0700"),
        own_state_file(directory / "run.json"),
    ):
        pytest.fail("Invalid directory was accepted")
    assert not (directory / "run.json.lock").exists()
