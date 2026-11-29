import json
import os
from asyncio import timeout
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from time import perf_counter
from typing import Annotated, Literal

from google import genai
from google.genai.client import AsyncClient
from google.genai.types import (
    EmbedContentConfig,
    FinishReason,
    GenerateContentConfig,
    HttpOptions,
    HttpRetryOptions,
    ThinkingConfig,
    ThinkingLevel,
)
from pydantic import BaseModel, Field

INDEX_DATABASE_URL_ENV = "PROJECT_RAG_INDEX_DATABASE_URL"
WEB_DATABASE_URL_ENV = "PROJECT_RAG_WEB_DATABASE_URL"
EMBEDDING_MODEL = "gemini-embedding-001"
EMBEDDING_DIMENSIONS = 768
VERTEX_TIMEOUT_SECONDS = 30
SINGLE_ATTEMPT = HttpOptions(
    timeout=VERTEX_TIMEOUT_SECONDS * 1000,
    retry_options=HttpRetryOptions(attempts=1),
)

EmbeddingPurpose = Literal["document", "query"]
Embedder = Callable[[list[str], EmbeddingPurpose], Awaitable[list[list[float]]]]
NonBlankText = Annotated[str, Field(min_length=1, pattern=r"\S")]


@dataclass(frozen=True)
class VertexSettings:
    project: str
    embedding_model: str = EMBEDDING_MODEL
    embedding_location: str = "asia-northeast3"
    generation_model: str = "gemini-3.5-flash"
    generation_location: str = "global"

    @classmethod
    def from_env(cls) -> "VertexSettings":
        project = os.environ.get("GOOGLE_CLOUD_PROJECT")
        if not project:
            raise ValueError("Set GOOGLE_CLOUD_PROJECT to the Vertex AI project.")
        return cls(
            project=project,
            embedding_model=os.getenv(
                "PROJECT_RAG_EMBEDDING_MODEL", cls.embedding_model
            ),
            embedding_location=os.getenv(
                "PROJECT_RAG_EMBEDDING_LOCATION", cls.embedding_location
            ),
            generation_model=os.getenv(
                "PROJECT_RAG_GENERATION_MODEL", cls.generation_model
            ),
            generation_location=os.getenv(
                "PROJECT_RAG_GENERATION_LOCATION", cls.generation_location
            ),
        )

    def client(self, location: str) -> AsyncClient:
        """Create a Vertex client for use as an async context manager with ADC."""
        return genai.Client(
            vertexai=True,
            project=self.project,
            location=location,
            http_options=HttpOptions(
                api_version="v1", timeout=VERTEX_TIMEOUT_SECONDS * 1000
            ),
        ).aio


@dataclass(frozen=True)
class VertexEmbedder:
    client: AsyncClient
    model: str = EMBEDDING_MODEL

    async def embed(
        self, texts: list[str], purpose: EmbeddingPurpose
    ) -> list[list[float]]:
        config = EmbedContentConfig(
            task_type={"document": "RETRIEVAL_DOCUMENT", "query": "RETRIEVAL_QUERY"}[
                purpose
            ],
            output_dimensionality=EMBEDDING_DIMENSIONS,
            auto_truncate=purpose == "document",
            http_options=SINGLE_ATTEMPT if purpose == "query" else None,
        )
        vectors = []
        for text in texts:
            # The Vertex gemini-embedding-001 endpoint accepts one text per request.
            response = await self.client.models.embed_content(
                model=self.model, contents=text, config=config
            )
            embeddings = response.embeddings or []
            values = embeddings[0].values if len(embeddings) == 1 else None
            if values is None or len(values) != EMBEDDING_DIMENSIONS:
                raise ValueError("Vertex AI returned an unexpected embedding shape.")
            vectors.append(values)
        return vectors


class GenerationUnavailable(Exception):
    pass


@dataclass
class GenerationMetrics:
    elapsed_ms: float = 0
    finish_reason: str | None = None
    input_tokens: int | None = None
    output_tokens: int | None = None
    thinking_tokens: int | None = None
    total_tokens: int | None = None


def _vertex_schema(output: type[BaseModel]) -> dict:
    # Vertex supports only a subset of JSON Schema. Pydantic enforces the
    # string constraints locally, and draft defaults allow dropping bad citations.
    def clean(schema: dict) -> None:
        for field in ("pattern", "minLength", "maxLength", "default", "title"):
            schema.pop(field, None)
        if properties := schema.get("properties"):
            schema["required"] = list(properties)
            for child in properties.values():
                clean(child)
        for child in schema.get("$defs", {}).values():
            clean(child)
        if "items" in schema:
            clean(schema["items"])

    schema = output.model_json_schema()
    clean(schema)
    return schema


async def generate_json[Output: BaseModel](
    instructions: str,
    payload: dict,
    output: type[Output],
    *,
    max_output_tokens: int,
    metrics: GenerationMetrics | None = None,
) -> Output:
    started = perf_counter()
    try:
        config = GenerateContentConfig(
            system_instruction=instructions,
            max_output_tokens=max_output_tokens,
            thinking_config=ThinkingConfig(thinking_level=ThinkingLevel.LOW),
            response_mime_type="application/json",
            response_json_schema=_vertex_schema(output),
            http_options=SINGLE_ATTEMPT,
        )
        settings = VertexSettings.from_env()
        async with (
            timeout(VERTEX_TIMEOUT_SECONDS),
            settings.client(settings.generation_location) as client,
        ):
            response = await client.models.generate_content(
                model=settings.generation_model,
                contents=json.dumps(payload, ensure_ascii=False),
                config=config,
            )
        candidate = response.candidates[0] if response.candidates else None
        reason = candidate.finish_reason if candidate else None
        if metrics is not None:
            if usage := response.usage_metadata:
                metrics.input_tokens = usage.prompt_token_count
                metrics.output_tokens = usage.candidates_token_count
                metrics.thinking_tokens = usage.thoughts_token_count
                metrics.total_tokens = usage.total_token_count
            if reason is not None:
                metrics.finish_reason = FinishReason(reason).value
        if reason != FinishReason.STOP:
            raise ValueError("Vertex AI did not complete structured generation.")
        return output.model_validate_json(response.text or "")
    except Exception as exc:
        # ADC discovery, transport, and malformed model output use the same public state.
        raise GenerationUnavailable from exc
    finally:
        if metrics is not None:
            metrics.elapsed_ms = round((perf_counter() - started) * 1000, 1)


def vector_literal(values: list[float]) -> str:
    """Encode an embedding for a bound text parameter cast to pgvector."""
    return str(values)
