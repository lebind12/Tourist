import asyncio
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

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

from tourist_support.project_rag import index
from tourist_support.project_rag.index import refresh_index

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


def test_stale_indexer_cannot_publish_new_runtime_and_fresh_checkout_recovers(
    repo, database_url, tmp_path
):
    index_path = Path("support/src/tourist_support/project_rag/index.py")
    runtime = Path(index.__file__).read_text()
    initial_version = index.SECTION_VERSION
    next_version = initial_version + 1000
    version_line = f"SECTION_VERSION = {initial_version}\n"
    assert version_line in runtime
    (repo / index_path).parent.mkdir(parents=True)
    (repo / index_path).write_text(runtime)
    git(repo, "add", "--", str(index_path))
    write(repo, "current.md", "old document")
    original = commit(repo)

    remote = tmp_path / "remote.git"
    git(tmp_path, "clone", "-q", "--bare", str(repo), str(remote))
    git(repo, "remote", "add", "origin", str(remote))
    stale_checkout = tmp_path / "stale-checkout"
    git(tmp_path, "clone", "-q", str(remote), str(stale_checkout))

    def load_indexer(checkout):
        spec = spec_from_file_location(
            "tourist_support.project_rag._test_checked_out_index", checkout / index_path
        )
        assert spec is not None and spec.loader is not None
        module = module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    async def run():
        local = load_indexer(stale_checkout)
        await local.refresh_index(
            stale_checkout, original, database_url, RecordingEmbedder()
        )
        connection = await asyncpg.connect(database_url)
        try:
            previous = await snapshot(connection)
            assert previous[0]["section_version"] == initial_version
            (repo / index_path).write_text(
                runtime.replace(version_line, f"SECTION_VERSION = {next_version}\n", 1)
            )
            git(repo, "add", "--", str(index_path))
            write(repo, "current.md", "new document")
            latest = commit(repo)
            git(repo, "push", "-q", "origin", "main")

            async def reject_stale_attempt():
                embed = RecordingEmbedder()
                with pytest.raises(RuntimeError, match="Index runtime changed"):
                    await local.refresh_index(
                        stale_checkout,
                        "refs/heads/main",
                        database_url,
                        embed,
                        remote="origin",
                        full=True,
                    )
                assert embed.calls == []

            await reject_stale_attempt()
            assert await snapshot(connection) == previous
            assert git(stale_checkout, "rev-parse", "HEAD") == original

            current_checkout = tmp_path / "current-checkout"
            git(
                tmp_path,
                "clone",
                "-q",
                "--branch",
                "main",
                str(remote),
                str(current_checkout),
            )
            current = load_indexer(current_checkout)
            assert (
                await current.refresh_index(
                    current_checkout,
                    "refs/heads/main",
                    database_url,
                    RecordingEmbedder(),
                    remote="origin",
                )
                == latest
            )
            published = await snapshot(connection)
            assert published[0]["commit_sha"] == latest
            assert published[0]["section_version"] == next_version
            assert [row["text"] for row in published[2]] == ["new document"]

            await reject_stale_attempt()
            assert await snapshot(connection) == published
        finally:
            await connection.close()

    asyncio.run(run())
