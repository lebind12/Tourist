import argparse
import asyncio
import os
import subprocess
from pathlib import Path
from uuid import uuid4

import asyncpg

from .documents import PUBLIC_KINDS, Document, _git, _public_path, read_documents
from .models import (
    EMBEDDING_DIMENSIONS,
    EMBEDDING_MODEL,
    INDEX_DATABASE_URL_ENV,
    Embedder,
    VertexEmbedder,
    VertexSettings,
    vector_literal,
)

# Bump when parsing, section IDs, or document embedding inputs change.
SECTION_VERSION = 2
EMBEDDING_CONTEXT_CHARS = 128
INDEX_RUNTIME_PATHS = (
    "support/pyproject.toml",
    "support/uv.lock",
    "support/sql/project_rag.sql",
    "support/src/tourist_support/__init__.py",
    "support/src/tourist_support/project_rag/__init__.py",
    "support/src/tourist_support/project_rag/documents.py",
    "support/src/tourist_support/project_rag/index.py",
    "support/src/tourist_support/project_rag/models.py",
)


class IndexRuntimeMismatch(RuntimeError):
    """The fetched commit needs a different indexer checkout."""


def _commit(repo: Path, ref: str) -> str:
    return (
        _git(repo, "rev-parse", "--verify", "--end-of-options", f"{ref}^{{commit}}")
        .decode()
        .strip()
    )


def _target(repo: Path, ref: str, remote: str | None) -> str:
    if remote is None:
        return _commit(repo, ref)
    if not ref.startswith("refs/heads/"):
        raise ValueError("--remote requires --ref refs/heads/<branch>.")
    _git(repo, "check-ref-format", ref)
    checkout = _commit(repo, "HEAD")
    temporary_ref = f"refs/project-rag/{uuid4().hex}"
    try:
        _git(
            repo,
            "fetch",
            "--quiet",
            "--no-tags",
            "--no-write-fetch-head",
            "--refmap=",
            "--",
            remote,
            f"{ref}:{temporary_ref}",
        )
        target = _commit(repo, temporary_ref)
        changed_runtime = (
            _git(
                repo,
                "diff",
                "--name-only",
                "--no-ext-diff",
                "--no-renames",
                checkout,
                target,
                "--",
                *INDEX_RUNTIME_PATHS,
            )
            .decode()
            .splitlines()
        )
        if changed_runtime:
            raise IndexRuntimeMismatch(
                f"Index runtime changed between checkout {checkout} and target {target} "
                f"({', '.join(changed_runtime)}). Start a new run from the current default branch."
            )
        return target
    finally:
        _git(repo, "update-ref", "-d", temporary_ref)


def _is_ancestor(repo: Path, ancestor: str, target: str) -> bool:
    exists = subprocess.run(
        [
            "git",
            "--no-replace-objects",
            "-C",
            str(repo),
            "cat-file",
            "-e",
            f"{ancestor}^{{commit}}",
        ],
        check=False,
        stderr=subprocess.DEVNULL,
    )
    if exists.returncode != 0:
        return False
    try:
        _git(repo, "merge-base", "--is-ancestor", ancestor, target)
    except subprocess.CalledProcessError as exc:
        if exc.returncode != 1:
            raise
        return False
    return True


def _tree(repo: Path, commit: str) -> dict[str, str]:
    directories = [f"docs/{kind}" for kind in PUBLIC_KINDS]
    entries = _git(repo, "ls-tree", "-rz", "--full-tree", commit, "--", *directories)
    files = {}
    for row in entries.split(b"\0"):
        if not row:
            continue
        metadata, raw_path = row.split(b"\t", 1)
        mode, object_type, blob = metadata.decode("ascii").split()
        path = raw_path.decode("utf-8", errors="surrogateescape")
        if (
            mode in {"100644", "100755"}
            and object_type == "blob"
            and _public_path(path)
        ):
            files[path] = blob
    return files


def _changes(
    repo: Path, previous: str | None, target: str
) -> tuple[bool, list[str], list[Document]]:
    full = previous is None or not _is_ancestor(repo, previous, target)
    current = _tree(repo, target)
    old = {} if full else _tree(repo, previous)
    changed = [path for path, blob in current.items() if old.get(path) != blob]
    removed = sorted(old.keys() - current.keys())
    return full, removed + changed, read_documents(repo, target, changed)


