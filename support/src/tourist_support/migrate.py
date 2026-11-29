import asyncio
import os

from .storage import RegulationStore


async def migrate() -> None:
    async with RegulationStore(os.getenv("SUPPORT_MIGRATION_DATABASE_URL")) as store:
        await store.migrate()


if __name__ == "__main__":
    asyncio.run(migrate())
    print("Support migrations applied.")
