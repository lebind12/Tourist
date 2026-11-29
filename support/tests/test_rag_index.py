import asyncio
import os
import subprocess
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock
from urllib.parse import parse_qsl, urlencode, urlsplit
from uuid import uuid4

import asyncpg
import pytest
from google.genai.types import ContentEmbedding, EmbedContentResponse

from tourist_support.project_rag.index import refresh_index
from tourist_support.project_rag.models import EMBEDDING_DIMENSIONS, VertexEmbedder

SQL = Path(__file__).resolve().parents[1] / "sql/project_rag.sql"


def git(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), *args]).decode().strip()


def commit(repo):
    git(repo, "add", "--", "docs")
    git(repo, "commit", "-qm", "Snapshot")
    return git(repo, "rev-parse", "HEAD")


def write(repo, filename, body):
    path = repo / "docs/adr" / filename
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"# {filename}\n\n{body}\n")


@pytest.fixture
def repo(tmp_path):
    repo = tmp_path / "repo"
    repo.mkdir()
    git(repo, "init", "-q", "-b", "main")
    git(repo, "config", "user.name", "RAG Test")
    git(repo, "config", "user.email", "rag@example.test")
    return repo


@pytest.fixture
def database_url():
    admin_url = os.getenv("PROJECT_RAG_TEST_DATABASE_URL")
    if not admin_url:
        pytest.skip(
            "Set PROJECT_RAG_TEST_DATABASE_URL to an admin DSN for a local pgvector instance"
        )

    name = f"rag_test_{uuid4().hex}"
    url = urlsplit(admin_url)._replace(path=f"/{name}").geturl()

    async def execute(dsn, sql):
        connection = await asyncpg.connect(dsn)
        try:
            await connection.execute(sql)
        finally:
            await connection.close()

    asyncio.run(execute(admin_url, f"CREATE DATABASE {name}"))
    try:
        schema = SQL.read_text()
        asyncio.run(execute(url, schema))
        asyncio.run(execute(url, schema))
        yield url
    finally:
        asyncio.run(execute(admin_url, f"DROP DATABASE {name} WITH (FORCE)"))


class RecordingEmbedder:
    def __init__(self, *, fail_on=None):
        self.calls = []
        self.fail_on = fail_on

    async def __call__(self, texts, purpose):
        assert purpose == "document"
        self.calls.extend(texts)
        if self.fail_on and any(self.fail_on in text for text in texts):
            raise RuntimeError("Embedding unavailable")
        return [[1.0] + [0.0] * (EMBEDDING_DIMENSIONS - 1) for _ in texts]


async def snapshot(connection):
    state = await connection.fetchrow("SELECT * FROM project_rag.index_state")
    documents = await connection.fetch(
        "SELECT * FROM project_rag.documents ORDER BY path"
    )
    chunks = await connection.fetch(
        """SELECT path, section_id, position, heading, text, embedding::text
           FROM project_rag.chunks ORDER BY path, position"""
    )
    return state, documents, chunks


