import asyncio
import os

from .storage import MigrationError, RegulationStore

CONNECTION_ENV = ("PGHOST", "PGPORT", "PGDATABASE", "PGUSER")


async def migrate() -> None:
    dsn = os.getenv("SUPPORT_MIGRATION_DATABASE_URL", "").strip() or None
    missing = [key for key in CONNECTION_ENV if not os.getenv(key, "").strip()]
    if not dsn and missing:
        raise MigrationError(
            "Set SUPPORT_MIGRATION_DATABASE_URL or all PostgreSQL connection variables. Missing: " + ", ".join(missing)
        )
    async with RegulationStore(dsn) as store:
        await store.migrate(vector_schema=os.getenv("SUPPORT_VECTOR_SCHEMA", "extensions"))


if __name__ == "__main__":
    try:
        asyncio.run(migrate())
    except MigrationError as exc:
        raise SystemExit(str(exc)) from None
    print("Support migrations applied.")
