import json
import os
import re
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID, uuid4

from asyncpg import Connection, Pool
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.trace import Status, StatusCode
from pydantic import BaseModel, ConfigDict, Field

STAGES = ("embedding", "search", "prompt", "model", "tool", "grounding", "outcome")
OPS = {"embedding": "embeddings", "model": "generate_content", "tool": "execute_tool"}
SECRET = re.compile(
    r"\beyJ[\w-]+\.[\w-]+\.[\w-]+\b|\bBearer\s+[\w./+=-]+|"
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----",
    re.IGNORECASE | re.DOTALL,
)
provider = TracerProvider(resource=Resource.create({"service.name": "support", "service.namespace": "tourist"}))
tracer = provider.get_tracer("tourist.support")
active_step: ContextVar[dict | None] = ContextVar("active_step", default=None)


def enable_otlp():
    if not (os.getenv("OTEL_EXPORTER_OTLP_ENDPOINT") or os.getenv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT")):
        return
    protocol = os.getenv("OTEL_EXPORTER_OTLP_TRACES_PROTOCOL", os.getenv("OTEL_EXPORTER_OTLP_PROTOCOL", "http/protobuf"))
    if protocol == "grpc":
        from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import (
            OTLPSpanExporter,
        )
    elif protocol == "http/protobuf":
        from opentelemetry.exporter.otlp.proto.http.trace_exporter import (
            OTLPSpanExporter,
        )
    else:
        raise ValueError("Unsupported OTLP traces protocol")
    provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))


def scrub(value):
    if isinstance(value, str):
        return SECRET.sub("[비밀값]", value)
    if isinstance(value, dict):
        return {key: scrub(part) for key, part in value.items()}
    if isinstance(value, list):
        return [scrub(part) for part in value]
    return value


class RunOptions(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    k: int = Field(default=5, ge=1, le=15)
    temperature: float | None = Field(default=None, ge=0, le=2)
    max_output_tokens: int = Field(default=1024, alias="maxOutputTokens", ge=256, le=8192)
    thinking_level: Literal["LOW", "MEDIUM", "HIGH"] = Field("LOW", alias="thinkingLevel")
    blocking: bool = False


run_options: ContextVar[RunOptions | None] = ContextVar("run_options", default=None)
active_trace: ContextVar["Trace | None"] = ContextVar("active_trace", default=None)


def model_observation(**values):
    if (step := active_step.get()) is not None:
        step.update(values)


@dataclass
class Trace:
    source: Literal["conversation", "lab", "evaluation"]
    question: str
    emit: Callable[[dict], None] | None = None
    id: UUID = field(default_factory=uuid4)
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))
    stages: list[dict] = field(default_factory=list)
    evaluation_id: str | None = None

    @contextmanager
    def turn(self) -> Iterator[None]:
        with tracer.start_as_current_span("invoke_agent tourist-support", attributes={
            "gen_ai.operation.name": "invoke_agent", "gen_ai.agent.name": "tourist-support",
            "tourist.trace.id": str(self.id),
        }, record_exception=False, set_status_on_exception=False):
            marker = active_trace.set(self)
            try:
                yield
            finally:
                active_trace.reset(marker)

    @contextmanager
    def step(self, name: str, **safe) -> Iterator[dict]:
        for missing in STAGES[len(self.stages):STAGES.index(name)]:
            self._add(missing, "skipped", 0, {}, {})
        details: dict = {}
        marker = active_step.set(details)
        start = time.perf_counter()
        status = "ok"
        with tracer.start_as_current_span(
            name, attributes={"tourist.trace.id": str(self.id)},
            record_exception=False, set_status_on_exception=False,
        ) as span:
            if name in OPS:
                span.set_attribute("gen_ai.operation.name", OPS[name])
            if name in {"embedding", "model"}:
                span.set_attribute("gen_ai.provider.name", "gcp.vertex_ai")
                span.set_attribute("gen_ai.request.model", safe["model"])
            if name == "tool":
                span.set_attribute("gen_ai.tool.name", "read_member_reservation")
            try:
                yield details
            except BaseException as error:
                status = "error"
                details["error"] = type(error).__name__
                span.set_status(Status(StatusCode.ERROR))
                span.set_attribute("error.type", type(error).__name__)
                raise
            finally:
                for key, attribute in (
                    ("inputTokens", "gen_ai.usage.input_tokens"),
                    ("outputTokens", "gen_ai.usage.output_tokens"),
                    ("thoughtTokens", "gen_ai.usage.reasoning.output_tokens"),
                ):
                    if isinstance(details.get(key), int):
                        span.set_attribute(attribute, details[key])
                active_step.reset(marker)
                if details.get("passed") is False and status == "ok":
                    status = "failed"
                    span.set_status(Status(StatusCode.ERROR))
                public = {key: details[key] for key in (
                    "rankings", "inputTokens", "outputTokens", "thoughtTokens", "calls", "finishReason",
                    "passed", "found", "evidenceInSearch", "numbersMatch",
                ) if key in details}
                self._add(name, status, round((time.perf_counter() - start) * 1000), safe | public, details)

    def _add(self, name, status, ms, summary, details):
        entry = {"name": name, "status": status, "durationMs": ms, "summary": scrub(summary)}
        if details:
            entry["details"] = scrub(details)
        self.stages.append(entry)
        if self.emit:
            self.emit({"type": "stage", "traceId": str(self.id), "stage": entry})

    def finish(self, kind: str, answer: str, handoff: str | None = None, citations: tuple = ()):
        seen = {stage["name"] for stage in self.stages}
        for name in STAGES[:-1]:
            if name not in seen:
                self._add(name, "skipped", 0, {}, {})
        metadata = {"kind": kind, "citationNumbers": [article.number for article in citations]}
        if handoff:
            metadata["handoff"] = handoff
        with tracer.start_as_current_span("outcome", attributes={"tourist.trace.id": str(self.id)}) as span:
            status = "error" if kind in {"error", "unavailable"} else "ok"
            if status == "error":
                span.set_status(Status(StatusCode.ERROR))
            self._add("outcome", status, 0, metadata, {"answer": answer})

    async def save(self, db: Pool | Connection, cid: int | None = None, mid: UUID | None = None):
        await db.execute(
            """INSERT INTO support.turn_trace
                 (id, source, conversation_id, message_id, created_at, question, stages, evaluation_id)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8)""",
            self.id, self.source, cid, mid, self.created_at, scrub(self.question),
            json.dumps(self.stages, ensure_ascii=False), self.evaluation_id,
        )


def trace_summary(row, *, full: bool):
    return {
        "id": str(row["id"]), "source": row["source"],
        "createdAt": row["created_at"].isoformat(),
        "conversationId": str(row["conversation_id"]) if row["conversation_id"] is not None else None,
        "messageId": str(row["message_id"]) if row["message_id"] else None,
        "question": row["question"] if full else None,
    }


def trace_detail(row, *, full: bool):
    stages = json.loads(row["stages"])
    if not full:
        for stage in stages:
            stage.pop("details", None)
    return trace_summary(row, full=full) | {"stages": stages}
