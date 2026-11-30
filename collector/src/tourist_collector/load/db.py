import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path

import psycopg
from psycopg import sql

SCHEMAS = ("member", "lodging", "transport")
SOURCE_KEY = ("source", "source_id")


@dataclass(frozen=True)
class DbSettings:
    host: str
    port: int
    database: str
    passwords: dict[str, str] = field(repr=False)
    role_suffix: str = ""
    sslmode: str = "disable"
    sslrootcert: str | None = None

    @classmethod
    def load(cls) -> "DbSettings":
        if "TOURIST_PG_HOST" in os.environ:
            return cls.from_environment(os.environ)
        directory = Path(os.getenv("TOURIST_RUNTIME_DIR", Path.home() / ".local/share/tourist/release-cloud-rollout"))
        return cls.from_file(directory / "collector-publish.env")

    @classmethod
    def from_file(cls, path: Path) -> "DbSettings":
        if not path.is_file() or path.stat().st_mode & 0o777 != 0o600:
            raise ValueError(f"Collector credentials require a permissions-600 file: {path}")
        values = dict(line.split("=", 1) for line in path.read_text().splitlines() if "=" in line)
        return cls.from_environment(values, require_supabase=True)

    @classmethod
    def from_environment(cls, values: Mapping[str, str], *, require_supabase: bool = False) -> "DbSettings":
        host = values.get("TOURIST_PG_HOST", "")
        port = values.get("TOURIST_PG_PORT", "")
        database = values.get("TOURIST_PG_DATABASE", "")
        suffix = values.get("TOURIST_DB_ROLE_SUFFIX", "")
        passwords = {schema: values.get(f"{schema.upper()}_APP_PASSWORD", "") for schema in SCHEMAS}
        if not (host and port.isdecimal() and database):
            raise ValueError("TOURIST_PG_HOST, TOURIST_PG_PORT and TOURIST_PG_DATABASE are required")
        if not require_supabase and host in {"localhost", "127.0.0.1", "::1"}:
            return cls(host, int(port), database, passwords, suffix)
        ca = values.get("PGSSLROOTCERT", "")
        if not (host.endswith(".pooler.supabase.com") and port == "5432" and database == "postgres"
                and suffix and all(passwords.values()) and values.get("PGSSLMODE") == "verify-full"
                and ca and Path(ca).is_file()):
            raise ValueError("Collector requires the Supabase session pooler, schema roles and verify-full with a CA")
        return cls(host, int(port), database, passwords, suffix, "verify-full", ca)

    @classmethod
    def for_test(cls) -> "DbSettings":
        port = os.getenv("TOURIST_TEST_PG_PORT", "")
        if not port.isdecimal():
            raise ValueError("TOURIST_TEST_PG_PORT is required for the isolated test database")
        passwords = {schema: os.getenv(f"TOURIST_TEST_{schema.upper()}_APP_PASSWORD", "") for schema in SCHEMAS}
        if not all(passwords.values()):
            raise ValueError("TOURIST_TEST_*_APP_PASSWORD values are required for the isolated test database")
        return cls("127.0.0.1", int(port), "tourist", passwords)

    def connect(self, schema: str) -> psycopg.Connection:
        if schema not in SCHEMAS:
            raise ValueError(f"Unknown schema: {schema}")
        password = self.passwords.get(schema)
        if not password:
            raise ValueError(f"{schema.upper()}_APP_PASSWORD is required")
        user = f"{schema}_app"
        if self.role_suffix:
            user += f".{self.role_suffix}"
        return psycopg.connect(host=self.host, port=self.port, dbname=self.database,
                               user=user, password=password, connect_timeout=10,
                               sslmode=self.sslmode, sslrootcert=self.sslrootcert)


def upsert(conn: psycopg.Connection, table: str, row: dict, key: tuple[str, ...]) -> None:
    fields = list(row)
    columns = sql.SQL(", ").join(map(sql.Identifier, fields))
    values = sql.SQL(", ").join(sql.Placeholder() for _ in fields)
    target = sql.SQL(", ").join(map(sql.Identifier, key))
    changed = [
        sql.SQL("{field} = EXCLUDED.{field}").format(field=sql.Identifier(field))
        for field in fields if field not in key
    ]
    action = sql.SQL("UPDATE SET ") + sql.SQL(", ").join(changed) if changed else sql.SQL("NOTHING")
    query = sql.SQL("INSERT INTO {} ({}) VALUES ({}) ON CONFLICT ({}) DO {}").format(
        sql.Identifier(*table.split(".")), columns, values, target, action,
    )
    conn.execute(query, tuple(row.values()))


def fields(row: dict, names: str) -> dict:
    return {name: row.get(name) for name in names.split()}
