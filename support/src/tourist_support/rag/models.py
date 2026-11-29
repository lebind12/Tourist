import os
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Literal

from google import genai
from google.genai.client import AsyncClient
from google.genai.types import EmbedContentConfig, HttpOptions

INDEX_DATABASE_URL_ENV = "PROJECT_RAG_INDEX_DATABASE_URL"
WEB_DATABASE_URL_ENV = "PROJECT_RAG_WEB_DATABASE_URL"
EMBEDDING_MODEL = "gemini-embedding-001"
EMBEDDING_DIMENSIONS = 768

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


def vector_literal(values: list[float]) -> str:
    """Encode an embedding for a bound text parameter cast to pgvector."""
    return str(values)
