import os
from dataclasses import dataclass, field

import psycopg
from psycopg import sql

from ..config import PROJECT

SCHEMAS = ("member", "lodging", "transport")
SOURCE_KEY = ("source", "source_id")


@dataclass(frozen=True)
class DbSettings:
    host: str
    port: int
    database: str
    passwords: dict[str, str] = field(repr=False)
    role_suffix: str = ""

    @classmethod
    def load(cls) -> "DbSettings":
        path = PROJECT.parent / "deploy/local/.env"
        values = {}
        if path.is_file():
            for line in path.read_text(encoding="utf-8").splitlines():
                key, separator, value = line.strip().partition("=")
                if separator and not key.startswith("#"):
                    values[key.strip()] = value.strip()
        values.update(os.environ)
        return cls(
            values.get("TOURIST_PG_HOST", "localhost"), int(values.get("TOURIST_PG_PORT", "5432")),
            values.get("TOURIST_PG_DATABASE", "tourist"),
            {schema: values.get(f"{schema.upper()}_APP_PASSWORD", "") for schema in SCHEMAS},
            role_suffix=values.get("TOURIST_DB_ROLE_SUFFIX", ""),
        )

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
                               user=user, password=password, connect_timeout=10)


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
