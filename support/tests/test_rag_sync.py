import asyncio

import asyncpg
import pytest
from test_rag_index import (
    RecordingEmbedder,
    commit,
    database_url,
    git,
    repo,
    snapshot,
    write,
)

from tourist_support.rag.index import refresh_index

__all__ = ["database_url", "repo"]


def test_retry_of_failed_push_indexes_latest_remote_snapshot(
    repo, database_url, tmp_path
):
    write(repo, "changed.md", "initial text")
    write(repo, "removed.md", "obsolete text")
    write(repo, "untouched.md", "unchanged text")
    original = commit(repo)
    remote = tmp_path / "remote.git"
    git(tmp_path, "clone", "-q", "--bare", str(repo), str(remote))
    git(repo, "remote", "add", "origin", str(remote))

    async def run():
        await refresh_index(repo, original, database_url, RecordingEmbedder())
        connection = await asyncpg.connect(database_url)
        try:
            initial = await snapshot(connection)
            write(repo, "changed.md", "change from failed push")
            failed = commit(repo)
            git(repo, "push", "-q", "origin", "main")
            checkout = tmp_path / "event-checkout"
            git(tmp_path, "clone", "-q", str(remote), str(checkout))
            git(checkout, "checkout", "-q", "--detach", failed)

            async def sync_event(embed):
                return await refresh_index(
                    checkout, "refs/heads/main", database_url, embed, remote="origin"
                )

            with pytest.raises(RuntimeError, match="Embedding unavailable"):
                await sync_event(RecordingEmbedder(fail_on="change from failed push"))
            assert await snapshot(connection) == initial

            write(repo, "added.md", "new document from latest push")
            (repo / "docs/adr/removed.md").unlink()
            latest = commit(repo)
            git(repo, "push", "-q", "origin", "main")

            retry = RecordingEmbedder()
            assert await sync_event(retry) == latest
            assert git(checkout, "rev-parse", "HEAD") == failed
            state, docs, chunks = await snapshot(connection)
            assert state["commit_sha"] == latest
            assert {row["path"]: row["text"] for row in chunks} == {
                "docs/adr/added.md": "new document from latest push",
                "docs/adr/changed.md": "change from failed push",
                "docs/adr/untouched.md": "unchanged text",
            }
            assert docs[-1] == initial[1][-1]
            assert sorted(call.splitlines()[0] for call in retry.calls) == [
                "change from failed push",
                "new document from latest push",
            ]
            no_op = RecordingEmbedder()
            assert await sync_event(no_op) == latest
            assert no_op.calls == []
        finally:
            await connection.close()

    asyncio.run(run())
