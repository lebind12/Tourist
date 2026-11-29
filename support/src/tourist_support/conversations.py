import json
from datetime import UTC, datetime
from typing import Literal, Protocol
from uuid import UUID, uuid4

from asyncpg import Connection, Pool, Record

from .auth import Member
from .rag import Answer
from .regulations import Article
from .storage import turn_connection
from .traces import Trace, scrub

Reaction = Literal["LIKE", "DISLIKE"]
ConversationStatus = Literal["BOT", "WAITING_AGENT", "ASSIGNED", "RESOLVED"]


class Answerer(Protocol):
    notice: str

    async def answer(self, question: str, token: str, previous: str) -> Answer: ...


class SupportError(Exception):
    def __init__(self, status: int, code: str):
        super().__init__(code)
        self.status = status
        self.code = code


def citation(article: Article) -> dict:
    return {"id": article.number, "article": article.label, "text": article.text}


def conversation(row: Record) -> dict:
    result = {
        "id": str(row["id"]), "topic": row["topic"], "customer": row["customer"],
        "status": row["status"], "agent": row["agent"], "createdAt": row["created_at"],
        "updatedAt": row["updated_at"], "revision": row["revision"],
        "messageCount": row["message_count"], "lastMessage": row["last_message"],
    }
    if row["handoff"]:
        result["handoff"] = json.loads(row["handoff"])
    return result


def message(row: Record) -> dict:
    result = {
        "id": str(row["id"]), "role": row["role"], "author": row["author"], "text": row["text"],
        "createdAt": row["created_at"], "citations": json.loads(row["citations"]),
        "reaction": row["reaction"],
    }
    if row["reservation"]:
        result["reservationId"] = json.loads(row["reservation"])["id"]
    return result


def normalized(text: str) -> str:
    return " ".join(text.strip().rstrip(".!?？。").split()).casefold()