def test_indexes_only_changed_regular_public_paths(repo, database_url):
    for filename, body in [("a.md", "alpha"), ("b.md", "beta"), ("c.md", "gamma")]:
        write(repo, filename, body)
    private_dir = repo / "docs/conversations"
    private_dir.mkdir()
    (private_dir / "secret.md").write_text("Private transcript")
    original = commit(repo)

    async def run():
        embed = RecordingEmbedder()
        connection = await asyncpg.connect(database_url)
        try:
            await refresh_index(repo, original, database_url, embed)
            first_state, first_docs, first_chunks = await snapshot(connection)
            assert first_state["commit_sha"] == original
            assert [row["text"] for row in first_chunks] == ["alpha", "beta", "gamma"]
            assert len(embed.calls) == 3
            assert await connection.fetchval(
                "SELECT embedding <=> embedding FROM project_rag.chunks LIMIT 1"
            ) == pytest.approx(0)

            write(repo, "a.md", "updated")
            updated = commit(repo)
            write(repo, "a.md", "uncommitted")
            embed.calls.clear()
            await refresh_index(repo, updated, database_url, embed)
            _, docs, chunks = await snapshot(connection)
            assert len(embed.calls) == 1 and "updated" in embed.calls[0]
            assert docs[1:] == first_docs[1:]
            assert [row["text"] for row in chunks] == ["updated", "beta", "gamma"]

            (repo / "docs/adr/b.md").rename(repo / "docs/adr/moved.md")
            (repo / "docs/adr/c.md").unlink()
            (repo / "docs/adr/c.md").symlink_to("../conversations/secret.md")
            git(repo, "restore", "--", "docs/adr/a.md")
            moved = commit(repo)
            embed.calls.clear()
            await refresh_index(repo, "main", database_url, embed)
            assert len(embed.calls) == 1 and "beta" in embed.calls[0]
            state, docs, chunks = await snapshot(connection)
            assert state["commit_sha"] == moved
            assert [row["path"] for row in docs] == [
                "docs/adr/a.md",
                "docs/adr/moved.md",
            ]
            assert [row["text"] for row in chunks] == ["updated", "beta"]

            embed.calls.clear()
            await refresh_index(repo, moved, database_url, embed)
            assert await snapshot(connection) == (state, docs, chunks)
            git(repo, "commit", "--allow-empty", "-qm", "No document changes")
            await refresh_index(repo, "main", database_url, embed)
            newer_state, newer_docs, newer_chunks = await snapshot(connection)
            assert not embed.calls
            assert newer_state["commit_sha"] == git(repo, "rev-parse", "HEAD")
            assert (newer_docs, newer_chunks) == (docs, chunks)
        finally:
            await connection.close()

    asyncio.run(run())


def test_long_context_keeps_multilingual_section_first_and_source_complete(
    repo, database_url
):
    title = "프로젝트 문서 " + "旅" * 1_500 + " TITLE-END"
    heading = "예약과検索 " + "章" * 1_500 + " HEADING-END"
    body = ("예약🧑🏽‍💻 漢字 café العربية हिन्दी |" * 100)[:1196].rstrip() + " 끝"
    path = repo / "docs/adr" / "multilingual.md"
    path.parent.mkdir(parents=True)
    path.write_text(f"# {title}\n\n## {heading}\n\n{body}\n", encoding="utf-8")
    sha = commit(repo)

    async def run():
        embed = RecordingEmbedder()
        await refresh_index(repo, sha, database_url, embed)
        assert len(embed.calls) == 1
        text, title_context, heading_context = embed.calls[0].splitlines()
        assert text == body
        assert title_context.startswith("프로젝트 문서 ")
        assert heading_context.startswith("예약과検索 ")
        assert len(title_context) <= 128
        assert len(heading_context) <= 128

        connection = await asyncpg.connect(database_url)
        try:
            state, docs, chunks = await snapshot(connection)
            assert state["section_version"] == 2
            assert docs[0]["title"] == title
            assert chunks[0]["heading"] == heading
            assert chunks[0]["text"] == body

            await connection.execute(
                "UPDATE project_rag.index_state SET section_version = 1"
            )
            await refresh_index(repo, sha, database_url, embed)
            assert len(embed.calls) == 2
            assert await snapshot(connection) == (state, docs, chunks)
        finally:
            await connection.close()

    asyncio.run(run())


