import json
import subprocess
from pathlib import Path
from uuid import uuid4

import psycopg
import pytest

REPO = Path(__file__).resolve().parents[2]
SCHEMAS = ("member", "lodging", "transport")
IMAGE = "pgvector/pgvector:0.8.7-pg17"


@pytest.fixture(scope="session")
def postgres_port(tmp_path_factory):
    name = f"tourist-collector-test-{uuid4().hex[:10]}"
    environment = {
        "POSTGRES_DB": "tourist", "POSTGRES_PASSWORD": "test-postgres",
        "TOURIST_MIGRATOR_PASSWORD": "test-migrator", "BOOKING_APP_PASSWORD": "test-booking",
        **{f"{schema.upper()}_APP_PASSWORD": f"test-{schema}" for schema in (*SCHEMAS, "support")},
    }
    init = REPO / "deploy/local/initdb/01-roles.sql"
    compose_file = tmp_path_factory.mktemp("tourist-postgres") / "compose.json"
    compose_file.write_text(json.dumps({"services": {"postgres": {
        "image": IMAGE, "environment": environment, "ports": ["127.0.0.1::5432"],
        "volumes": [f"{init}:/docker-entrypoint-initdb.d/01-roles.sql:ro"],
        "healthcheck": {
            "test": ["CMD", "pg_isready", "-h", "127.0.0.1", "-U", "postgres", "-d", "tourist"],
            "interval": "250ms", "timeout": "2s", "retries": 80,
        },
    }}}))
    compose = ["docker", "compose", "--project-name", name, "--file", str(compose_file)]
    try:
        subprocess.run([*compose, "up", "--detach", "--wait"], check=True, capture_output=True, timeout=60)
        address = subprocess.check_output([*compose, "port", "postgres", "5432"], text=True)
        port = int(address.strip().rsplit(":", 1)[1])
        with psycopg.connect(host="127.0.0.1", port=port, dbname="tourist",
                             user="tourist_migrator", password="test-migrator",
                             connect_timeout=5) as conn:
            for schema in SCHEMAS:
                directory = REPO / f"backend/{schema}/src/main/resources/db/migration/{schema}"
                for file in sorted(directory.glob("V*.sql"), key=lambda path: int(path.name[1:].split("__", 1)[0])):
                    conn.execute(file.read_text())
        yield port
    finally:
        subprocess.run([*compose, "down", "--volumes"], check=True, capture_output=True, timeout=30)


@pytest.fixture
def db_settings(postgres_port):
    from tourist_collector.load.db import DbSettings

    with psycopg.connect(host="127.0.0.1", port=postgres_port, dbname="tourist",
                         user="tourist_migrator", password="test-migrator") as conn:
        conn.execute("""TRUNCATE member.attraction, member.festival, member.region_code,
                     lodging.lodging, transport.station, transport.seat_layout RESTART IDENTITY CASCADE""")
    return DbSettings("127.0.0.1", postgres_port, "tourist",
                      {schema: f"test-{schema}" for schema in SCHEMAS})
