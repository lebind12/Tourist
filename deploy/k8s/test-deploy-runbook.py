import json
import os
import re
import signal
import subprocess
import tempfile
import unittest
from functools import partial
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SHA_A, SHA_B = "a" * 40, "b" * 40
FAKE_COMMAND = r'''#!/usr/bin/env python3
import json
import os
import subprocess
import re
import signal
import sys
from pathlib import Path

tool = Path(sys.argv[0]).name
args = sys.argv[1:]
root = Path(os.environ["TEST_STATE"])
with (root / "calls").open("a") as handle:
    handle.write(json.dumps([tool, *args]) + "\n")

if tool == "docker":
    sha = os.environ["RELEASE_SHA"]
    digest = "sha256:" + "f" * 64
    if args[0] == "pull":
        assert args == ["pull", "--platform", "linux/amd64", "ghcr.io/lebind12/tourist-crowd:" + sha], args
        print("Digest: " + digest)
    else:
        assert args[-1] == "ghcr.io/lebind12/tourist-crowd@" + digest, args
        print(os.environ.get("TEST_IMAGE_METADATA", "linux/amd64 " + sha))
    sys.exit(0)
if tool == "test-crowd-volume.sh":
    assert args == ["ghcr.io/lebind12/tourist-crowd@sha256:" + "f" * 64], args
    sys.exit(0)
if tool == "terraform":
    if "output" in args:
        print({"resource_group_name": "test-rg", "ingress_ip_name": "test-ip"}[args[-1]])
    sys.exit(0)
if tool == "az":
    assert args[args.index("--resource-group") + 1] == "test-rg", args
    assert args[args.index("--name") + 1] == "test-ip", args
    if os.environ.get("TEST_IP_ERROR"):
        sys.exit("IP query failed")
    print(os.environ.get("TEST_IP_ATTACHMENT", ""))
    sys.exit(0)
if args[:2] == ["-n", "tourist"]:
    args = args[2:]
if args and args[0].startswith("--request-timeout="):
    args = args[1:]
if args[:2] == ["set", "image"]:
    sys.exit(subprocess.call([os.environ["TEST_KUBECTL"], *args]))
command, target = args[:2]
if (command, target) == ("get", "service"):
    print(os.environ.get("TEST_ENVOY_SERVICE", ""), end="")
    sys.exit(0)
if command == "delete":
    sys.exit(0)
if command == "create":
    if os.environ.get("TEST_CREATE_ERROR"):
        sys.exit("Job creation unavailable")
    raw = sys.stdin.read()
    if raw.startswith("{"):
        job = json.loads(raw)
    else:
        name = re.search(r"^  name: (support-[\w-]+)$", raw, re.M)[1]
        image = re.search(r"^ *image: (\S+)$", raw, re.M)[1]
        job = {"metadata": {"name": name}, "spec": {"template": {"spec": {"containers": [{"image": image}]}}}}
    name = job["metadata"]["name"]
    path = root / name
    if path.exists():
        sys.exit("AlreadyExists: " + name)
    job["metadata"]["uid"] = "uid-" + name
    job["status"] = {"conditions": [{"type": "Failed" if name.startswith(os.environ.get("TEST_FAIL_STAGE", "-"))
        else "Complete", "status": "True"}]}
    if job["status"]["conditions"][0]["type"] == "Failed" and os.environ.get("TEST_UNSTARTED"):
        job["metadata"]["testNoLog"] = True
    path.write_text(json.dumps(job))
    if os.environ.get("TEST_INTERRUPT_AFTER_CREATE"):
        os.kill(os.getppid(), signal.SIGKILL)
    print("job.batch/" + name + " created")
    sys.exit(0)
if (command, target) == ("get", "pods"):
    if os.environ.get("TEST_STATUS_ERROR"):
        sys.exit("Pod status access failed")
    uid = args[args.index("-l") + 1].split("=")[1]
    if os.environ.get("TEST_NO_PODS"):
        print(json.dumps({"items": []}))
        sys.exit(0)
    suffix = os.environ.get("TEST_POD_SUFFIX", "")
    pod = {"metadata": {"name": "retained-pod" + suffix, "uid": uid + suffix + "-pod",
                       "ownerReferences": [{"kind": "Job", "uid": uid, "controller": True}]},
           "status": {"phase": "Failed", "containerStatuses": [{"name": "support", "restartCount": 0,
              "state": {"waiting": {"reason": "ImagePullBackOff"}}, "lastState": {}}]}}
    candidates = (json.loads(path.read_text()) for path in root.glob("support-*"))
    job = next(job for job in candidates if job["metadata"]["uid"] == uid)
    if not job["metadata"].get("testNoLog") or os.environ.get("TEST_STARTED"):
        pod["status"]["containerStatuses"][0]["containerID"] = "containerd://captured"
    print(json.dumps({"items": [pod]}))
    sys.exit(0)
if (command, target) == ("get", "events"):
    uid = args[args.index("--field-selector") + 1].split("=")[1]
    if uid == os.environ.get("TEST_INTERRUPT_UID"):
        os.kill(os.getppid(), signal.SIGKILL)
        sys.exit(0)
    if (os.environ.get("TEST_EVENT_ERROR") or uid == os.environ.get("TEST_EVENT_ERROR_UID")
            or (uid.endswith("-pod") and os.environ.get("TEST_POD_EVENT_ERROR"))):
        sys.exit("events access failed")
    source = "TEST_POD_EVENTS" if uid.endswith("-pod") else "TEST_JOB_EVENTS"
    default = [{"reason": os.environ.get("TEST_EVENT_REASON", "Failed")}]
    events = json.loads(os.environ[source]) if source in os.environ else default
    if uid == os.environ.get("TEST_STARTED_POD_UID"):
        events = [{"reason": "Started", "message": "Started container support"}]
    for event in events:
        event.setdefault("involvedObject", {}).setdefault("uid", uid)
    print(json.dumps({"items": events}))
    sys.exit(0)
if command == "get":
    path = root / args[2]
    if path.exists():
        print(path.read_text())
    sys.exit(0)
if command == "logs":
    if os.environ.get("TEST_LOG_ERROR"):
        sys.exit("log access failed")
    job = json.loads((root / target.removeprefix("job/")).read_text())
    if job["metadata"].get("testNoLog"):
        sys.exit("container has not started")
    print("preserved output for " + target)
    sys.exit(0)
if command == "wait":
    job = json.loads((root / args[2].split("/")[-1]).read_text())
    sys.exit(job["status"]["conditions"][0]["type"] != "Complete")
sys.exit("Unsupported " + repr(args))
'''