async def refresh_index(
    repo: Path,
    ref: str,
    database_url: str,
    embed: Embedder,
    *,
    model: str = EMBEDDING_MODEL,
    full: bool = False,
    remote: str | None = None,
) -> str:
    """Publish one Git snapshot and return its commit SHA."""
    connection = await asyncpg.connect(database_url)
    try:
        # A dedicated session keeps the lock across embedding calls and the write transaction.
        await connection.execute(
            "SELECT pg_advisory_lock(hashtext('tourist.project_rag.index'))"
        )
        target = await asyncio.to_thread(_target, repo, ref, remote)
        state = await connection.fetchrow(
            """SELECT commit_sha, embedding_model, embedding_dimensions, section_version
               FROM project_rag.index_state WHERE singleton"""
        )
        fingerprint = (model, EMBEDDING_DIMENSIONS, SECTION_VERSION)
        previous = None
        if (
            not full
            and state
            and (
                state["embedding_model"],
                state["embedding_dimensions"],
                state["section_version"],
            )
            == fingerprint
        ):
            previous = state["commit_sha"]
            if previous == target:
                return target

        rebuild, paths_to_delete, documents = await asyncio.to_thread(
            _changes, repo, previous, target
        )
        chunks = []
        for document in documents:
            if not document.sections:
                continue
            # Keep the cited text first so any provider truncation reaches the context last.
            texts = [
                f"{section.text}\n"
                f"{document.title[:EMBEDDING_CONTEXT_CHARS]}\n"
                f"{section.heading[:EMBEDDING_CONTEXT_CHARS]}"
                for section in document.sections
            ]
            vectors = await embed(texts, "document")
            for position, (section, values) in enumerate(
                zip(document.sections, vectors, strict=True)
            ):
                chunks.append(
                    (
                        document.path,
                        section.id,
                        position,
                        section.heading,
                        section.text,
                        vector_literal(values),
                    )
                )

        async with connection.transaction():
            if rebuild:
                await connection.execute("DELETE FROM project_rag.documents")
            elif paths_to_delete:
                await connection.execute(
                    "DELETE FROM project_rag.documents WHERE path = ANY($1::text[])",
                    paths_to_delete,
                )
            await connection.executemany(
                """INSERT INTO project_rag.documents (path, version, source_commit, title, kind, status)
                   VALUES ($1, $2, $3, $4, $5, $6)""",
                [
                    (d.path, d.version, d.source_commit, d.title, d.kind, d.status)
                    for d in documents
                ],
            )
            await connection.executemany(
                """INSERT INTO project_rag.chunks (path, section_id, position, heading, text, embedding)
                   VALUES ($1, $2, $3, $4, $5, $6::text::public.vector)""",
                chunks,
            )
            await connection.execute(
                """INSERT INTO project_rag.index_state
                       (commit_sha, embedding_model, embedding_dimensions, section_version)
                   VALUES ($1, $2, $3, $4)
                   ON CONFLICT (singleton) DO UPDATE SET
                       commit_sha = EXCLUDED.commit_sha,
                       embedding_model = EXCLUDED.embedding_model,
                       embedding_dimensions = EXCLUDED.embedding_dimensions,
                       section_version = EXCLUDED.section_version""",
                target,
                *fingerprint,
            )
        return target
    finally:
        await connection.close()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Index public project documents from a Git commit."
    )
    parser.add_argument("--repo", type=Path, required=True)
    parser.add_argument(
        "--ref",
        required=True,
        help="Local ref or SHA, or refs/heads/<branch> with --remote",
    )
    parser.add_argument(
        "--remote",
        help="Fetch the branch from this remote while holding the index lock",
    )
    parser.add_argument("--full", action="store_true")
    args = parser.parse_args()
    database_url = os.getenv(INDEX_DATABASE_URL_ENV)
    if not database_url:
        parser.error(f"Set {INDEX_DATABASE_URL_ENV} to the indexer's database URL.")
    try:
        settings = VertexSettings.from_env()
    except ValueError as exc:
        parser.error(str(exc))

    async def run() -> str:
        async with settings.client(settings.embedding_location) as client:
            embedder = VertexEmbedder(client, settings.embedding_model)
            return await refresh_index(
                args.repo,
                args.ref,
                database_url,
                embedder.embed,
                model=embedder.model,
                full=args.full,
                remote=args.remote,
            )

    try:
        commit = asyncio.run(run())
    except IndexRuntimeMismatch as exc:
        parser.exit(1, f"{exc}\n")
    print(f"Indexed project documents at {commit}")


if __name__ == "__main__":
    main()
