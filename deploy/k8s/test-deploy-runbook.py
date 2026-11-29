import json
import os
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SHA_A, SHA_B = "a" * 40, "b" * 40
FAKE_COMMAND = r'''#!/usr/bin/env python3
import json
import os
import subprocess
import re
import sys
from pathlib import Path

tool = Path(sys.argv[0]).name
args = sys.argv[1:]
root = Path(os.environ["TEST_STATE"])
with (root / "calls").open("a") as handle:
    handle.write(json.dumps([tool, *args]) + "\n")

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
    path.write_text(json.dumps(job))
    print("job.batch/" + name + " created")
    sys.exit(0)
if command == "get":
    path = root / args[2]
    if path.exists():
        print(path.read_text())
    sys.exit(0)
if command == "logs":
    if os.environ.get("TEST_LOG_ERROR"):
        sys.exit("log access failed")
    print("preserved output for " + target)
    sys.exit(0)
if command == "wait":
    job = json.loads((root / args[2].split("/")[-1]).read_text())
    sys.exit(job["status"]["conditions"][0]["type"] != "Complete")
sys.exit("Unsupported " + repr(args))
'''


def runbook_block(marker):
    guide = (ROOT / "docs/guides/deploy.md").read_text()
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
        for command in ("kubectl", "terraform", "az"):
            (self.root / command).symlink_to(fake)
        self.env = {**os.environ, "PATH": f"{self.root}:{os.environ['PATH']}", "TEST_STATE": str(self.root),
                    "TEST_KUBECTL": subprocess.check_output(["which", "kubectl"], text=True).strip(),
                    "SUPPORT_JOB_LOG_DIR": str(self.logs), "TOURIST_WORK_DIR": str(self.root)}

    def run_block(self, block, **env):
        return subprocess.run(["bash", "-c", block], cwd=ROOT, env={**self.env, **env},
                              capture_output=True, text=True, timeout=20)

    def support(self, sha, **env):
        return self.run_block(runbook_block("SUPPORT_IMAGE_SHA"), SUPPORT_IMAGE_SHA=sha, **env)

    def jobs(self):
        return {p.name: json.loads(p.read_text()) for p in self.root.glob("support-*")}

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