class Conversations:
    def __init__(self, pool: Pool, rag: Answerer):
        self.pool = pool
        self.rag = rag

    async def list_for(self, owner: UUID) -> list[dict]:
        rows = await self.pool.fetch(
            "SELECT * FROM support.conversation WHERE owner_id=$1 ORDER BY updated_at DESC, id DESC", owner,
        )
        return [conversation(row) for row in rows]

    async def inbox(self, status: ConversationStatus | None) -> list[dict]:
        rows = await self.pool.fetch(
            """SELECT * FROM support.conversation WHERE $1::text IS NULL OR status=$1
               ORDER BY updated_at DESC, id DESC""", status,
        )
        return [conversation(row) for row in rows]

    async def inbox_thread(self, cid: int) -> dict:
        async with self.pool.acquire() as conn, conn.transaction(isolation="repeatable_read", readonly=True):
            row = await self._fetch(conn, cid)
            return {"conversation": conversation(row), "messages": await self._history(conn, cid)}

    async def create(self, owner: UUID, customer: str, topic: str) -> dict:
        row = await self.pool.fetchrow(
            "INSERT INTO support.conversation (owner_id, customer, topic) VALUES ($1,$2,$3) RETURNING *",
            owner, scrub(customer), scrub(topic),
        )
        return conversation(row)

    async def get(self, cid: int, owner: UUID) -> dict:
        async with self.pool.acquire() as conn:
            return conversation(await self._fetch(conn, cid, owner))

    async def history(self, cid: int, owner: UUID) -> list[dict]:
        async with self.pool.acquire() as conn, conn.transaction(isolation="repeatable_read", readonly=True):
            await self._fetch(conn, cid, owner)
            return await self._history(conn, cid)

    async def send(self, cid: int, member: Member, text: str) -> list[dict]:
        text = scrub(text)
        async with self.pool.acquire() as conn, conn.transaction():
            row = await self._fetch(conn, cid, member.id, lock=True)
            if row["status"] == "RESOLVED":
                raise SupportError(409, "CONVERSATION_RESOLVED")
            previous = await self._last(conn, cid, "MEMBER")
            prior_bot = await self._last(conn, cid, "BOT")
            row = await self._append(conn, row, "MEMBER", row["customer"], text)

            if row["status"] == "BOT":
                previous_text = previous["text"] if previous else ""
                repeated = prior_bot is not None and normalized(previous_text) == normalized(text)
                trace = Trace("conversation", text)
                mid = None
                with trace.turn():
                    reason = None
                    if repeated:
                        answer = Answer("handoff", "")
                        reason = "같은 질문 반복"
                        await self._handoff(conn, row, reason, text)
                    else:
                        transaction = turn_connection.set((self.pool, conn))
                        try:
                            answer = await self.rag.answer(text, member.token, previous_text)
                        finally:
                            turn_connection.reset(transaction)
                        if answer.kind == "handoff":
                            reason = "사용자 요청"
                            await self._handoff(conn, row, reason, previous_text or row["topic"])
                        else:
                            mid = uuid4()
                            bot_text = answer.text if prior_bot else f"{answer.text}\n\n{self.rag.notice}"
                            row = await self._append(conn, row, "BOT", "Tourist 챗봇", bot_text, answer, mid=mid)
                            if answer.kind == "fallback" and prior_bot and prior_bot["answer_kind"] == "fallback":
                                reason = "연속 근거 없음"
                                await self._handoff(conn, row, reason, text)
                    trace.finish(answer.kind, answer.text, reason, answer.citations)
                    await trace.save(conn, cid, mid)
            return await self._history(conn, cid)

    async def react(self, cid: int, owner: UUID, message_id: str, reaction: Reaction | None) -> dict:
        try:
            mid = UUID(message_id)
        except ValueError:
            raise SupportError(404, "MESSAGE_NOT_FOUND") from None
        async with self.pool.acquire() as conn, conn.transaction():
            try:
                row = await self._fetch(conn, cid, owner, lock=True)
            except SupportError:
                raise SupportError(404, "MESSAGE_NOT_FOUND") from None
            entry = await conn.fetchrow(
                "SELECT * FROM support.message WHERE id=$1 AND conversation_id=$2 AND role='BOT'", mid, cid,
            )
            if not entry:
                raise SupportError(404, "MESSAGE_NOT_FOUND")
            if entry["reaction"] != reaction:
                entry = await conn.fetchrow(
                    """UPDATE support.message SET reaction=$1,
                           reaction_at=CASE WHEN $1::text IS NULL THEN NULL ELSE clock_timestamp() END
                       WHERE id=$2 RETURNING *""",
                    reaction, mid,
                )
                await conn.execute(
                    """UPDATE support.turn_trace SET stages=jsonb_set(
                           stages, '{-1,summary,reaction}', COALESCE(to_jsonb($2::text), 'null'::jsonb))
                       WHERE message_id=$1""",
                    mid, reaction,
                )
                row = await self._touch(conn, cid)
                await self._event(conn, row)
                if row["status"] == "BOT" and reaction == "DISLIKE" and await conn.fetchval(
                    "SELECT count(*) FROM support.message WHERE conversation_id=$1 AND reaction='DISLIKE'", cid,
                ) >= 2:
                    previous = await self._last(conn, cid, "MEMBER")
                    await self._handoff(conn, row, "싫어요 2회", previous["text"] if previous else row["topic"])
                    await conn.execute(
                        """UPDATE support.turn_trace SET stages=jsonb_set(
                               stages, '{-1,summary,handoff}', to_jsonb('싫어요 2회'::text))
                           WHERE message_id=$1""", mid,
                    )
            return message(entry)

    async def assign(self, cid: int, agent_id: UUID, name: str) -> dict:
        async with self.pool.acquire() as conn, conn.transaction():
            row = await self._fetch(conn, cid, lock=True)
            if row["status"] != "WAITING_AGENT":
                raise SupportError(409, "CONVERSATION_NOT_WAITING")
            await conn.execute(
                "UPDATE support.conversation SET status='ASSIGNED', agent_id=$2, agent=$3 WHERE id=$1",
                cid, agent_id, name,
            )
            row = await self._touch(conn, cid)
            await self._event(conn, row)
            return conversation(row)

    async def resolve(self, cid: int, agent_id: UUID) -> dict:
        async with self.pool.acquire() as conn, conn.transaction():
            await self._assigned(conn, cid, agent_id)
            await conn.execute("UPDATE support.conversation SET status='RESOLVED' WHERE id=$1", cid)
            row = await self._touch(conn, cid)
            await self._event(conn, row)
            return conversation(row)

    async def reply(self, cid: int, agent_id: UUID, text: str) -> dict:
        async with self.pool.acquire() as conn, conn.transaction():
            row = await self._assigned(conn, cid, agent_id)
            updated = await self._append(conn, row, "AGENT", row["agent"], text)
            entry = await conn.fetchrow(
                "SELECT * FROM support.message WHERE conversation_id=$1 AND position=$2",
                cid, updated["message_count"],
            )
            return message(entry)

    async def _assigned(self, conn: Connection, cid: int, agent_id: UUID) -> Record:
        row = await self._fetch(conn, cid, lock=True)
        if row["status"] == "RESOLVED":
            raise SupportError(409, "CONVERSATION_RESOLVED")
        if row["status"] != "ASSIGNED" or row["agent_id"] != agent_id:
            raise SupportError(409, "CONVERSATION_NOT_ASSIGNED")
        return row

    @staticmethod
    async def _fetch(conn: Connection, cid: int, owner: UUID | None = None, *, lock: bool = False) -> Record:
        sql = "SELECT * FROM support.conversation WHERE id=$1 AND ($2::uuid IS NULL OR owner_id=$2)"
        row = await conn.fetchrow(sql + (" FOR UPDATE" if lock else ""), cid, owner)
        if row is None:
            raise SupportError(404, "CONVERSATION_NOT_FOUND")
        return row

    @staticmethod
    async def _touch(conn: Connection, cid: int) -> Record:
        return await conn.fetchrow(
            """UPDATE support.conversation SET revision=revision+1, updated_at=clock_timestamp()
               WHERE id=$1 RETURNING *""", cid,
        )

    @staticmethod
    async def _last(conn: Connection, cid: int, role: str) -> Record | None:
        return await conn.fetchrow(
            """SELECT * FROM support.message WHERE conversation_id=$1 AND role=$2
               ORDER BY position DESC LIMIT 1""", cid, role,
        )

    @staticmethod
    async def _history(conn: Connection, cid: int) -> list[dict]:
        rows = await conn.fetch("SELECT * FROM support.message WHERE conversation_id=$1 ORDER BY position", cid)
        return [message(row) for row in rows]

    async def _append(self, conn: Connection, row: Record, role: str, author: str, text: str,
                      answer: Answer | None = None, *, mid: UUID | None = None) -> Record:
        created = await conn.fetchrow(
            """INSERT INTO support.message
                 (id, conversation_id, position, role, author, text, citations, reservation, answer_kind)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *""",
            mid or uuid4(), row["id"], row["message_count"] + 1, role, author, scrub(text),
            json.dumps([citation(article) for article in answer.citations] if answer else []),
            answer.reservation.model_dump_json() if answer and answer.reservation else None,
            answer.kind if answer else None,
        )
        await conn.execute(
            "UPDATE support.conversation SET message_count=message_count+1,last_message=$2 WHERE id=$1",
            row["id"], scrub(text),
        )
        updated = await self._touch(conn, row["id"])
        await self._event(conn, updated, created)
        return updated

    async def _handoff(self, conn: Connection, row: Record, reason: str, summary: str):
        reservation = await conn.fetchval(
            """SELECT reservation FROM support.message WHERE conversation_id=$1 AND reservation IS NOT NULL
               ORDER BY position DESC LIMIT 1""", row["id"],
        )
        context = {"reason": reason, "summary": " ".join(summary.split())[:160],
                   "at": datetime.now(UTC).isoformat()}
        if reservation:
            details = json.loads(reservation)
            context.update(reservationId=details["id"], reservationTitle=details["title"],
                           reservationStatus=details["status"])
        await conn.execute(
            "UPDATE support.conversation SET status='WAITING_AGENT', handoff=$2 WHERE id=$1",
            row["id"], json.dumps(context),
        )
        changed = await self._touch(conn, row["id"])
        await self._event(conn, changed)

    @staticmethod
    async def _event(conn: Connection, row: Record, entry: Record | None = None):
        payload = {"conversationId": str(row["id"]), "revision": row["revision"]}
        if entry is None:
            payload.update(type="CONVERSATION_UPDATED", conversation=conversation(row))
        else:
            payload.update(type="MESSAGE_CREATED", message=message(entry))
        await conn.execute(
            "INSERT INTO support.socket_event VALUES ($1,$2,$3)",
            row["id"], row["revision"], json.dumps(payload, default=datetime.isoformat, ensure_ascii=False),
        )