def test_failure_and_retry_keep_last_good_snapshot(repo, database_url):
    write(repo, "a.md", "alpha")
    write(repo, "b.md", "beta")
    original = commit(repo)
    write(repo, "a.md", "updated alpha")
    failed = commit(repo)
    write(repo, "b.md", "updated beta")
    latest = commit(repo)

    async def run():
        connection = await asyncpg.connect(database_url)
        try:
            await refresh_index(repo, original, database_url, RecordingEmbedder())
            previous = await snapshot(connection)

            for target, full, failure in [
                (failed, False, "updated"),
                (latest, True, "beta"),
            ]:
                embed = RecordingEmbedder(fail_on=failure)
                with pytest.raises(RuntimeError, match="Embedding unavailable"):
                    await refresh_index(repo, target, database_url, embed, full=full)
                assert await snapshot(connection) == previous

            # Force a DB error at the checkpoint, after old rows were replaced.
            await connection.execute(
                f"""ALTER TABLE project_rag.index_state
                    ADD CONSTRAINT reject_test_commit CHECK (commit_sha <> '{latest}')"""
            )
            with pytest.raises(asyncpg.CheckViolationError):
                await refresh_index(repo, latest, database_url, RecordingEmbedder())
            assert await snapshot(connection) == previous
            await connection.execute(
                "ALTER TABLE project_rag.index_state DROP CONSTRAINT reject_test_commit"
            )

            embed = RecordingEmbedder()
            await refresh_index(repo, latest, database_url, embed)
            state, _, chunks = await snapshot(connection)
            assert state["commit_sha"] == latest
            assert [row["text"] for row in chunks] == ["updated alpha", "updated beta"]
            assert len(embed.calls) == 2

            embed.calls.clear()
            await refresh_index(
                repo, latest, database_url, embed, model="replacement-model"
            )
            assert len(embed.calls) == 2
            assert (await snapshot(connection))[0][
                "embedding_model"
            ] == "replacement-model"

            # A local SHA may be deliberately selected even when it is not a descendant.
            embed.calls.clear()
            await refresh_index(
                repo, original, database_url, embed, model="replacement-model"
            )
            state, _, chunks = await snapshot(connection)
            assert state["commit_sha"] == original
            assert [row["text"] for row in chunks] == ["alpha", "beta"]
            assert len(embed.calls) == 2

            embed.calls.clear()
            await connection.execute(
                "UPDATE project_rag.index_state SET commit_sha = repeat('0', 40)"
            )
            await refresh_index(
                repo, latest, database_url, embed, model="replacement-model"
            )
            state, _, chunks = await snapshot(connection)
            assert state["commit_sha"] == latest
            assert [row["text"] for row in chunks] == ["updated alpha", "updated beta"]
            assert len(embed.calls) == 2
        finally:
            await connection.close()

    asyncio.run(run())


def test_waiting_remote_job_fetches_current_branch_after_lock(
    repo, database_url, tmp_path
):
    write(repo, "a.md", "alpha")
    original = commit(repo)
    source = tmp_path / "remote.git"
    git(tmp_path, "clone", "-q", "--bare", str(repo), str(source))
    checkout = tmp_path / "ci"
    git(tmp_path, "clone", "-q", str(source), str(checkout))
    write(repo, "a.md", "updated")
    second = commit(repo)

    async def run():
        embedding_started = asyncio.Event()
        release_embedding = asyncio.Event()
        first_embed = RecordingEmbedder()
        second_embed = RecordingEmbedder()

        async def paused_embed(texts, purpose):
            embedding_started.set()
            await release_embedding.wait()
            return await first_embed(texts, purpose)

        await refresh_index(repo, original, database_url, RecordingEmbedder())
        reader = await asyncpg.connect(database_url)
        try:
            async with asyncio.TaskGroup() as tasks:
                first = tasks.create_task(
                    refresh_index(repo, second, database_url, paused_embed)
                )
                await asyncio.wait_for(embedding_started.wait(), 5)
                waiting = tasks.create_task(
                    refresh_index(
                        checkout,
                        "refs/heads/main",
                        database_url,
                        second_embed,
                        remote="origin",
                    )
                )
                async with asyncio.timeout(5):
                    while not await reader.fetchval(
                        """SELECT EXISTS (
                               SELECT FROM pg_locks
                               WHERE locktype = 'advisory' AND NOT granted
                                 AND database = (SELECT oid FROM pg_database
                                                 WHERE datname = current_database())
                           )"""
                    ):
                        await asyncio.sleep(0.02)
                assert second_embed.calls == []
                async with reader.transaction(
                    isolation="repeatable_read", readonly=True
                ):
                    previous = await snapshot(reader)
                    assert previous[0]["commit_sha"] == original
                    write(repo, "b.md", "remote addition")
                    latest = commit(repo)
                    git(
                        source,
                        "fetch",
                        "-q",
                        str(repo),
                        "refs/heads/main:refs/heads/main",
                    )
                    release_embedding.set()
                    async with asyncio.timeout(5):
                        await first
                        await waiting
                    assert await snapshot(reader) == previous
        finally:
            await reader.close()

        reader = await asyncpg.connect(database_url)
        try:
            state, _, chunks = await snapshot(reader)
            assert state["commit_sha"] == latest
            assert [row["text"] for row in chunks] == ["updated", "remote addition"]
            assert (
                len(second_embed.calls) == 1
                and "remote addition" in second_embed.calls[0]
            )
            assert git(checkout, "rev-parse", "HEAD") == original
        finally:
            await reader.close()

    asyncio.run(run())


