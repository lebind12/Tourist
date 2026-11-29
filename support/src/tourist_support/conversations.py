import json
from datetime import UTC, datetime
from typing import Literal, Protocol
from uuid import UUID, uuid4

from asyncpg import Connection, Pool, Record

from .auth import Member
from .consent import CONSENT_LIFETIME, ConsentAction, consent_surface
from .handoff import HANDOFF_CLARIFICATION, handoff_intent
from .rag import (
    CONSENT_REQUIRED,
    HANDOFF,
    LOOKUP_DENIED,
    PRIVATE_QUESTION,
    Answer,
    LookupIntent,
    lookup_intent,
    model_safe_question,
)
from .regulations import Article
from .reservations import (
    EXCLUSION_CLARIFICATION,
    EXCLUSION_DENIED,
    EXCLUSION_RESET_REPLY,
    LOOKUP_TARGET_CLARIFICATION,
    LookupTargetRequired,
    excluded_reservation_ids,
    has_exclusion_signal,
    references_previous_reservation,
    reservation_exclusion_reset,
    reservation_number_reply,
)
from .storage import turn_connection
from .traces import Trace, scrub

Reaction = Literal["LIKE", "DISLIKE"]
ConversationStatus = Literal["BOT", "WAITING_AGENT", "ASSIGNED", "RESOLVED"]
PRIVATE_TARGET_REPLY = "숙소 예약 조회 대상 지정"
NUMBER_WITHOUT_LOOKUP = "숙소 예약을 조회하려면 조회 요청을 먼저 입력해 주세요."


class Answerer(Protocol):
    notice: str

    async def answer(self, question: str, token: str, previous: str) -> Answer: ...

    async def lookup_after_consent(self, intent: LookupIntent, token: str) -> Answer: ...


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


