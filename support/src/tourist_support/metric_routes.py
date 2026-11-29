import hashlib
import json
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Request
from fastapi.responses import PlainTextResponse

from .admin_view import admin_view
from .conversations import message
from .evaluation import DEFAULT_QUESTIONS
from .trace_routes import access

router = APIRouter()
SEOUL = ZoneInfo("Asia/Seoul")
WINDOW_DAYS = 7


def ratio(numerator: int, denominator: int) -> float:
    return numerator / denominator if denominator else 0.0


async def aggregate(conn, start, end):
    activity = await conn.fetchrow(
        """WITH latest AS (
               SELECT DISTINCT ON (conversation_id) conversation_id, role, answer_kind
               FROM support.message WHERE created_at >= $1 AND created_at < $2
               ORDER BY conversation_id, position DESC
           )
           SELECT count(*) AS total,
                  count(*) FILTER (WHERE final.role='BOT' AND final.answer_kind='answer'
                                    AND (c.handoff IS NULL OR (c.handoff->>'at')::timestamptz >= $2)) AS automated,
                  (SELECT count(*) FROM support.conversation
                   WHERE (handoff->>'at')::timestamptz >= $1
                     AND (handoff->>'at')::timestamptz < $2) AS handed_off
           FROM latest final JOIN support.conversation c ON c.id=final.conversation_id""",
        start, end,
    )
    reactions = await conn.fetchrow(
        """SELECT count(*) FILTER (WHERE reaction='LIKE') AS likes,
                  count(*) FILTER (WHERE reaction='DISLIKE') AS dislikes
           FROM support.message WHERE reaction_at >= $1 AND reaction_at < $2""",
        start, end,
    )
    return {
        "conversations": activity["total"],
        "autoResolutionRate": ratio(activity["automated"], activity["total"]),
        "handoffRate": ratio(activity["handed_off"], activity["total"]),
        "reactions": {
            "likes": reactions["likes"], "dislikes": reactions["dislikes"],
            "dislikeRate": ratio(reactions["dislikes"], reactions["likes"] + reactions["dislikes"]),
        },
    }


@router.get("/admin/bot-metrics")
async def get_metrics(request: Request):
    conversations, full = await access(request)
    digest = hashlib.sha256(DEFAULT_QUESTIONS.read_bytes()).hexdigest()
    today = datetime.now(SEOUL).date()
    start = datetime.combine(today - timedelta(days=WINDOW_DAYS - 1), time.min, SEOUL)
    end = start + timedelta(days=WINDOW_DAYS)
    async with (
        conversations.pool.acquire() as conn,
        conn.transaction(isolation="repeatable_read", readonly=True),
    ):
        summary = await aggregate(conn, start, end)
        evaluation = await conn.fetchrow(
            """SELECT question_count,wrong_count,wrong_questions FROM support.evaluation_run
               WHERE question_digest = $1
               ORDER BY finished_at DESC, id DESC LIMIT 1""",
            digest,
        )
        disliked = await conn.fetch(
            """SELECT m.*, COALESCE(previous.text,'') AS question
               FROM support.message m
               LEFT JOIN LATERAL (
                   SELECT text FROM support.message p
                   WHERE p.conversation_id=m.conversation_id AND p.position<m.position AND p.role='MEMBER'
                   ORDER BY p.position DESC LIMIT 1
               ) previous ON true
               WHERE m.reaction='DISLIKE' AND m.reaction_at >= $1 AND m.reaction_at < $2
               ORDER BY m.reaction_at DESC, m.id LIMIT 100""",
            start, end,
        )
        trend = []
        for offset in range(WINDOW_DAYS):
            day = start + timedelta(days=offset)
            next_day = day + timedelta(days=1)
            stats = await aggregate(conn, day, next_day)
            latest = await conn.fetchrow(
                """SELECT question_count,wrong_count FROM support.evaluation_run
                   WHERE finished_at < $1 AND question_digest = $2
                   ORDER BY finished_at DESC, id DESC LIMIT 1""",
                next_day, digest,
            )
            trend.append({
                "date": day.date(),
                "autoResolutionRate": stats["autoResolutionRate"], "handoffRate": stats["handoffRate"],
                "dislikeRate": stats["reactions"]["dislikeRate"],
                "evaluationErrorRate": ratio(latest["wrong_count"], latest["question_count"]) if latest else 0.0,
            })

    report = {"questionCount": 0, "wrongCount": 0, "errorRate": 0, "wrongQuestions": []}
    if evaluation:
        report = {
            "questionCount": evaluation["question_count"], "wrongCount": evaluation["wrong_count"],
            "errorRate": ratio(evaluation["wrong_count"], evaluation["question_count"]),
            "wrongQuestions": json.loads(evaluation["wrong_questions"]),
        }
    answers = []
    for row in disliked:
        item = admin_view({"conversationId": str(row["conversation_id"]), "question": row["question"],
                           "message": message(row)}, full=full)
        if not full:
            item["messageId"] = item.pop("message")["id"]
        answers.append(item)
    return {
        "windowDays": WINDOW_DAYS, **summary, "evaluation": report,
        "dislikedAnswers": answers,
        "trend": trend,
    }


@router.get("/internal/metrics")
async def loop_metrics(request: Request, after: int | None = None):
    lag = request.app.state.loop_monitor.prometheus(after)
    blocking = int(request.app.state.blocking_llm)
    body = lag + f"# TYPE tourist_support_blocking_llm gauge\ntourist_support_blocking_llm {blocking}\n"
    return PlainTextResponse(body, media_type="text/plain; version=0.0.4")