def runbook_block(marker):
    name = "support-deployment-reference.md" if marker.startswith("SUPPORT_") else "deploy.md"
    guide = (ROOT / "docs/guides" / name).read_text()
    return next(block for block in re.findall(r"^```(?:bash|sh)\n(.*?)^```", guide, re.M | re.S) if marker in block)


class RunbookTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        fake = self.root / "fake"
        fake.write_text(FAKE_COMMAND)
        fake.chmod(0o755)
        self.logs = self.root / "logs"
        for command in ("kubectl", "terraform", "az", "docker"):
            (self.root / command).symlink_to(fake)
        self.env = {**os.environ, "PATH": f"{self.root}:{os.environ['PATH']}", "TEST_STATE": str(self.root),
                    "TEST_KUBECTL": subprocess.check_output(["which", "kubectl"], text=True).strip(),
                    "SUPPORT_JOB_LOG_DIR": str(self.logs), "TOURIST_WORK_DIR": str(self.root)}

    def run_block(self, block, *, cwd=ROOT, **env):
        return subprocess.run(["bash", "-c", block], cwd=cwd, env={**self.env, **env},
                              capture_output=True, text=True, timeout=20)

    def support(self, sha, **env):
        return self.run_block(runbook_block("SUPPORT_IMAGE_SHA"), SUPPORT_IMAGE_SHA=sha, **env)

    def resume(self, sha, job, **env):
        return self.run_block(runbook_block("SUPPORT_UNSTARTED_JOB"), SUPPORT_IMAGE_SHA=sha,
                              SUPPORT_UNSTARTED_JOB=job, **env)

    def jobs(self):
        return {p.name: json.loads(p.read_text()) for p in self.root.glob("support-*")}

    def calls(self):
        return [json.loads(line) for line in (self.root / "calls").read_text().splitlines()]

    def test_release_rerun_then_new_release(self):
        first_run = self.support(SHA_A)
        self.assertEqual(first_run.returncode, 0, first_run.stderr)
        first = self.jobs()
        replay = self.support(SHA_A)
        self.assertEqual(replay.returncode, 0, replay.stderr)
        self.assertEqual(self.jobs(), first)
        new = self.support(SHA_B)
        self.assertEqual(new.returncode, 0, new.stderr)
        self.assertEqual(len(self.jobs()), 4)
        for name, job in self.jobs().items():
            sha = SHA_A if SHA_A in name else SHA_B
            self.assertEqual(job["spec"]["template"]["spec"]["containers"][0]["image"],
                             f"ghcr.io/lebind12/tourist-support:{sha}")

    def test_regulation_failure_retry_preserves_log_and_migration(self):
        failed = self.support(SHA_A, TEST_FAIL_STAGE="support-regulations")
        self.assertNotEqual(failed.returncode, 0)
        self.assertIn("Failed", failed.stderr)
        first = self.jobs()
        self.assertEqual(len(first), 2)
        self.assertEqual(len(list(self.logs.glob("support-regulations-*.log"))), 1)
        archived = next(self.logs.glob("support-regulations-*.log"))
        original_log = archived.read_bytes()
        self.assertIn(b"preserved output", original_log)
        resumed = self.support(SHA_A)
        self.assertEqual(resumed.returncode, 0, resumed.stderr)
        self.assertIn(f"support-regulations-{SHA_A}-2 Complete", resumed.stdout)
        self.assertEqual(len(self.jobs()), 3)
        self.assertEqual(self.jobs()[f"support-migrate-{SHA_A}-1"], first[f"support-migrate-{SHA_A}-1"])
        self.assertEqual(archived.read_bytes(), original_log)
        self.assertEqual(self.jobs()[f"support-regulations-{SHA_A}-2"]["spec"]["template"]["spec"]["containers"][0]["image"],
                         f"ghcr.io/lebind12/tourist-support:{SHA_A}")

    def test_migration_failure_blocks_regulations(self):
        failed = self.support(SHA_A, TEST_FAIL_STAGE="support-migrate")
        self.assertNotEqual(failed.returncode, 0)
        self.assertEqual(list(self.jobs()), [f"support-migrate-{SHA_A}-1"])
        resumed = self.support(SHA_A)
        self.assertEqual(resumed.returncode, 0, resumed.stderr)
        events = resumed.stdout
        self.assertLess(events.index(f"support-migrate-{SHA_A}-2 Complete"),
                        events.index(f"support-regulations-{SHA_A}-1 created"))

    def test_wrong_image_blocks_regulations(self):
        failed = self.support(SHA_A, TEST_FAIL_STAGE="support-regulations")
        self.assertNotEqual(failed.returncode, 0)
        migration = self.root / f"support-migrate-{SHA_A}-1"
        job = json.loads(migration.read_text())
        job["spec"]["template"]["spec"]["containers"][0]["image"] = f"ghcr.io/lebind12/tourist-support:{SHA_B}"
        migration.write_text(json.dumps(job))
        resumed = self.support(SHA_A)
        self.assertNotEqual(resumed.returncode, 0)
        self.assertIn("does not use", resumed.stderr)
        self.assertNotIn(f"support-regulations-{SHA_A}-2", self.jobs())

    def test_log_error_does_not_start_retry(self):
        result = self.support(SHA_A, TEST_FAIL_STAGE="support-regulations", TEST_LOG_ERROR="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(list(self.logs.iterdir()), [])
        replay = self.support(SHA_A, TEST_LOG_ERROR="1")
        self.assertNotEqual(replay.returncode, 0)
        self.assertEqual(len(self.jobs()), 2)
        explicit = self.resume(SHA_A, f"support-regulations-{SHA_A}-1", TEST_LOG_ERROR="1")
        self.assertNotEqual(explicit.returncode, 0)
        self.assertIn("never started", explicit.stderr)
        self.assertEqual(len(self.jobs()), 2)

    def test_unstarted_job_archives_evidence_and_resumes_only_that_stage(self):
        name = f"support-regulations-{SHA_A}-1"
        first = self.support(SHA_A, TEST_FAIL_STAGE="support-regulations", TEST_UNSTARTED="1")
        self.assertNotEqual(first.returncode, 0)
        self.assertNotEqual(self.support(SHA_A).returncode, 0)
        initial = self.jobs()
        self.assertEqual(len(initial), 2)
        resumed = self.resume(SHA_A, name, TEST_JOB_EVENTS=json.dumps([
            {"reason": "SuccessfulCreate", "message": "Created pod: retained-pod"},
        ]))
        self.assertEqual(resumed.returncode, 0, resumed.stderr)
        self.assertEqual(len(self.jobs()), 3)
        for job, resource in initial.items():
            self.assertEqual(self.jobs()[job], resource)
        evidence = json.loads(next(self.logs.glob(f"{name}-*.unstarted.json")).read_text())
        self.assertEqual(evidence["job"], initial[name])
        self.assertEqual(evidence["pods"][0]["status"]["containerStatuses"][0]["state"]["waiting"]["reason"],
                         "ImagePullBackOff")
        self.assertEqual(len(evidence["events"]), 2)
        self.assertEqual(self.support(SHA_A).returncode, 0)
        self.assertEqual(len(self.jobs()), 3)

    def test_unstarted_resume_rejects_conflicting_events_and_regular_rerun_stays_blocked(self):
        created = {"reason": "SuccessfulCreate", "message": "Created pod: retained-pod"}
        deleted = {"reason": "SuccessfulCreate", "message": "Created pod: deleted-pod"}
        scenarios = {
            "missing pod": {"TEST_NO_PODS": "1", "TEST_JOB_EVENTS": json.dumps([{"reason": "FailedCreate"}, created])},
            "missing earlier pod": {"TEST_JOB_EVENTS": json.dumps([created, deleted])},
            "started support": {"TEST_POD_EVENTS": json.dumps([
                {"reason": "Started", "message": "Started container support"},
            ])},
            "started support field path": {"TEST_POD_EVENTS": json.dumps([{
                "reason": "Started", "message": "Container started",
                "involvedObject": {"fieldPath": "spec.containers{support}"},
            }])},
        }
        for index, (scenario, env) in enumerate(scenarios.items(), start=1):
            with self.subTest(scenario=scenario):
                sha = f"{index:040x}"
                name = f"support-migrate-{sha}-1"
                logs = self.root / sha
                self.env["SUPPORT_JOB_LOG_DIR"] = str(logs)
                first = self.support(sha, TEST_FAIL_STAGE="support-migrate", TEST_UNSTARTED="1")
                self.assertNotEqual(first.returncode, 0)
                initial = self.jobs()
                result = self.resume(sha, name, **{"TEST_JOB_EVENTS": json.dumps([created]), **env})
                replay = self.support(sha)
                self.assertEqual(result.returncode, 1, result.stdout)
                self.assertIn("SuccessfulCreate" if "missing" in scenario else "Started", result.stderr)
                self.assertEqual(replay.returncode, 1, replay.stdout)
                self.assertEqual(self.jobs(), initial)
                self.assertEqual(list(logs.glob("*.unstarted.json")), [])

    def test_regular_rerun_rechecks_existing_unstarted_archive(self):
        name = f"support-migrate-{SHA_A}-1"
        first = self.support(SHA_A, TEST_FAIL_STAGE="support-migrate", TEST_UNSTARTED="1")
        self.assertNotEqual(first.returncode, 0)
        initial = self.jobs()
        job = initial[name]
        uid = job["metadata"]["uid"]
        path = self.logs / f"{name}-{uid}.unstarted.json"
        failed_create = {"reason": "FailedCreate", "involvedObject": {"uid": uid}}
        created = {"reason": "SuccessfulCreate", "message": "Created pod: deleted-pod",
                   "involvedObject": {"uid": uid}}
        pod = {"metadata": {"name": "retained-pod", "uid": uid + "-pod",
                            "ownerReferences": [{"kind": "Job", "uid": uid, "controller": True}]},
               "status": {"phase": "Failed", "containerStatuses": [{
                   "name": "support", "restartCount": 0, "state": {"waiting": {"reason": "ImagePullBackOff"}},
               }]}}
        started = {"reason": "Started", "message": "Started container support",
                   "involvedObject": {"uid": uid + "-pod"}}
        for pods, events in (([], [failed_create, created]), ([pod], [started])):
            with self.subTest(events=events):
                path.write_text(json.dumps({"job": job, "pods": pods, "events": events}))
                archived = path.read_bytes()
                replay = self.support(SHA_A)
                self.assertEqual(replay.returncode, 1, replay.stdout)
                self.assertIn("Cannot use archived pre-start evidence", replay.stderr)
                self.assertEqual(self.jobs(), initial)
                self.assertEqual(path.read_bytes(), archived)

        path.write_text(json.dumps({"job": job, "pods": [], "events": [failed_create]}))
        archived = path.read_bytes()
        for error in ("TEST_STATUS_ERROR", "TEST_EVENT_ERROR"):
            with self.subTest(error=error):
                before = len(self.calls())
                replay = self.support(SHA_A, **{error: "1"})
                self.assertEqual(replay.returncode, 1, replay.stdout)
                self.assertFalse(any("create" in call for call in self.calls()[before:]))
                self.assertEqual(self.jobs(), initial)
                self.assertEqual(path.read_bytes(), archived)
                self.assertEqual(list(self.logs.glob("*.unstarted.conflict.json")), [])
                observed = list(self.logs.glob("*.unstarted.pods.json"))
                if error == "TEST_STATUS_ERROR":
                    self.assertEqual(observed, [])
                else:
                    history, = observed
                    self.assertEqual(json.loads(history.read_text()), [uid + "-pod"])
        # A valid archive remains usable when the original FailedCreate event has expired.
        replay = self.support(SHA_A, TEST_NO_PODS="1")
        self.assertEqual(replay.returncode, 0, replay.stderr)
        self.assertIn(f"support-migrate-{SHA_A}-2 Complete", replay.stdout)
        self.assertEqual(path.read_bytes(), archived)

    def test_new_event_conflict_revokes_unstarted_archive_after_create_failure(self):
        no_pods = {"TEST_NO_PODS": "1", "TEST_EVENT_REASON": "FailedCreate"}
        started = json.dumps([{"reason": "Started", "message": "Started container support"}])
        scenarios = (
            ("SuccessfulCreate", no_pods, {**no_pods, "TEST_JOB_EVENTS": json.dumps([
                {"reason": "FailedCreate"},
                {"reason": "SuccessfulCreate", "message": "Created pod: deleted-pod"},
            ])}),
            ("Started", {}, {"TEST_POD_EVENTS": started}),
            ("Started after Pod removal", {}, {**no_pods, "TEST_POD_EVENTS": started}),
            ("SuccessfulCreate before a Pod event lookup fails", {}, {
                "TEST_POD_EVENT_ERROR": "1",
                "TEST_JOB_EVENTS": json.dumps([
                    {"reason": "SuccessfulCreate", "message": "Created pod: deleted-pod"},
                ]),
            }),
        )
        for index, (scenario, clean, conflicting) in enumerate(scenarios):
            for explicit in (False, True):
                with self.subTest(scenario=scenario, explicit=explicit):
                    sha = f"{100 + 2 * index + explicit:040x}"
                    name = f"support-migrate-{sha}-1"
                    logs = self.root / sha
                    self.env["SUPPORT_JOB_LOG_DIR"] = str(logs)
                    first = self.support(sha, TEST_FAIL_STAGE="support-migrate", TEST_UNSTARTED="1")
                    self.assertEqual(first.returncode, 1, first.stdout)
                    initial = self.jobs()
                    interrupted = self.resume(sha, name, **clean, TEST_CREATE_ERROR="1")
                    self.assertEqual(interrupted.returncode, 1, interrupted.stdout)
                    self.assertIn("Job creation unavailable", interrupted.stderr)
                    self.assertEqual(self.jobs(), initial)
                    path, = logs.glob("*.unstarted.json")
                    archived = path.read_bytes()

                    before = len(self.calls())
                    result = (self.resume(sha, name, **conflicting) if explicit
                              else self.support(sha, **conflicting))
                    reason = scenario.split()[0]
                    self.assertEqual(result.returncode, 1, result.stdout)
                    self.assertIn(reason, result.stderr)
                    self.assertFalse(any("create" in call for call in self.calls()[before:]))
                    self.assertEqual(self.jobs(), initial)
                    self.assertEqual(path.read_bytes(), archived)
                    evidence, = logs.glob("*.unstarted.conflict.json")
                    recorded = evidence.read_bytes()
                    self.assertIn(reason, {event["reason"] for event in json.loads(recorded)["events"]})

                    before = len(self.calls())
                    for retry in (self.support(sha, **conflicting), self.support(sha, **clean),
                                  self.resume(sha, name, **clean)):
                        with self.subTest(step="retry after revocation"):
                            self.assertEqual(retry.returncode, 1, retry.stdout)
                            self.assertIn("approval revoked", retry.stderr)
                    self.assertFalse(any("create" in call for call in self.calls()[before:]))
                    self.assertEqual(self.jobs(), initial)
                    self.assertEqual(path.read_bytes(), archived)
                    self.assertEqual(evidence.read_bytes(), recorded)

    def test_regular_retry_recovers_from_create_failure_with_unstarted_archive(self):
        name = f"support-migrate-{SHA_A}-1"
        first = self.support(SHA_A, TEST_FAIL_STAGE="support-migrate", TEST_UNSTARTED="1")
        self.assertEqual(first.returncode, 1, first.stdout)
        interrupted = self.resume(SHA_A, name, TEST_NO_PODS="1", TEST_EVENT_REASON="FailedCreate",
                                  TEST_CREATE_ERROR="1")
        self.assertEqual(interrupted.returncode, 1, interrupted.stdout)
        self.assertIn("Job creation unavailable", interrupted.stderr)
        path, = self.logs.glob("*.unstarted.json")
        archived = path.read_bytes()
        self.assertEqual(list(self.jobs()), [name])

        second_failure = self.support(SHA_A, TEST_CREATE_ERROR="1")
        self.assertIn("Job creation unavailable", second_failure.stderr)
        replay = self.support(SHA_A, TEST_NO_PODS="1")
        self.assertEqual(replay.returncode, 0, replay.stderr)
        self.assertEqual(set(self.jobs()), {
            name, f"support-migrate-{SHA_A}-2", f"support-regulations-{SHA_A}-1",
        })
        self.assertEqual(path.read_bytes(), archived)

    def test_reruns_keep_every_observed_pod_uid_after_creation_failure_and_interruption(self):
        for explicit, sha in ((False, SHA_A), (True, SHA_B)):
            with self.subTest(explicit=explicit):
                name = f"support-migrate-{sha}-1"
                logs = self.root / sha
                self.env["SUPPORT_JOB_LOG_DIR"] = str(logs)
                first = self.support(sha, TEST_FAIL_STAGE="support-migrate", TEST_UNSTARTED="1")
                self.assertEqual(first.returncode, 1, first.stdout)
                initial = self.jobs()
                uid = initial[name]["metadata"]["uid"]
                approved = self.resume(sha, name, TEST_NO_PODS="1", TEST_EVENT_REASON="FailedCreate",
                                       TEST_CREATE_ERROR="1")
                self.assertIn("Job creation unavailable", approved.stderr)
                archive, = logs.glob("*.unstarted.json")
                original = archive.read_bytes()

                before = len(self.calls())
                create_failed = self.support(sha, TEST_CREATE_ERROR="1", TEST_JOB_EVENTS=json.dumps([
                    {"reason": "SuccessfulCreate", "message": "Created pod: retained-pod"},
                ]))
                self.assertIn("Job creation unavailable", create_failed.stderr)
                self.assertTrue(any(f"involvedObject.uid={uid}-pod" in call for call in self.calls()[before:]))

                access_failed = self.resume(sha, name, TEST_POD_SUFFIX="-second",
                                            TEST_EVENT_ERROR_UID=f"{uid}-second-pod")
                self.assertEqual(access_failed.returncode, 1, access_failed.stdout)
                self.assertIn("events access failed", access_failed.stderr)
                interrupted = self.support(sha, TEST_POD_SUFFIX="-third", TEST_INTERRUPT_UID=uid)
                self.assertIn(interrupted.returncode, (-signal.SIGKILL, 128 + signal.SIGKILL), interrupted.stderr)
                self.assertEqual(self.jobs(), initial)

                before = len(self.calls())
                started_uid = f"{uid}-third-pod" if explicit else f"{uid}-pod"
                env = {"TEST_NO_PODS": "1", "TEST_JOB_EVENTS": "[]", "TEST_STARTED_POD_UID": started_uid}
                if explicit:
                    env["TEST_EVENT_ERROR_UID"] = f"{uid}-second-pod"
                result = self.resume(sha, name, **env) if explicit else self.support(sha, **env)
                self.assertEqual(result.returncode, 1, result.stdout)
                self.assertIn("Started", result.stderr)
                calls = self.calls()[before:]
                for suffix in ("", "-second", "-third"):
                    self.assertTrue(any(f"involvedObject.uid={uid}{suffix}-pod" in call for call in calls))
                self.assertFalse(any("create" in call for call in calls))
                conflict, = logs.glob("*.unstarted.conflict.json")
                recorded = conflict.read_bytes()
                self.assertIn(started_uid, recorded.decode())

                before = len(self.calls())
                for retry in (self.support(sha, TEST_NO_PODS="1"), self.resume(sha, name, TEST_NO_PODS="1")):
                    self.assertEqual(retry.returncode, 1, retry.stdout)
                    self.assertIn("approval revoked", retry.stderr)
                self.assertFalse(any("create" in call for call in self.calls()[before:]))
                self.assertEqual(self.jobs(), initial)
                self.assertEqual(archive.read_bytes(), original)
                self.assertEqual(conflict.read_bytes(), recorded)

    def test_explicit_resume_rejects_access_errors_and_started_containers(self):
        name = f"support-regulations-{SHA_A}-1"
        first = self.support(SHA_A, TEST_FAIL_STAGE="support-regulations", TEST_UNSTARTED="1")
        self.assertNotEqual(first.returncode, 0)
        for env in ({"TEST_STATUS_ERROR": "1"}, {"TEST_EVENT_ERROR": "1"}, {"TEST_STARTED": "1"}):
            with self.subTest(env=env):
                result = self.resume(SHA_A, name, TEST_LOG_ERROR="1", **env)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(len(self.jobs()), 2)
                self.assertEqual(list(self.logs.glob("*.unstarted.json")), [])
                self.assertEqual(len(list(self.logs.glob("*.unstarted.conflict.json"))), int("TEST_STARTED" in env))

    def interrupt_before(self, event, target):
        injection = self.root / "inject"
        injection.mkdir(exist_ok=True)
        (injection / "sitecustomize.py").write_text("""
import os
import signal
import sys

def interrupt(event, args):
    target = os.environ["TEST_INTERRUPT_TARGET"]
    if event != os.environ["TEST_INTERRUPT_EVENT"]:
        return
    if ((event == "os.rename" and os.fsdecode(args[1]).endswith(target))
            or (event == "subprocess.Popen" and isinstance(args[1], list) and target in args[1])):
        os.kill(os.getpid(), signal.SIGKILL)

sys.addaudithook(interrupt)
""")
        return {"PYTHONPATH": str(injection), "TEST_INTERRUPT_EVENT": event, "TEST_INTERRUPT_TARGET": target}

    def resolve_observation(self, sha, name, evidence, **env):
        return self.run_block(runbook_block("SUPPORT_RECOVERY_EVIDENCE"), SUPPORT_IMAGE_SHA=sha,
                              SUPPORT_UNSTARTED_JOB=name, SUPPORT_RECOVERY_EVIDENCE=str(evidence), **env)

    def approve_without_creating(self, sha):
        name = f"support-migrate-{sha}-1"
        first = self.support(sha, TEST_FAIL_STAGE="support-migrate", TEST_UNSTARTED="1")
        self.assertEqual(first.returncode, 1, first.stdout)
        approved = self.resume(sha, name, TEST_NO_PODS="1", TEST_EVENT_REASON="FailedCreate",
                               TEST_CREATE_ERROR="1")
        self.assertIn("Job creation unavailable", approved.stderr)
        return name, self.jobs()[name]["metadata"]["uid"]

    def fail_filesystem_operation(self, path, *events):
        injection = self.root / "inject"
        injection.mkdir(exist_ok=True)
        (injection / "sitecustomize.py").write_text("""
import errno
import os
import sys

def fail(event, args):
    if event in os.environ["TEST_FS_EVENTS"].split(","):
        path = args[1] if event == "os.rename" else args[0]
        if not isinstance(path, int) and os.path.normpath(os.fsdecode(path)) == os.environ["TEST_FS_PATH"]:
            raise OSError(errno.EIO, "simulated filesystem error")

sys.addaudithook(fail)
""")
        return {"PYTHONPATH": str(injection), "TEST_FS_EVENTS": ",".join(events), "TEST_FS_PATH": str(path)}

    def test_unreadable_log_directory_blocks_create_when_failed_job_disappears(self):
        for sha, permission_denied in ((SHA_A, False), (SHA_B, True)):
            with self.subTest(permission_denied=permission_denied):
                if permission_denied and os.geteuid() == 0:
                    self.skipTest("Directory read permission requires a non-root process")
                logs = self.root / sha
                self.env["SUPPORT_JOB_LOG_DIR"] = str(logs)
                name, uid = self.approve_without_creating(sha)
                interrupted = self.support(sha, TEST_INTERRUPT_UID=uid)
                self.assertIn(interrupted.returncode, (-signal.SIGKILL, 128 + signal.SIGKILL))
                marker, = logs.glob("*.unstarted.pending")
                original = marker.read_bytes()
                (self.root / name).unlink()

                before = len(self.calls())
                control = self.support(sha)
                self.assertEqual(control.returncode, 1, control.stdout)
                self.assertIn("Interrupted pre-start observation", control.stderr)
                self.assertFalse(any("create" in call for call in self.calls()[before:]))
                if permission_denied:
                    logs.chmod(0o300)
                    try:
                        result = self.support(sha)
                    finally:
                        logs.chmod(0o700)
                    self.assertIn("Permission denied", result.stderr)
                else:
                    result = self.support(sha, **self.fail_filesystem_operation(logs, "os.listdir", "os.scandir"))
                    self.assertIn("simulated filesystem error", result.stderr)
                self.assertEqual(result.returncode, 1, result.stdout)
                self.assertFalse(any("create" in call for call in self.calls()[before:]))
                self.assertEqual(marker.read_bytes(), original)

    def test_failed_conflict_publish_preserves_started_evidence_and_blocks_all_commands(self):
        name, uid = self.approve_without_creating(SHA_A)
        approval, = self.logs.glob("*.unstarted.json")
        original = approval.read_bytes()
        conflict = approval.with_suffix(".conflict.json")
        before = len(self.calls())
        failed = self.support(SHA_A, TEST_STARTED_POD_UID=f"{uid}-pod",
                              **self.fail_filesystem_operation(conflict, "os.rename"))
        self.assertEqual(failed.returncode, 1, failed.stdout)
        self.assertIn("simulated filesystem error", failed.stderr)
        self.assertFalse(conflict.exists())
        marker, = self.logs.glob("*.unstarted.pending")
        pending = marker.read_bytes()
        drafts = list(self.logs.glob(f".archive-{conflict.name}-*"))
        with self.subTest(step="preserve the Started event"):
            self.assertEqual(len(drafts), 1)
            records = json.loads(drafts[0].read_bytes())
            self.assertIn({"reason": "Started", "message": "Started container support",
                           "involvedObject": {"uid": f"{uid}-pod"}}, records["events"])
        recorded = [draft.read_bytes() for draft in drafts]
        note = self.root / "operator-evidence.txt"
        note.write_text(f"Job UID: {uid}\nVerified independent execution history.\n")
        expired = {"TEST_NO_PODS": "1", "TEST_JOB_EVENTS": "[]", "TEST_POD_EVENTS": "[]"}
        for replay in (self.support(SHA_A, **expired), self.resume(SHA_A, name, **expired),
                       self.resolve_observation(SHA_A, name, note, **expired)):
            with self.subTest(step="retry after the event expires", args=replay.args):
                self.assertEqual(replay.returncode, 1, replay.stdout)
                self.assertIn("interrupted conflict recording", replay.stderr)
        self.assertFalse(any("create" in call for call in self.calls()[before:]))
        self.assertEqual(list(self.logs.glob("*.unstarted.recovery-*.json")), [])
        self.assertEqual(marker.read_bytes(), pending)
        self.assertEqual(approval.read_bytes(), original)
        self.assertEqual([draft.read_bytes() for draft in drafts], recorded)

    def test_conflict_fsync_error_blocks_all_commands_even_if_unsynced_evidence_is_lost(self):
        name, uid = self.approve_without_creating(SHA_A)
        approval, = self.logs.glob("*.unstarted.json")
        original = approval.read_bytes()
        injection = self.root / "inject"
        injection.mkdir()
        (injection / "sitecustomize.py").write_text("""
import errno
import json
import os
from pathlib import Path

fsync = os.fsync

def fail(fd):
    logs = Path(os.environ["SUPPORT_JOB_LOG_DIR"])
    for draft in logs.glob(".archive-*.unstarted.conflict.json-*"):
        if os.path.samestat(draft.stat(), os.fstat(fd)):
            capture = Path(os.environ["TEST_STATE"]) / "captured-conflict"
            payload = draft.read_bytes()
            assert any(event.get("message") == "Started container support"
                       for event in json.loads(payload)["events"])
            capture.write_bytes(payload)
            raise OSError(errno.EIO, "conflict file fsync EIO")
    fsync(fd)

os.fsync = fail
""")
        before = len(self.calls())
        failed = self.support(SHA_A, TEST_STARTED_POD_UID=f"{uid}-pod", PYTHONPATH=str(injection))
        self.assertEqual(failed.returncode, 1, failed.stdout)
        self.assertIn("conflict file fsync EIO", failed.stderr)
        captured = (self.root / "captured-conflict").read_bytes()
        self.assertIn(b"Started container support", captured)
        marker, = self.logs.glob(f"{name}-{uid}.unstarted.pending")
        pending = marker.read_bytes()
        drafts = list(self.logs.glob(".archive-*.unstarted.conflict.json-*"))
        with self.subTest(step="retain available evidence"):
            self.assertEqual([draft.read_bytes() for draft in drafts], [captured])
        for draft in drafts:
            draft.unlink()
        self.assertEqual(list(self.logs.glob("*conflict*")), [])

        note = self.root / "operator-evidence.txt"
        note.write_text(f"Job UID: {uid}\nVerified independent execution history.\n")
        expired = {"TEST_NO_PODS": "1", "TEST_JOB_EVENTS": "[]", "TEST_POD_EVENTS": "[]"}
        commands = (
            self.support(SHA_A, **expired),
            self.resume(SHA_A, name, **expired),
            self.resolve_observation(SHA_A, name, note, **expired),
            self.support(SHA_A, **expired),
        )
        self.assertEqual([result.returncode for result in commands], [1, 1, 1, 1])
        self.assertFalse(any("create" in call for call in self.calls()[before:]))
        self.assertEqual(list(self.logs.glob("*.unstarted.recovery-*.json")), [])
        self.assertEqual(marker.read_bytes(), pending)
        self.assertEqual(approval.read_bytes(), original)

    def test_visible_observation_marker_must_sync_before_reobserving(self):
        name, uid = self.approve_without_creating(SHA_A)
        self.assertIn("Job creation unavailable", self.support(SHA_A, TEST_CREATE_ERROR="1").stderr)
        approval, = self.logs.glob("*.unstarted.json")
        original = approval.read_bytes()
        injection = self.root / "inject"
        injection.mkdir()
        (injection / "sitecustomize.py").write_text("""
import errno
import os
import stat
import sys
from pathlib import Path

logs = Path(os.environ["SUPPORT_JOB_LOG_DIR"])
trace = Path(os.environ["TEST_STATE"]) / "sync-trace"
sync = os.fsync

def record(value):
    with trace.open("a") as output:
        print(value, file=output)

def fsync(fd):
    if stat.S_ISDIR(os.fstat(fd).st_mode) and any(logs.glob("*.unstarted.observing")):
        if os.environ.get("TEST_DIRECTORY_EIO"):
            record("directory fsync EIO")
            raise OSError(errno.EIO, "observation directory fsync EIO")
        sync(fd)
        record("directory fsync succeeded")
        return
    sync(fd)

def audit(event, args):
    if event == "subprocess.Popen" and "pods" in args[1]:
        record("Pod lookup")
    if event == "tempfile.mkstemp" and ".unstarted.conflict.json-" in os.fsdecode(args[0]):
        raise OSError(errno.EIO, "conflict file creation EIO")

os.fsync = fsync
sys.addaudithook(audit)
""")
        trace = self.root / "sync-trace"
        note = self.root / "operator-evidence.txt"
        note.write_text(f"Job UID: {uid}\nVerified independent execution history.\n")
        started = {"PYTHONPATH": str(injection), "TEST_STARTED_POD_UID": f"{uid}-pod"}
        commands = (partial(self.support, SHA_A), partial(self.resume, SHA_A, name),
                    partial(self.resolve_observation, SHA_A, name, note))

        def require_no_observation(command, **env):
            trace.write_text("")
            before = len(self.calls())
            result = command(**env, TEST_DIRECTORY_EIO="1")
            calls = self.calls()[before:]
            self.assertEqual(result.returncode, 1, result.stdout)
            self.assertFalse(any(key in call for key in ("pods", "events", "create") for call in calls), calls)
            self.assertIn("observation directory fsync EIO", result.stderr)
            self.assertEqual(trace.read_text().splitlines(), ["directory fsync EIO"])

        require_no_observation(commands[0], **started)
        guard, = self.logs.glob("*.unstarted.observing")
        pending, = self.logs.glob("*.unstarted.pending")
        original_pending = pending.read_bytes()
        for command in commands:
            with self.subTest(command=command.func.__name__):
                require_no_observation(command, **started)

        guard.unlink()
        expired = {"TEST_NO_PODS": "1", "TEST_JOB_EVENTS": "[]", "TEST_POD_EVENTS": "[]"}
        require_no_observation(commands[2], PYTHONPATH=str(injection), **expired)
        self.assertTrue(guard.exists())
        self.assertEqual(list(self.logs.glob("*.unstarted.recovery-*.json")), [])

        trace.write_text("")
        before = len(self.calls())
        result = commands[0](**started)
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertIn("conflict file creation EIO", result.stderr)
        self.assertEqual(trace.read_text().splitlines(), ["directory fsync succeeded", "Pod lookup"])
        self.assertEqual(list(self.logs.glob("*conflict*")), [])
        for command in (*commands, commands[0]):
            result = command(**expired)
            self.assertEqual(result.returncode, 1, result.stdout)
            self.assertIn("Earlier observations may not have been recorded", result.stderr)
        self.assertFalse(any("create" in call for call in self.calls()[before:]))
        self.assertTrue(guard.exists())
        self.assertEqual(pending.read_bytes(), original_pending)
        self.assertEqual(approval.read_bytes(), original)
        self.assertEqual(list(self.logs.glob("*.unstarted.recovery-*.json")), [])

    def test_interrupted_observation_blocks_both_entry_points_and_only_allows_safe_resolution(self):
        boundaries = ("before observing publish", "before UID publish", "after UID publish", "before conflict publish")
        for index, boundary in enumerate(boundaries):
            for explicit in (False, True):
                with self.subTest(boundary=boundary, explicit=explicit):
                    sha = f"{200 + 2 * index + explicit:040x}"
                    logs = self.root / sha
                    self.env["SUPPORT_JOB_LOG_DIR"] = str(logs)
                    name, uid = self.approve_without_creating(sha)
                    initial = self.jobs()
                    approval, = logs.glob("*.unstarted.json")
                    approved = approval.read_bytes()
                    if boundary == "before observing publish":
                        trigger = self.interrupt_before("os.rename", ".unstarted.observing")
                    elif boundary == "before UID publish":
                        trigger = self.interrupt_before("os.rename", ".unstarted.pods.json")
                    elif boundary == "after UID publish":
                        trigger = {"TEST_INTERRUPT_UID": uid}
                    else:
                        trigger = {**self.interrupt_before("os.rename", ".unstarted.conflict.json"),
                                   "TEST_STARTED_POD_UID": f"{uid}-new-pod"}
                    run = partial(self.resume, sha, name) if explicit else partial(self.support, sha)
                    before = len(self.calls())
                    interrupted = run(TEST_POD_SUFFIX="-new", **trigger)
                    self.assertIn(interrupted.returncode, (-signal.SIGKILL, 128 + signal.SIGKILL))
                    if boundary == "before observing publish":
                        self.assertFalse(any("pods" in call for call in self.calls()[before:]))
                    elif boundary == "before UID publish":
                        self.assertEqual(list(logs.glob("*.unstarted.pods.json")), [])
                        self.assertTrue(any(f"{uid}-new-pod" in p.read_text() for p in logs.glob(".archive-*")))
                    else:
                        history, = logs.glob("*.unstarted.pods.json")
                        self.assertIn(f"{uid}-new-pod", json.loads(history.read_text()))

                    for replay in (self.support(sha, TEST_NO_PODS="1"),
                                   self.resume(sha, name, TEST_NO_PODS="1")):
                        self.assertEqual(replay.returncode, 1, replay.stdout)
                        self.assertIn("Interrupted pre-start observation", replay.stderr)
                    self.assertFalse(any("create" in call for call in self.calls()[before:]))
                    self.assertEqual(self.jobs(), initial)
                    self.assertEqual(approval.read_bytes(), approved)
                    if boundary == "before UID publish":
                        job_file = self.root / name
                        job_file.unlink()
                        try:
                            replay = self.support(sha, TEST_NO_PODS="1")
                            self.assertEqual(replay.returncode, 1, replay.stdout)
                            self.assertIn("Interrupted pre-start observation", replay.stderr)
                            self.assertFalse(any("create" in call for call in self.calls()[before:]))
                        finally:
                            job_file.write_text(json.dumps(initial[name]))
                    note = self.root / "operator-evidence.txt"
                    if boundary == "before conflict publish":
                        note.write_text(f"Job UID: {uid}\nVerified independent execution history.\n")
                        draft, = logs.glob(".archive-*.unstarted.conflict.json-*")
                        recorded = draft.read_bytes()
                        self.assertIn(f"{uid}-new-pod", recorded.decode())
                        resolved = self.resolve_observation(sha, name, note)
                        self.assertEqual(resolved.returncode, 1)
                        self.assertIn("interrupted conflict recording", resolved.stderr)
                        self.assertEqual(draft.read_bytes(), recorded)
                        self.assertFalse(any("create" in call for call in self.calls()[before:]))
                        continue
                    if boundary in ("before UID publish", "after UID publish"):
                        note.write_text(f"Job UID: {uid}\nVerified independent execution history.\n")
                        resolved = self.resolve_observation(sha, name, note, TEST_NO_PODS="1")
                        self.assertEqual(resolved.returncode, 1, resolved.stdout)
                        self.assertIn("Earlier observations may not have been recorded", resolved.stderr)
                        self.assertEqual(list(logs.glob("*.unstarted.recovery-*.json")), [])
                        self.assertFalse(any("create" in call for call in self.calls()[before:]))
                        continue

                    note.write_text("Job UID: another-job\nVerified independent execution history.\n")
                    self.assertEqual(self.resolve_observation(sha, name, note).returncode, 1)
                    self.assertIn("Interrupted pre-start observation", run(TEST_NO_PODS="1").stderr)
                    note.write_text(f"Job UID: {uid}\nVerified independent execution history.\n")
                    resolved = self.resolve_observation(sha, name, note)
                    self.assertEqual(resolved.returncode, 0, resolved.stderr)
                    receipt, = logs.glob("*.unstarted.recovery-*.json")
                    self.assertEqual(json.loads(receipt.read_text())["evidence"], note.read_text())
                    self.assertFalse(any("create" in call for call in self.calls()[before:]))
                    resumed = run(TEST_NO_PODS="1")
                    self.assertEqual(resumed.returncode, 0, resumed.stderr)
                    self.assertIn(f"support-migrate-{sha}-2 Complete", resumed.stdout)
                    self.assertEqual(approval.read_bytes(), approved)

    def test_recovery_rechecks_events_and_preserves_a_conflicting_first_observation(self):
        name = f"support-migrate-{SHA_A}-1"
        first = self.support(SHA_A, TEST_FAIL_STAGE="support-migrate", TEST_UNSTARTED="1")
        self.assertEqual(first.returncode, 1, first.stdout)
        initial = self.jobs()
        uid = initial[name]["metadata"]["uid"]
        interrupted = self.resume(SHA_A, name, TEST_INTERRUPT_UID=uid)
        self.assertIn(interrupted.returncode, (-signal.SIGKILL, 128 + signal.SIGKILL))
        before = len(self.calls())
        for replay in (self.support(SHA_A, TEST_NO_PODS="1"),
                       self.resume(SHA_A, name, TEST_NO_PODS="1", TEST_EVENT_REASON="FailedCreate")):
            self.assertEqual(replay.returncode, 1, replay.stdout)
            self.assertIn("Interrupted pre-start observation", replay.stderr)

        note = self.root / "operator-evidence.txt"
        note.write_text(f"Job UID: {uid}\nVerified independent execution history.\n")
        resolved = self.run_block(runbook_block("SUPPORT_RECOVERY_EVIDENCE"), SUPPORT_IMAGE_SHA=SHA_A,
                                  SUPPORT_UNSTARTED_JOB=name, SUPPORT_RECOVERY_EVIDENCE=str(note),
                                  TEST_NO_PODS="1", TEST_STARTED_POD_UID=f"{uid}-pod")
        self.assertEqual(resolved.returncode, 1)
        self.assertIn("Started", resolved.stderr)
        conflict, = self.logs.glob("*.unstarted.conflict.json")
        recorded = conflict.read_bytes()
        self.assertIn(f"{uid}-pod", recorded.decode())
        resolved_again = self.resolve_observation(SHA_A, name, note)
        self.assertEqual(resolved_again.returncode, 1)
        self.assertIn("approval revoked", resolved_again.stderr)
        self.assertFalse(any("create" in call for call in self.calls()[before:]))
        self.assertEqual(conflict.read_bytes(), recorded)
        self.assertEqual(list(self.logs.glob("*.unstarted.json")), [])
        self.assertEqual(list(self.logs.glob("*.unstarted.recovery-*.json")), [])
        self.assertEqual(self.jobs(), initial)

    def test_process_interruption_at_create_boundary_resumes_the_same_attempt(self):
        for index, after_create in enumerate((False, True)):
            for explicit in (False, True):
                with self.subTest(after_create=after_create, explicit=explicit):
                    sha = f"{300 + 2 * index + explicit:040x}"
                    self.env["SUPPORT_JOB_LOG_DIR"] = str(self.root / sha)
                    name, _ = self.approve_without_creating(sha)
                    trigger = ({"TEST_INTERRUPT_AFTER_CREATE": "1"} if after_create
                               else self.interrupt_before("subprocess.Popen", "create"))
                    before = len(self.calls())
                    interrupted = (self.resume(sha, name, TEST_NO_PODS="1", **trigger) if explicit
                                   else self.support(sha, TEST_NO_PODS="1", **trigger))
                    self.assertIn(interrupted.returncode, (-signal.SIGKILL, 128 + signal.SIGKILL))
                    self.assertEqual(sum("create" in call for call in self.calls()[before:]), int(after_create))
                    if explicit:
                        retry = self.resume(sha, name, TEST_NO_PODS="1")
                        self.assertEqual(retry.returncode, int(after_create))
                        if after_create:
                            self.assertIn("no unused next attempt", retry.stderr)
                        self.assertEqual(sum("create" in call for call in self.calls()[before:]), 1)
                    recovered = self.support(sha, TEST_NO_PODS="1")
                    self.assertEqual(recovered.returncode, 0, recovered.stderr)
                    self.assertEqual(sum("create" in call for call in self.calls()[before:]), 2)
                    self.assertIn(f"support-migrate-{sha}-2 Complete", recovered.stdout)
                    self.assertNotIn(f"support-migrate-{sha}-3", self.jobs())

    def test_no_pods_requires_failed_create_event_and_migration_retry_is_isolated(self):
        name = f"support-migrate-{SHA_A}-1"
        first = self.support(SHA_A, TEST_FAIL_STAGE="support-migrate", TEST_UNSTARTED="1")
        self.assertNotEqual(first.returncode, 0)
        ambiguous = self.resume(SHA_A, name, TEST_NO_PODS="1")
        self.assertNotEqual(ambiguous.returncode, 0)
        self.assertEqual(list(self.logs.iterdir()), [])
        self.assertEqual(list(self.jobs()), [name])
        failed_create = self.resume(SHA_A, name, TEST_NO_PODS="1", TEST_EVENT_REASON="FailedCreate")
        self.assertEqual(failed_create.returncode, 0, failed_create.stderr)
        evidence = json.loads(next(self.logs.glob("*.unstarted.json")).read_text())
        self.assertEqual(evidence["pods"], [])
        self.assertEqual(evidence["events"][0]["reason"], "FailedCreate")
        self.assertEqual(set(self.jobs()), {name, f"support-migrate-{SHA_A}-2"})
        self.assertEqual(self.support(SHA_A).returncode, 0)
        self.assertIn(f"support-regulations-{SHA_A}-1", self.jobs())

    def test_release_smoke_checks_the_pulled_amd64_digest(self):
        directory = self.root / "deploy/k8s"
        directory.mkdir(parents=True)
        (directory / "test-crowd-volume.sh").symlink_to(self.root / "fake")
        evidence = self.root / "digest"
        block = runbook_block("CROWD_IMAGE_EVIDENCE")
        bad = self.run_block(block, cwd=self.root, RELEASE_SHA=SHA_A, CROWD_IMAGE_EVIDENCE=str(evidence),
                             TEST_IMAGE_METADATA="linux/arm64 " + SHA_A)
        self.assertNotEqual(bad.returncode, 0)
        self.assertFalse(evidence.exists())
        self.assertNotIn("test-crowd-volume.sh", (self.root / "calls").read_text())
        good = self.run_block(block, cwd=self.root, RELEASE_SHA=SHA_A, CROWD_IMAGE_EVIDENCE=str(evidence))
        self.assertEqual(good.returncode, 0, good.stderr)
        image = "ghcr.io/lebind12/tourist-crowd@sha256:" + "f" * 64
        self.assertEqual(evidence.read_text(), f"{SHA_A} {image}\n")
        calls = [json.loads(line) for line in (self.root / "calls").read_text().splitlines()]
        self.assertEqual(calls[-1], ["test-crowd-volume.sh", image])

    def test_destroy_preflight_only_plans_if_ip_detached(self):
        block = runbook_block("az network public-ip show")
        for env in ({"TEST_IP_ERROR": "1"}, {"TEST_IP_ATTACHMENT": "ip-config"},
                    {"TEST_ENVOY_SERVICE": "service/envoy"}):
            with self.subTest(env=env):
                (self.root / "calls").unlink(missing_ok=True)
                result = self.run_block(block, **env)
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn('"plan"', (self.root / "calls").read_text())
        (self.root / "calls").unlink()
        result = self.run_block(block)
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = (self.root / "calls").read_text()
        self.assertIn('"plan", "-destroy"', calls)
        self.assertNotIn('"apply"', calls)


if __name__ == "__main__":
    unittest.main(verbosity=2)
