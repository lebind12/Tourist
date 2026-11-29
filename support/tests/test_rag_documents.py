import subprocess
from pathlib import Path

import pytest

from tourist_support.project_rag.documents import read_documents


def git(repo: Path, *args: str) -> str:
    return subprocess.check_output(["git", "-C", str(repo), *args], text=True).strip()


def write(repo: Path, path: str, text: str) -> None:
    file = repo / path
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(text, encoding="utf-8")


def commit(repo: Path, *paths: str) -> str:
    git(repo, "add", "--", *paths)
    git(repo, "commit", "-qm", "Document fixture")
    return git(repo, "rev-parse", "HEAD")


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    git(tmp_path, "init", "-q")
    git(tmp_path, "config", "user.name", "Document reader test")
    git(tmp_path, "config", "user.email", "test@example.invalid")
    git(tmp_path, "config", "core.autocrlf", "false")
    return tmp_path


def test_reads_only_requested_regular_public_blobs_from_commit(repo: Path):
    public = "docs/adr/결정.md"
    executable = "docs/guides/release [check].md"
    other = "docs/guides/release c.md"
    private = "docs/conversations/private.md"
    capture = "docs/assets/captures/frame.md"
    symlink = "docs/adr/shortcut.md"
    untracked = "docs/adr/draft.md"
    pdf = "docs/adr/design.pdf"
    write(repo, public, "# 결정\n\n기록한 내용")
    write(repo, executable, "Executable markdown")
    (repo / executable).chmod(0o755)
    write(repo, other, "Other public document")
    write(repo, private, "Private transcript")
    write(repo, capture, "Private capture")
    write(repo, pdf, "Non-Markdown")
    (repo / symlink).symlink_to("../conversations/private.md")
    snapshot = commit(repo, public, executable, other, private, capture, symlink, pdf)
    write(repo, other, "New unrelated revision")
    later_snapshot = commit(repo, other)
    write(repo, public, "# 색인되면 안 되는 제목")
    git(repo, "add", "--", public)
    (repo / executable).unlink()
    write(repo, untracked, "Untracked work")

    selected = [private, capture, symlink, untracked, pdf, ":*", "./" + public]
    assert read_documents(repo, snapshot, selected) == []

    documents = read_documents(repo, snapshot, [executable, public, public])
    assert [doc.path for doc in documents] == sorted([public, executable])
    decision, release = documents
    assert decision.version == git(repo, "rev-parse", f"{snapshot}:{public}")
    assert decision.source_commit == snapshot
    assert decision.title == "결정"
    assert decision.kind == "adr"
    assert [section.text for section in decision.sections] == ["기록한 내용"]
    assert release.title == "release [check]"
    assert release.kind == "guide"

    (later_decision,) = read_documents(repo, later_snapshot, [public])
    assert later_decision.version == decision.version
    assert later_decision.source_commit == later_snapshot
    assert later_decision.sections == decision.sections


def test_renders_markdown_labels_tables_and_html_as_text(repo: Path):
    path = "docs/changes/2026-11-30.md"
    write(
        repo,
        path,
        """---
title: "변경 기록: 첫 버전"
type: change
status: accepted
related: [metadata-only]
---

# 공개 기록

## 결정

> ### 인용문 속 제목
>
> 인용 내용

[대화 기록][conversation]과 ![**변경 전 화면**](../assets/captures/before.png).

[conversation]: ../conversations/private.md

| 선택지 | 결과 |
| --- | --- |
| **폴링** | `429` |

텍스트와 <a href="../conversations/inline.md">설명</a>

<div>HTML &amp; 평문<br>다음 줄</div>

## 결정

```md
## 코드 속 제목
```

### 결정

셋째 결정
""",
    )
    snapshot = commit(repo, path)

    (document,) = read_documents(repo, snapshot, [path])
    assert (document.title, document.kind, document.status) == (
        "변경 기록: 첫 버전",
        "change",
        "accepted",
    )
    decisions = document.sections
    assert [section.heading for section in decisions] == [
        "공개 기록 > 결정",
        "공개 기록 > 결정",
        "공개 기록 > 결정 > 결정",
    ]
    assert len({section.id for section in decisions}) == len(decisions) == 3
    assert decisions[1].text == "## 코드 속 제목"
    assert decisions[2].text == "셋째 결정"
    text = decisions[0].text
    assert "인용문 속 제목" in text and "인용 내용" in text
    assert "대화 기록과 변경 전 화면." in text
    assert "선택지" in text and "결과" in text and "폴링" in text and "429" in text
    assert "텍스트와 설명" in text
    assert "HTML & 평문" in text and "다음 줄" in text
    for omitted in ("../", "href", "<div>", "---", "metadata-only"):
        assert omitted not in text
    assert read_documents(repo, snapshot, [path]) == [document]


