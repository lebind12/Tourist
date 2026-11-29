import json
import os
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Literal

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
from pydantic import BaseModel

INDEX_DATABASE_URL_ENV = "PROJECT_RAG_INDEX_DATABASE_URL"
WEB_DATABASE_URL_ENV = "PROJECT_RAG_WEB_DATABASE_URL"
EMBEDDING_MODEL = "gemini-embedding-001"
EMBEDDING_DIMENSIONS = 768
ANSWER_TOKEN_LIMIT = 800
SINGLE_ATTEMPT = HttpOptions(retry_options=HttpRetryOptions(attempts=1))

EmbeddingPurpose = Literal["document", "query"]
Embedder = Callable[[list[str], EmbeddingPurpose], Awaitable[list[list[float]]]]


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
            http_options=HttpOptions(api_version="v1", timeout=30_000),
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


async def generate_json[Output: BaseModel](
    instructions: str,
    payload: dict,
    output: type[Output],
) -> Output:
    config = GenerateContentConfig(
        system_instruction=instructions,
        max_output_tokens=ANSWER_TOKEN_LIMIT,
        thinking_config=ThinkingConfig(thinking_level=ThinkingLevel.LOW),
        response_mime_type="application/json",
        response_json_schema=output.model_json_schema(),
        http_options=SINGLE_ATTEMPT,
    )
    try:
        settings = VertexSettings.from_env()
        async with settings.client(settings.generation_location) as client:
            response = await client.models.generate_content(
                model=settings.generation_model,
                contents=json.dumps(payload, ensure_ascii=False),
                config=config,
            )
        if (
            not response.candidates
            or response.candidates[0].finish_reason != FinishReason.STOP
        ):
            raise ValueError("Vertex AI did not complete structured generation.")
        return output.model_validate_json(response.text or "")
    except Exception as exc:
        # ADC discovery, transport, and malformed model output use the same public state.
        raise GenerationUnavailable from exc


def vector_literal(values: list[float]) -> str:
    """Encode an embedding for a bound text parameter cast to pgvector."""
    return str(values)