def test_schema_roles_allow_index_writes_and_web_reads(repo, database_url):
    write(repo, "guide.md", "guide")
    sha = commit(repo)
    parsed = urlsplit(database_url)
    index_query = urlencode(
        [
            *parse_qsl(parsed.query, keep_blank_values=True),
            ("role", "tourist_project_rag_index"),
        ]
    )
    index_url = parsed._replace(query=index_query).geturl()

    async def run():
        await refresh_index(repo, sha, index_url, RecordingEmbedder())
        await refresh_index(repo, sha, index_url, RecordingEmbedder(), full=True)
        connection = await asyncpg.connect(database_url)
        try:
            await connection.execute("SET ROLE tourist_project_rag_web")
            assert (await snapshot(connection))[2][0]["text"] == "guide"
            with pytest.raises(asyncpg.InsufficientPrivilegeError):
                await connection.execute("DELETE FROM project_rag.documents")

            await connection.execute("SET ROLE tourist_project_rag_index")
            await connection.execute("DELETE FROM project_rag.documents")
            with pytest.raises(asyncpg.InsufficientPrivilegeError):
                await connection.execute("CREATE TABLE project_rag.extra (id integer)")
            with pytest.raises(asyncpg.InsufficientPrivilegeError):
                await connection.execute(
                    "TRUNCATE project_rag.documents, project_rag.chunks"
                )
        finally:
            await connection.close()

    asyncio.run(run())


def test_vertex_embedder_uses_one_request_per_text_and_shared_vector_space():
    values = [1.0] * EMBEDDING_DIMENSIONS
    call = AsyncMock(
        return_value=EmbedContentResponse(
            embeddings=[ContentEmbedding(values=values)],
        )
    )
    client = SimpleNamespace(models=SimpleNamespace(embed_content=call))
    embedder = VertexEmbedder(client)

    async def run():
        assert await embedder.embed(["section A", "section B"], "document") == [
            values,
            values,
        ]
        assert await embedder.embed(["question"], "query") == [values]
        assert await embedder.embed([], "document") == []

    asyncio.run(run())
    requests = [call.kwargs for call in call.await_args_list]
    assert [request["contents"] for request in requests] == [
        "section A",
        "section B",
        "question",
    ]
    assert {request["model"] for request in requests} == {"gemini-embedding-001"}
    configs = [request["config"] for request in requests]
    assert [config.task_type for config in configs] == [
        "RETRIEVAL_DOCUMENT",
        "RETRIEVAL_DOCUMENT",
        "RETRIEVAL_QUERY",
    ]
    assert {config.output_dimensionality for config in configs} == {768}
    assert [config.auto_truncate for config in configs] == [True, True, False]