def message(row: Record, *, include_reservation=False) -> dict:
    result = {
        "id": str(row["id"]), "role": row["role"], "author": row["author"], "text": row["text"],
        "createdAt": row["created_at"], "citations": json.loads(row["citations"]),
        "reaction": row["reaction"],
    }
    if row["reservation"]:
        reservation = json.loads(row["reservation"])
        if include_reservation:
            # Older widgets fetch the full booking when they see reservationId.
            result["reservation"] = reservation
        else:
            result["reservationId"] = reservation["id"]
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

    async def member_messages(self, cid: int, owner: UUID) -> dict:
        async with self.pool.acquire() as conn, conn.transaction(isolation="repeatable_read", readonly=True):
            row = await self._fetch(conn, cid, owner)
            response = {"items": await self._history(conn, cid, include_reservation=True)}
            if row["status"] == "BOT":
                surface = await conn.fetchval(
                    """SELECT surface_id FROM support.pending_lookup
                       WHERE conversation_id=$1 AND expires_at>clock_timestamp()""", cid,
                )
                if surface:
                    response["consent"] = consent_surface(surface)
            return response

    async def consent(self, cid: int, member: Member, action: ConsentAction):
        if action.name != f"lookup.{action.sourceComponentId}":
            raise SupportError(400, "INVALID_REQUEST")
        async with self.pool.acquire() as conn, conn.transaction():
            row = await self._fetch(conn, cid, member.id, lock=True)
            if row["status"] != "BOT":
                raise SupportError(409, "CONSENT_UNAVAILABLE")
            pending = await conn.fetchrow(
                """DELETE FROM support.pending_lookup WHERE conversation_id=$1 AND surface_id=$2
                   AND expires_at>clock_timestamp()
                   AND NOT EXISTS (
                     SELECT 1 FROM support.pending_lookup_target AS target
                     WHERE target.conversation_id=$1 AND (
                       (reservation_id IS NULL AND (target.unresolved_exclusion OR cardinality(target.excluded_ids)>0))
                       OR reservation_id=ANY(target.excluded_ids)
                     )
                   ) RETURNING request_id, reservation_id, confirmation""",
                cid, action.surfaceId,
            )
            if not pending:
                raise SupportError(409, "CONSENT_UNAVAILABLE")
            await self._close_lookup_target(conn, cid)
            if action.sourceComponentId == "decline":
                await self._append(conn, row, "BOT", "Tourist 챗봇", "예약을 조회하지 않았어요. 다른 질문을 입력해 주세요.")
                return

        # Commit consumption before the booking API call so a failed request cannot repeat the read.
        intent = LookupIntent(pending["reservation_id"], pending["confirmation"])
        trace = Trace("conversation", "숙소 예약 조회에 동의")
        with trace.turn():
            answer = await self.rag.lookup_after_consent(intent, member.token)
            trace.finish(answer.kind, answer.text, citations=answer.citations)
        async with self.pool.acquire() as conn, conn.transaction():
            row = await self._fetch(conn, cid, member.id, lock=True)
            last = await self._last(conn, cid, "MEMBER")
            if row["status"] == "BOT" and last and last["id"] == pending["request_id"]:
                mid = uuid4()
                await self._append(conn, row, "BOT", "Tourist 챗봇", answer.text, answer, mid=mid)
                await trace.save(conn, cid, mid)

    async def send(self, cid: int, member: Member, text: str) -> list[dict]:
        async with self.pool.acquire() as conn, conn.transaction():
            row = await self._fetch(conn, cid, member.id, lock=True)
            if row["status"] == "RESOLVED":
                raise SupportError(409, "CONVERSATION_RESOLVED")
            bot = row["status"] == "BOT"
            handoff = handoff_intent(text) if bot else "none"
            lookup = lookup_intent(text) if bot else None
            intent = lookup if handoff != "request" else None
            previous = await self._last(conn, cid, "MEMBER")
            prior_bot = await self._last(conn, cid, "BOT")
            number = reservation_number_reply(text) if bot else None
            remembered = await conn.fetchrow(
                """SELECT excluded_ids, unresolved_exclusion, confirmation, expires_at>statement_timestamp() AS active
                   FROM support.pending_lookup_target WHERE conversation_id=$1""", cid,
            )
            reset = reservation_exclusion_reset(text) if bot else None
            signal = has_exclusion_signal(text)
            pending = None
            if number or (lookup and signal):
                pending = await conn.fetchrow(
                    """SELECT reservation_id, confirmation FROM support.pending_lookup
                       WHERE conversation_id=$1 AND expires_at>statement_timestamp()""", cid,
                )
            waiting = remembered and remembered["active"]
            exclusions = set(remembered["excluded_ids"] if remembered else ())
            unresolved = bool(remembered and remembered["unresolved_exclusion"])
            if reset:
                if reset.reservation_id:
                    exclusions.discard(reset.reservation_id)
                else:
                    exclusions.clear()
                    unresolved = False
            elif lookup and signal:
                named = excluded_reservation_ids(text)
                exclusions.update(named)
                refers_back = references_previous_reservation(text)
                referred = None
                if refers_back:
                    card = json.loads(prior_bot["reservation"]) if prior_bot and prior_bot["reservation"] else {}
                    referred = (pending["reservation_id"] if pending else None) or card.get("id")
                    if referred:
                        exclusions.add(referred)
                if not referred and (refers_back or not named) and intent and not intent.third_party:
                    unresolved = True
            blocked = False
            if number:
                selected = pending if pending and pending["reservation_id"] else None
                current = selected or (remembered if waiting else None)
                if number in exclusions:
                    blocked = True
                    intent = LookupTargetRequired(bool(current and current["confirmation"]))
                elif selected and selected["reservation_id"] == number:
                    return await self._history(conn, cid)
                elif current:
                    intent = LookupIntent(number, current["confirmation"])
                elif previous and previous["answer_kind"] == "lookup_target_reply":
                    return await self._history(conn, cid)
            elif isinstance(intent, LookupIntent) and not intent.third_party:
                blocked = intent.reservation_id in exclusions
                if blocked or (intent.reservation_id is None and (exclusions or unresolved or waiting)):
                    intent = LookupTargetRequired(intent.confirmation)

            await conn.execute("DELETE FROM support.pending_lookup WHERE conversation_id=$1", cid)
            await conn.execute("DELETE FROM support.pending_lookup_target WHERE conversation_id=$1", cid)
            if number:
                text = PRIVATE_TARGET_REPLY if intent else "[예약번호]"
            elif intent:
                text = PRIVATE_QUESTION
            else:
                text = scrub(text)
            request_id = uuid4()
            row = await self._append(
                conn, row, "MEMBER", row["customer"], text, mid=request_id, target_reply=bool(number and intent),
            )

            active = isinstance(intent, LookupTargetRequired) and not intent.third_party
            if active or exclusions or unresolved:
                await conn.execute(
                    """INSERT INTO support.pending_lookup_target
                       (conversation_id, confirmation, excluded_ids, unresolved_exclusion, expires_at)
                       VALUES ($1,$2,$3,$4,
                         CASE WHEN $5 THEN clock_timestamp()+$6::interval ELSE '-infinity'::timestamptz END)""",
                    cid, bool(intent and intent.confirmation), sorted(exclusions), unresolved, active, CONSENT_LIFETIME,
                )
            if reset:
                await self._append(conn, row, "BOT", "Tourist 챗봇", EXCLUSION_RESET_REPLY)
                return await self._history(conn, cid)
            if intent:
                notice = "" if prior_bot else "\n\n" + self.rag.notice
                if intent.third_party:
                    await self._append(conn, row, "BOT", "Tourist 챗봇", LOOKUP_DENIED + notice)
                elif isinstance(intent, LookupTargetRequired):
                    prompt = (
                        EXCLUSION_DENIED if blocked
                        else EXCLUSION_CLARIFICATION if exclusions or unresolved or signal else LOOKUP_TARGET_CLARIFICATION
                    )
                    await self._append(conn, row, "BOT", "Tourist 챗봇", prompt + notice)
                else:
                    await conn.execute(
                        """INSERT INTO support.pending_lookup VALUES ($1,$2,$3,$4,$5,clock_timestamp()+$6::interval)""",
                        cid, request_id, uuid4(), intent.reservation_id, intent.confirmation, CONSENT_LIFETIME,
                    )
                    await self._append(conn, row, "BOT", "Tourist 챗봇", CONSENT_REQUIRED + notice)
                return await self._history(conn, cid)

            if number:
                await self._append(conn, row, "BOT", "Tourist 챗봇", NUMBER_WITHOUT_LOOKUP)
                return await self._history(conn, cid)

            if row["status"] == "BOT":
                previous_text = previous["text"] if previous else ""
                repeated = handoff == "none" and prior_bot is not None and normalized(previous_text) == normalized(text)
                trace = Trace("conversation", text)
                mid = None
                with trace.turn():
                    reason = None
                    if handoff == "request":
                        answer = Answer("handoff", HANDOFF)
                    elif handoff == "clarify":
                        answer = Answer("clarify", HANDOFF_CLARIFICATION)
                    elif repeated:
                        answer = Answer("handoff", "")
                    else:
                        transaction = turn_connection.set((self.pool, conn))
                        try:
                            answer = await self.rag.answer(model_safe_question(text), member.token,
                                                           model_safe_question(previous_text))
                        finally:
                            turn_connection.reset(transaction)
                    if answer.kind == "handoff":
                        reason = "같은 질문 반복" if repeated else "사용자 요청"
                        await self._handoff(conn, row, reason, text)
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
            return message(entry, include_reservation=True)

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
    async def _history(conn: Connection, cid: int, *, include_reservation=False) -> list[dict]:
        rows = await conn.fetch("SELECT * FROM support.message WHERE conversation_id=$1 ORDER BY position", cid)
        return [message(row, include_reservation=include_reservation) for row in rows]

    async def _append(self, conn: Connection, row: Record, role: str, author: str, text: str,
                      answer: Answer | None = None, *, mid: UUID | None = None, target_reply: bool = False) -> Record:
        kind = answer.kind if answer else "lookup_target_reply" if target_reply else None
        created = await conn.fetchrow(
            """INSERT INTO support.message
                 (id, conversation_id, position, role, author, text, citations, reservation, answer_kind)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *""",
            mid or uuid4(), row["id"], row["message_count"] + 1, role, author, scrub(text),
            json.dumps([citation(article) for article in answer.citations] if answer else []),
            answer.reservation.model_dump_json() if answer and answer.reservation else None,
            kind,
        )
        await conn.execute(
            "UPDATE support.conversation SET message_count=message_count+1,last_message=$2 WHERE id=$1",
            row["id"], scrub(text),
        )
        updated = await self._touch(conn, row["id"])
        await self._event(conn, updated, created)
        return updated

    @staticmethod
    async def _close_lookup_target(conn: Connection, cid: int):
        await conn.execute(
            """DELETE FROM support.pending_lookup_target
               WHERE conversation_id=$1 AND cardinality(excluded_ids)=0 AND NOT unresolved_exclusion""", cid,
        )
        await conn.execute(
            "UPDATE support.pending_lookup_target SET expires_at='-infinity' WHERE conversation_id=$1", cid,
        )

    async def _handoff(self, conn: Connection, row: Record, reason: str, summary: str):
        await self._close_lookup_target(conn, row["id"])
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
            payload.update(type="MESSAGE_CREATED", message=message(entry, include_reservation=True))
        await conn.execute(
            "INSERT INTO support.socket_event VALUES ($1,$2,$3)",
            row["id"], row["revision"], json.dumps(payload, default=datetime.isoformat, ensure_ascii=False),
        )