def test_headings_keep_their_section_ancestry(repo: Path):
    path = "docs/plans/progress.md"
    write(
        repo,
        path,
        """# 관광 진행

계획 설명

## T04 공공데이터 적재와 가상 재고

### Task 진행

T04 작업 표

#### 검증

T04 검증 결과

## T05 예약

### Task 진행

T05 작업 표
""",
    )
    snapshot = commit(repo, path)

    (document,) = read_documents(repo, snapshot, [path])
    assert [section.heading for section in document.sections] == [
        "관광 진행",
        "T04 공공데이터 적재와 가상 재고 > Task 진행",
        "T04 공공데이터 적재와 가상 재고 > Task 진행 > 검증",
        "T05 예약 > Task 진행",
    ]


def test_ordered_lists_keep_visible_positions_and_start(repo: Path):
    path = "docs/guides/roles.md"
    write(
        repo,
        path,
        """## 구현 워커 순서

1. GPT Sol
1. Gemini Hydrogen
1. DeepSeek

## 이어서 진행

5) 다섯째
   - 추가 설명
   - 담당 내용
9) 여섯째

## 검토 워커 순서

1. Claude Sonnet
2. GPT Astra
""",
    )
    snapshot = commit(repo, path)

    (document,) = read_documents(repo, snapshot, [path])
    implementation, continued, review = document.sections
    assert [line for line in implementation.text.splitlines() if line] == [
        "1. GPT Sol",
        "2. Gemini Hydrogen",
        "3. DeepSeek",
    ]
    continued_lines = [line for line in continued.text.splitlines() if line]
    assert continued_lines[0] == "5. 다섯째"
    assert continued_lines[-1] == "6. 여섯째"
    assert "추가 설명" in continued_lines
    assert [line for line in review.text.splitlines() if line] == [
        "1. Claude Sonnet",
        "2. GPT Astra",
    ]


@pytest.mark.parametrize(
    ("metadata_title", "heading_prefix"),
    [
        ("2026-11-30 개발 일지", ""),
        ("Tourist 개발 일지", "2026-11-30 개발 일지 > "),
    ],
)
def test_groups_devlog_by_conversation_despite_subheadings_and_code(
    repo: Path,
    metadata_title: str,
    heading_prefix: str,
):
    path = "docs/devlog/2026-11-30.md"
    write(
        repo,
        path,
        f"""---
title: {metadata_title}
---

# 2026-11-30 개발 일지

## 2026-11-30-T001

첫 요청

### 검증

첫 결과

> ## 2026-11-30-T998
>
> 인용한 대화

```md
## 2026-11-30-T999
```

## 2026-11-30-T002

두 번째 요청
""",
    )
    snapshot = commit(repo, path)

    (document,) = read_documents(repo, snapshot, [path])
    assert document.title == metadata_title
    assert document.kind == "devlog"
    first, second = document.sections
    assert first.heading == heading_prefix + "2026-11-30-T001"
    assert all(
        text in first.text
        for text in [
            "첫 요청",
            "검증",
            "첫 결과",
            "2026-11-30-T998",
            "## 2026-11-30-T999",
        ]
    )
    assert second.heading == heading_prefix + "2026-11-30-T002"
    assert second.text == "두 번째 요청"


def test_splits_at_paragraphs_then_character_limit(repo: Path):
    path = "docs/specs/long.md"
    first = "가" * 600
    second = "나" * 600
    long = "다" * 2500
    write(repo, path, f"## 긴 절\n\n{first}\n\n{second}\n\n{long}\n\n## 다음 절\n\n끝.")
    snapshot = commit(repo, path)

    (document,) = read_documents(repo, snapshot, [path])
    sections = document.sections
    assert [section.text for section in sections[:2]] == [first, second]
    assert "".join(section.text for section in sections[2:-1]) == long
    assert [section.heading for section in sections[:-1]] == ["긴 절"] * 5
    assert sections[-1].heading == "다음 절"
    assert sections[-1].text == "끝."
    assert all(0 < len(section.text) <= 1200 for section in sections)
    assert len({section.id for section in sections}) == len(sections)
