import pytest
from pydantic import ValidationError

from tourist_support.rag.grounding import (
    Citation,
    DraftStatement,
    ElementRelation,
    Review,
    ReviewStructureError,
    Selection,
    StatementReview,
    match_citations,
    select_answer,
)
from tourist_support.rag.search import Hit


@pytest.fixture
def hits():
    return [
        Hit(
            id="queue",
            title="명절 예매 대기열",
            heading="설계",
            excerpt="운영 성과가 확인됐다.",
            url="/project/source?section=queue",
            kind="adr",
            status="accepted",
            text="로그인 요청을\n\t분산한다. 먼저 순번표를 발급한다. **대기열**",
        ),
        Hit(
            id="payment",
            title="결제 복구",
            heading="설계",
            excerpt="결제 결과를 다시 조회한다.",
            url="/project/source?section=payment",
            kind="adr",
            status="accepted",
            text="결제 결과를 다시 조회한다.",
        ),
    ]


@pytest.mark.parametrize(
    ("citations", "passes"),
    [
        pytest.param(
            [Citation("queue", "  로그인 요청을 분산한다.\n")], True, id="whitespace"
        ),
        pytest.param(
            [Citation("queue", "로그인 요청을 순번표를 발급한다.")],
            False,
            id="stitched",
        ),
        pytest.param(
            [Citation("payment", "순번표를 발급한다.")], False, id="wrong-section"
        ),
        pytest.param(
            [Citation("missing", "순번표를 발급한다.")], False, id="unknown-id"
        ),
        pytest.param(
            [Citation("queue", "운영 성과가 확인됐다.")], False, id="excerpt-only"
        ),
        pytest.param([Citation("queue", "분산한다!")], False, id="punctuation-changed"),
        pytest.param(
            [Citation("queue", "분산한다. 먼저 순번표를 발급한다. 대기열")],
            False,
            id="markdown-changed",
        ),
        pytest.param(
            [Citation("queue", "\u1105\u1169그인")], False, id="unicode-changed"
        ),
        pytest.param([Citation("queue", " \n\t")], False, id="blank-quote"),
        pytest.param([], False, id="no-citations"),
        pytest.param(
            [
                Citation("queue", "순번표를 발급한다."),
                Citation("payment", "결제가 끝났다."),
            ],
            False,
            id="one-invalid-of-two",
        ),
    ],
)
def test_matches_only_continuous_quotes_from_each_cited_section(
    hits, citations, passes
):
    statement = DraftStatement("s1", "순번표를 먼저 받아요.", citations)

    assert match_citations([statement], hits) == ([statement] if passes else [])


def test_keeps_every_quote_but_links_each_source_once_in_citation_order(hits):
    quotes = [
        Citation("payment", "결제 결과를 다시 조회한다."),
        Citation("queue", "순번표를 발급한다."),
        Citation("queue", "로그인 요청을 분산한다."),
    ]
    statement = DraftStatement("s1", "먼저 순번표를 받아요.", quotes)

    [matched] = match_citations([statement], hits)

    assert matched.citations == quotes
    assert matched.source_ids == ["payment", "queue"]


def statement_review(statement_id, verdict, *relations):
    return StatementReview(
        statement_id=statement_id,
        verdict=verdict,
        relations=[
            ElementRelation(element=element, relation=relation)
            for element, relation in relations
        ],
    )


@pytest.mark.parametrize(
    ("elements", "reviews", "expected"),
    [
        pytest.param(
            ["reason"],
            [
                statement_review("a", "supported", ("reason", "direct")),
                statement_review("b", "insufficient", ("reason", "background")),
            ],
            Selection(["a"], "full"),
            id="direct-answer-survives",
        ),
        pytest.param(
            ["reason", "outcome"],
            [
                statement_review(
                    "a", "supported", ("reason", "direct"), ("outcome", "background")
                ),
                statement_review(
                    "b", "contradicted", ("reason", "background"), ("outcome", "direct")
                ),
            ],
            Selection(["a"], "partial"),
            id="only-reason-supported",
        ),
        pytest.param(
            ["deployment"],
            [statement_review("a", "supported", ("deployment", "limited"))],
            Selection(["a"], "partial"),
            id="only-design-supported",
        ),
        pytest.param(
            ["reason", "outcome"],
            [
                statement_review(
                    "c", "supported", ("reason", "direct"), ("outcome", "background")
                ),
                statement_review(
                    "a", "supported", ("reason", "background"), ("outcome", "limited")
                ),
                statement_review(
                    "b", "supported", ("reason", "direct"), ("outcome", "background")
                ),
            ],
            Selection(["b", "c", "a"], "partial"),
            id="partial-orders-direct-first-and-keeps-draft-order-within-group",
        ),
        pytest.param(
            ["reason", "outcome"],
            [
                statement_review(
                    "b", "supported", ("reason", "background"), ("outcome", "direct")
                ),
                statement_review(
                    "a", "supported", ("reason", "direct"), ("outcome", "background")
                ),
            ],
            Selection(["a", "b"], "full"),
            id="all-elements-covered-in-draft-order",
        ),
        pytest.param(
            ["deployment"],
            [statement_review("a", "supported", ("deployment", "background"))],
            Selection([], "none"),
            id="background-only",
        ),
        pytest.param(
            ["deployment"],
            [statement_review("a", "irrelevant", ("deployment", "direct"))],
            Selection([], "none"),
            id="irrelevant-verdict-overrides-relation",
        ),
    ],
)
def test_selects_supported_statements_and_derives_coverage(elements, reviews, expected):
    candidates = [
        DraftStatement(statement_id, "설명", [Citation("queue", "순번표를 발급한다.")])
        for statement_id in sorted({review.statement_id for review in reviews})
    ]

    assert (
        select_answer(
            candidates, Review(question_elements=elements, statements=reviews)
        )
        == expected
    )


