import re
import subprocess
from collections.abc import Iterator
from dataclasses import dataclass
from html import escape
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath

import yaml
from markdown_it import MarkdownIt
from markdown_it.token import Token

PUBLIC_KINDS = {
    "planning": "planning",
    "adr": "adr",
    "specs": "spec",
    "plans": "plan",
    "guides": "guide",
    "devlog": "devlog",
    "changes": "change",
    "experiments": "experiment",
    "troubleshooting": "troubleshooting",
}
SECTION_LIMIT = 1200
FRONT_MATTER = re.compile(
    r"\A---[ \t]*\n(.*?)^---[ \t]*(?:\n|\Z)",
    re.MULTILINE | re.DOTALL,
)
CONVERSATION_HEADING = re.compile(r"\d{4}-\d{2}-\d{2}-T\d{3,}")
MARKDOWN = MarkdownIt().enable("table").enable("strikethrough")


@dataclass(frozen=True)
class Section:
    id: str
    heading: str
    text: str


@dataclass(frozen=True)
class Document:
    path: str
    version: str
    source_commit: str
    title: str
    kind: str
    status: str
    sections: list[Section]


def _git(repo: Path, *args: str) -> bytes:
    return subprocess.check_output(
        ["git", "--no-replace-objects", "-C", str(repo), *args],
    )


def _public_path(path: str) -> bool:
    parts = path.split("/")
    return (
        len(parts) >= 3
        and parts[0] == "docs"
        and parts[1] in PUBLIC_KINDS
        and path.endswith(".md")
        and all(part not in {"", ".", ".."} for part in parts)
    )


def read_documents(repo: Path, commit: str, paths: list[str]) -> list[Document]:
    """Read the requested public Markdown blobs in the resolved commit."""
    selected = {path for path in paths if _public_path(path)}
    if not selected:
        return []

    snapshot = (
        _git(repo, "rev-parse", "--verify", "--end-of-options", f"{commit}^{{commit}}")
        .decode()
        .strip()
    )
    directories = sorted({"/".join(path.split("/")[:2]) for path in selected})
    tree = _git(repo, "ls-tree", "-rz", "--full-tree", snapshot, "--", *directories)
    documents = []
    for entry in tree.split(b"\0"):
        if not entry:
            continue
        metadata, raw_path = entry.split(b"\t", 1)
        mode, object_type, object_id = metadata.decode().split()
        path = raw_path.decode("utf-8", errors="surrogateescape")
        if path in selected and object_type == "blob" and mode in {"100644", "100755"}:
            source = _git(repo, "cat-file", "blob", object_id).decode("utf-8-sig")
            documents.append(_document(path, object_id, snapshot, source))
    return sorted(documents, key=lambda document: document.path)


def _front_matter(source: str) -> tuple[dict[str, object], str]:
    source = source.replace("\r\n", "\n").replace("\r", "\n")
    match = FRONT_MATTER.match(source)
    if match is not None:
        try:
            metadata = yaml.safe_load(match[1])
        except yaml.YAMLError:
            metadata = None
        if isinstance(metadata, dict):
            return metadata, source[match.end() :]
    return {}, source


