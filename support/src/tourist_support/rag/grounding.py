from dataclasses import dataclass
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from .search import Hit

NonBlankText = Annotated[str, Field(pattern=r"\S")]
Verdict = Literal["supported", "insufficient", "contradicted", "irrelevant"]
Relation = Literal["direct", "limited", "background"]
Coverage = Literal["full", "partial", "none"]


@dataclass(frozen=True)
class Citation:
    source_id: str
    quote: str


@dataclass(frozen=True)
class DraftStatement:
    id: NonBlankText
    text: NonBlankText
    citations: list[Citation]

    @property
    def source_ids(self) -> list[str]:
        return list(dict.fromkeys(citation.source_id for citation in self.citations))


class ElementRelation(BaseModel):
    element: NonBlankText
    relation: Relation


class StatementReview(BaseModel):
    statement_id: NonBlankText
    verdict: Verdict
    relations: list[ElementRelation]


class Review(BaseModel):
    question_elements: list[NonBlankText]
    statements: list[StatementReview]


@dataclass(frozen=True)
class Selection:
    statement_ids: list[str]
    coverage: Coverage


class ReviewStructureError(ValueError):
    pass


def _normalize_whitespace(text: str) -> str:
    return " ".join(text.split())


def match_citations(
    draft: list[DraftStatement], hits: list[Hit]
) -> list[DraftStatement]:
    """Keep statements whose quotes all appear in the cited sections."""
    source_texts = {hit.id: _normalize_whitespace(hit.text) for hit in hits}
    return [
        statement
        for statement in draft
        if statement.citations
        and all(
            (quote := _normalize_whitespace(citation.quote))
            and quote in source_texts.get(citation.source_id, "")
            for citation in statement.citations
        )
    ]


def select_answer(candidates: list[DraftStatement], review: Review) -> Selection:
    """Validate review references and derive coverage from supported statements."""
    elements = set(review.question_elements)
    if not elements or len(elements) != len(review.question_elements):
        raise ReviewStructureError("Expected distinct question elements.")

    statement_ids = {candidate.id for candidate in candidates}
    verdicts = {statement.statement_id: statement for statement in review.statements}
    if (
        len(statement_ids) != len(candidates)
        or len(verdicts) != len(review.statements)
        or verdicts.keys() != statement_ids
    ):
        raise ReviewStructureError("Expected exactly one verdict per candidate.")

    supported_ids = []
    direct_ids = []
    covered_elements = set()
    has_limited_answer = False
    for candidate in candidates:
        statement = verdicts[candidate.id]
        relations = {item.element: item.relation for item in statement.relations}
        if len(relations) != len(statement.relations) or relations.keys() != elements:
            raise ReviewStructureError(
                "Expected exactly one relation per question element."
            )
        if statement.verdict != "supported":
            continue

        supported_ids.append(candidate.id)
        direct_elements = {
            element for element, relation in relations.items() if relation == "direct"
        }
        if direct_elements:
            direct_ids.append(candidate.id)
            covered_elements.update(direct_elements)
        has_limited_answer |= "limited" in relations.values()

    if covered_elements == elements:
        return Selection(supported_ids, "full")
    if direct_ids or has_limited_answer:
        other_ids = [
            statement_id
            for statement_id in supported_ids
            if statement_id not in direct_ids
        ]
        return Selection(direct_ids + other_ids, "partial")
    return Selection([], "none")
