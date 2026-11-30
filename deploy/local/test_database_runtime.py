import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


LOCAL = Path(__file__).resolve().parent


class DatabaseRuntimeTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.local = self.root / "deploy/local"
        self.local.mkdir(parents=True)
        for name in ("run-java.sh", "otel-app-env.sh", "runtime-db.sh"):
            if (LOCAL / name).exists():
                shutil.copy2(LOCAL / name, self.local)
        (self.root / "backend/booking-app").mkdir(parents=True)
        self.stub(self.local / "fetch-otel-javaagent.sh", "echo /tmp/stub-agent.jar")
        self.stub(self.root / "backend/gradlew", ":")
        (self.root / "jdk/bin").mkdir(parents=True)
        self.stub(self.root / "jdk/bin/java", """printf '%s\n' "$SPRING_DATASOURCE_URL" "$SPRING_DATASOURCE_USERNAME"
printf '%s\n' "${TOURIST_MIGRATION_URL-unset}" "${TOURIST_MIGRATOR_PASSWORD-unset}"
printf '%s\n' "$@"
""")
        self.env_file = self.root / "booking-db.env"
        self.env_file.write_text(
            "SPRING_DATASOURCE_URL=jdbc:postgresql://fixture.pooler.supabase.com:5432/postgres"
            "?sslmode=verify-full&sslrootcert=/run/ca/supabase/ca.crt\n"
            "SPRING_DATASOURCE_USERNAME=booking_app.fixture\n"
            "BOOKING_APP_PASSWORD=fixture-booking\n"
            "TOURIST_MIGRATION_URL=discard\n"
            "TOURIST_MIGRATOR_PASSWORD=fixture-migrator\n"
        )
        self.env_file.chmod(0o600)
        (self.root / "supabase-ca.crt").touch()

    def stub(self, path, body):
        path.write_text("#!/bin/bash\n" + body + "\n")
        path.chmod(0o755)

    def launch(self):
        return subprocess.run(
            [str(self.local / "run-java.sh"), "booking-app"],
            env={
                "PATH": os.defpath,
                "JAVA_HOME": str(self.root / "jdk"),
                "TOURIST_RUNTIME_DIR": str(self.root),
                "TOURIST_MIGRATION_URL": "inherited",
                "TOURIST_MIGRATOR_PASSWORD": "inherited",
            },
            capture_output=True,
            text=True,
        )

    def test_booking_uses_only_the_runtime_role_and_local_ca(self):
        result = self.launch()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"sslmode=verify-full&sslrootcert={self.root}/supabase-ca.crt", result.stdout)
        self.assertIn("booking_app.fixture\nunset\nunset\n", result.stdout)
        self.assertIn("--spring.profiles.active=local-readonly", result.stdout)

    def test_booking_stops_before_java_if_runtime_file_is_missing(self):
        self.env_file.unlink()
        result = self.launch()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("booking-db.env", result.stderr)
        self.assertFalse(result.stdout)


if __name__ == "__main__":
    unittest.main()