class _PlainHTML(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.parts: list[str] = []
        self.hidden_tag: str | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in {"script", "style"}:
            self.hidden_tag = tag
        elif self.hidden_tag is None:
            if tag == "img":
                self.parts.append(dict(attrs).get("alt") or "")
            if tag in {"br", "li", "p", "div", "tr"}:
                self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag == self.hidden_tag:
            self.hidden_tag = None
        elif self.hidden_tag is None and tag in {"li", "p", "div", "tr"}:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if self.hidden_tag is None:
            self.parts.append(data)


def _plain_html(source: str) -> str:
    parser = _PlainHTML()
    parser.feed(source)
    parser.close()
    return "".join(parser.parts)


def _inline_fragments(tokens: list[Token]) -> Iterator[str]:
    for token in tokens:
        if token.type in {"text", "code_inline"}:
            yield escape(token.content)
        elif token.type == "html_inline":
            yield token.content
        elif token.type == "image":
            yield from _inline_fragments(token.children or [])
        elif token.type in {"softbreak", "hardbreak"}:
            yield "\n"


def _blocks(tokens: list[Token]) -> Iterator[tuple[int, str]]:
    """Yield each text block with its heading level, or zero for body text."""
    heading_level = 0
    table: list[str] = []
    row: list[str] | None = None
    ordered_numbers: dict[int, int] = {}
    marker = ""
    for token in tokens:
        text = ""
        if token.type == "heading_open" and token.level == 0:
            heading_level = int(token.tag[1])
        elif token.type == "heading_close":
            heading_level = 0
        elif token.type == "ordered_list_open":
            ordered_numbers[token.level] = int(token.attrs.get("start", 1))
        elif token.type == "ordered_list_close":
            del ordered_numbers[token.level]
        elif token.type == "list_item_open":
            if marker:
                yield 0, marker
                marker = ""
            list_level = token.level - 1
            if list_level in ordered_numbers:
                marker = f"{ordered_numbers[list_level]}."
                ordered_numbers[list_level] += 1
        elif token.type == "list_item_close" and marker:
            yield 0, marker
            marker = ""
        elif token.type == "tr_open":
            row = []
        elif token.type == "tr_close" and row is not None:
            table.append(" | ".join(row))
            row = None
        elif token.type == "table_close":
            text = "\n".join(table)
            table.clear()
        elif token.type == "inline":
            text = _plain_html("".join(_inline_fragments(token.children or [])))
            if row is not None:
                row.append(text)
                continue
        elif token.type in {"fence", "code_block"}:
            text = token.content
        elif token.type == "html_block":
            text = _plain_html(token.content)

        text = text.strip()
        if text:
            yield heading_level, f"{marker} {text}" if marker else text
            marker = ""


def _chunks(paragraphs: list[str]) -> Iterator[str]:
    current = ""
    for paragraph in paragraphs:
        if len(paragraph) > SECTION_LIMIT:
            if current:
                yield current
                current = ""
            for offset in range(0, len(paragraph), SECTION_LIMIT):
                chunk = paragraph[offset : offset + SECTION_LIMIT]
                if chunk.strip():
                    yield chunk
        elif not current:
            current = paragraph
        elif len(current) + 2 + len(paragraph) <= SECTION_LIMIT:
            current += "\n\n" + paragraph
        else:
            yield current
            current = paragraph
    if current:
        yield current


def _sections(
    blocks: list[tuple[int, str]],
    title: str,
    is_devlog: bool,
) -> list[Section]:
    groups: list[tuple[str, list[str]]] = [(title, [])]
    ancestors: list[tuple[int, str]] = []
    seen_page_heading = False
    page_heading = ""
    for level, text in blocks:
        is_page_heading = level == 1 and not seen_page_heading
        if is_page_heading:
            seen_page_heading = True
            if text != title:
                page_heading = text

        if level and not is_devlog:
            while ancestors and ancestors[-1][0] >= level:
                ancestors.pop()
            heading = " > ".join([name for _, name in ancestors] + [text])
            groups.append((heading, []))
            if not is_page_heading or page_heading:
                ancestors.append((level, text))
        elif level and CONVERSATION_HEADING.fullmatch(text):
            heading = f"{page_heading} > {text}" if page_heading else text
            groups.append((heading, []))
        elif not (level == 1 and len(groups) == 1):
            groups[-1][1].append(text)

    return [
        Section(f"section-{number}-{part}", heading, chunk)
        for number, (heading, paragraphs) in enumerate(groups, start=1)
        for part, chunk in enumerate(_chunks(paragraphs), start=1)
    ]


def _metadata_text(metadata: dict[str, object], key: str, fallback: str) -> str:
    value = metadata.get(key)
    return value.strip() if isinstance(value, str) and value.strip() else fallback


def _document(path: str, version: str, snapshot: str, source: str) -> Document:
    metadata, body = _front_matter(source)
    blocks = list(_blocks(MARKDOWN.parse(body)))
    filename = PurePosixPath(path).stem
    body_title = next((text for level, text in blocks if level == 1), filename)
    title = _metadata_text(metadata, "title", body_title)
    directory = path.split("/")[1]
    return Document(
        path=path,
        version=version,
        source_commit=snapshot,
        title=title,
        kind=_metadata_text(metadata, "type", PUBLIC_KINDS[directory]),
        status=_metadata_text(metadata, "status", "unknown"),
        sections=_sections(blocks, title, directory == "devlog"),
    )