@pytest.mark.parametrize(
    ("outcome_relation", "coverage"), [("direct", "full"), ("limited", "partial")]
)
def test_orders_supported_statements_by_strongest_relation(outcome_relation, coverage):
    candidates = [
        DraftStatement(statement_id, "설명", [Citation("queue", "순번표를 발급한다.")])
        for statement_id in [
            "background-z",
            "limited-z",
            "rejected",
            "direct-z",
            "background-a",
            "direct-a",
            "limited-a",
        ]
    ]
    review = Review(
        question_elements=["reason", "outcome"],
        statements=[
            statement_review(
                statement_id, verdict, ("reason", reason), ("outcome", outcome)
            )
            for statement_id, verdict, reason, outcome in [
                ("limited-a", "supported", "limited", "background"),
                ("direct-a", "supported", "direct", outcome_relation),
                ("background-a", "supported", "background", "background"),
                ("direct-z", "supported", "direct", "limited"),
                ("rejected", "contradicted", "direct", "direct"),
                ("limited-z", "supported", "background", "limited"),
                ("background-z", "supported", "background", "background"),
            ]
        ],
    )

    assert select_answer(candidates, review) == Selection(
        [
            "direct-z",
            "direct-a",
            "limited-z",
            "limited-a",
            "background-z",
            "background-a",
        ],
        coverage,
    )


def test_true_quote_does_not_override_insufficient_semantic_verdict(hits):
    draft = [
        DraftStatement(
            "s1", "환불을 운영 검증했어요.", [Citation("queue", "순번표를 발급한다.")]
        )
    ]
    candidates = match_citations(draft, hits)
    review = Review(
        question_elements=["refund"],
        statements=[statement_review("s1", "insufficient", ("refund", "direct"))],
    )

    assert candidates == draft
    assert select_answer(candidates, review) == Selection([], "none")


@pytest.mark.parametrize(
    ("elements", "reviews"),
    [
        pytest.param(
            ["reason"],
            [statement_review("a", "supported", ("reason", "direct"))] * 2,
            id="duplicate-statement-id",
        ),
        pytest.param(["reason"], [], id="missing-statement-id"),
        pytest.param(
            ["reason"],
            [
                statement_review("a", "supported", ("reason", "direct")),
                statement_review("unknown", "supported", ("reason", "direct")),
            ],
            id="unknown-statement-id",
        ),
        pytest.param([], [statement_review("a", "supported")], id="no-elements"),
        pytest.param(
            ["reason", "reason"],
            [statement_review("a", "supported", ("reason", "direct"))],
            id="duplicate-question-element",
        ),
        pytest.param(
            ["reason"],
            [
                statement_review(
                    "a", "supported", ("reason", "direct"), ("reason", "limited")
                )
            ],
            id="duplicate-element-relation",
        ),
        pytest.param(
            ["reason"],
            [statement_review("a", "insufficient")],
            id="missing-element-relation",
        ),
        pytest.param(
            ["reason"],
            [statement_review("a", "supported", ("other", "direct"))],
            id="unknown-element-relation",
        ),
    ],
)
def test_malformed_review_raises_even_if_it_has_no_publishable_statements(
    elements, reviews
):
    candidates = [
        DraftStatement("a", "설명", [Citation("queue", "순번표를 발급한다.")])
    ]
    review = Review(question_elements=elements, statements=reviews)

    with pytest.raises(ReviewStructureError):
        select_answer(candidates, review)


@pytest.mark.parametrize(
    ("verdict", "relation"), [("maybe", "direct"), ("supported", "somewhat")]
)
def test_review_schema_rejects_unknown_verdicts_and_relations(verdict, relation):
    with pytest.raises(ValidationError):
        Review.model_validate(
            {
                "question_elements": ["reason"],
                "statements": [
                    {
                        "statement_id": "a",
                        "verdict": verdict,
                        "relations": [{"element": "reason", "relation": relation}],
                    }
                ],
            }
        )
