import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


LOCAL_DIR = Path(__file__).resolve().parent
MOCK_AUTH = "t11-mock-credential"


class ObservabilityLaunchersTest(unittest.TestCase):
    def setUp(self):
        fixture = tempfile.TemporaryDirectory()
        self.addCleanup(fixture.cleanup)
        self.root = Path(fixture.name)
        self.local = self.root / "deploy/local"
        self.local.mkdir(parents=True)
        for name in ("otel-compose.sh", "otel-app-env.sh", "run-python.sh"):
            shutil.copy2(LOCAL_DIR / name, self.local)
        for app in ("support", "collector"):
            (self.root / app).mkdir()
        self.bin = self.root / "bin"
        self.bin.mkdir()
        self.calls = self.root / "calls"
        root_env = self.root / ".env"
        root_env.write_text(
            "OTEL_EXPORTER_OTLP_ENDPOINT=https://otlp.example.invalid\n"
            "OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf\n"
            f"OTEL_EXPORTER_OTLP_HEADERS=Authorization=Basic%20{MOCK_AUTH}\n"
        )
        self.env = {
            "PATH": f"{self.bin}:{os.defpath}",
            "TOURIST_ROOT_ENV_FILE": str(root_env),
            "TEST_CALLS": str(self.calls),
        }
        self.stub(
            "docker",
            """printf '%s\\n' "$@" > "$TEST_CALLS"
printf '%s\\n' "$TOURIST_OTEL_AUTHORIZATION" >> "$TEST_CALLS"
if [[ ${TEST_COMPOSE_EXIT:-0} != 0 ]]; then
    printf 'error: %s\\n' "$TOURIST_OTEL_AUTHORIZATION" >&2
    exit "$TEST_COMPOSE_EXIT"
fi
if [[ ${6:-} != config || ${7:-} != --quiet ]]; then
    printf 'result: %s\\n' "$TOURIST_OTEL_AUTHORIZATION"
fi
""",
        )
        self.stub(
            "uv",
            """printf '%s\\n' "$@" > "$TEST_CALLS"
printf '%s\\n' "$PWD" "$OTEL_SERVICE_NAME" "$OTEL_EXPORTER_OTLP_ENDPOINT" >> "$TEST_CALLS"
""",
        )

    def stub(self, name, body):
        path = self.bin / name
        path.write_text("#!/bin/bash\nset -eu\n" + body)
        path.chmod(0o755)

    def launch(self, script, *args):
        return subprocess.run(
            [str(self.local / script), *args],
            cwd=self.root,
            env=self.env,
            capture_output=True,
            text=True,
            check=False,
        )

    def assert_credentials_hidden(self, result):
        self.assertNotIn(MOCK_AUTH, result.stdout + result.stderr)

    def compose_call(self):
        return self.calls.read_text().splitlines()[5:]

    def test_config_uses_quiet_mode(self):
        for args in [("config",), ("config", "--quiet")]:
            with self.subTest(args=args):
                result = self.launch("otel-compose.sh", *args)
                self.assert_credentials_hidden(result)
                self.assertEqual(result.returncode, 0)
                self.assertEqual(
                    self.compose_call(), ["config", "--quiet", f"Basic {MOCK_AUTH}"]
                )

    def test_compose_rejects_other_commands_and_arguments(self):
        for args in [
            (),
            ("config", "--environment"),
            ("up", "-d"),
            ("up", "-d", "otel-collector", "postgres"),
        ]:
            with self.subTest(args=args):
                result = self.launch("otel-compose.sh", *args)
                self.assertEqual(result.returncode, 2)
                self.assertFalse(self.calls.exists())
                self.assert_credentials_hidden(result)

    def test_up_targets_only_the_collector(self):
        result = self.launch("otel-compose.sh", "up", "-d", "otel-collector")
        self.assert_credentials_hidden(result)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(
            self.compose_call(), ["up", "-d", "otel-collector", f"Basic {MOCK_AUTH}"]
        )

    def test_compose_failure_reports_status_without_credentials(self):
        self.env["TEST_COMPOSE_EXIT"] = "17"
        for args in [("config",), ("up", "-d", "otel-collector")]:
            with self.subTest(args=args):
                result = self.launch("otel-compose.sh", *args)
                self.assert_credentials_hidden(result)
                self.assertEqual(result.returncode, 17)
                self.assertTrue(result.stderr)

    def python_call(self, app, *args, endpoint="http://127.0.0.1:4318"):
        result = self.launch("run-python.sh", app, *args)
        self.assertEqual(result.returncode, 0, result.stderr)
        call = self.calls.read_text().splitlines()
        self.assertEqual(Path(call[-3]).resolve(), (self.root / app).resolve())
        self.assertEqual(call[-2:], [app, endpoint])
        return call[call.index("opentelemetry-instrument") + 1 : -3]

    def test_support_uses_port_from_local_env(self):
        (self.local / ".env").write_text(
            "TOURIST_SUPPORT_PORT=18090\nTOURIST_OTEL_HTTP_PORT=14318\n"
        )
        command = self.python_call("support", "--reload", endpoint="http://127.0.0.1:14318")
        self.assertEqual(
            command, ["uvicorn", "tourist_support.app:app", "--port", "18090", "--reload"]
        )

    def test_support_uses_default_port_without_local_env(self):
        self.assertEqual(
            self.python_call("support"),
            ["uvicorn", "tourist_support.app:app", "--port", "8090"],
        )

    def test_collector_forwards_arguments(self):
        self.assertEqual(self.python_call("collector", "--help"), ["tourist-collector", "--help"])


if __name__ == "__main__":
    unittest.main()
