import asyncio
from contextlib import AsyncExitStack
from dataclasses import dataclass

import httpx
import httpx2
from google import auth, genai
from google.genai import errors, types

from .regulations import DIMENSIONS, vector_literal
from .traces import RunOptions, model_observation, run_options


class ModelUnavailable(Exception):
    pass


@dataclass
class VertexCalls:
    generation: int = 0
    embedding: int = 0


class Vertex:
    def __init__(self):
        self.calls = VertexCalls()

    async def __aenter__(self):
        credentials, project = await asyncio.to_thread(
            auth.default, scopes=["https://www.googleapis.com/auth/cloud-platform"]
        )
        if not project:
            raise ValueError("Vertex 프로젝트 ID가 없습니다")
        options = types.HttpOptions(
            api_version="v1", timeout=20000, retry_options=types.HttpRetryOptions(attempts=1),
        )
        self._generation = genai.Client(
            vertexai=True, project=project, credentials=credentials, location="global", http_options=options
        )
        self._embedding = genai.Client(
            vertexai=True, project=project, credentials=credentials,
            location="asia-northeast3", http_options=options,
        )
        async with AsyncExitStack() as stack:
            self.generation = await stack.enter_async_context(self._generation.aio)
            self.embedding = await stack.enter_async_context(self._embedding.aio)
            self._stack = stack.pop_all()
        return self

    async def __aexit__(self, *_):
        await self._stack.aclose()
        await asyncio.to_thread(self._generation.close)
        await asyncio.to_thread(self._embedding.close)

    async def embed(self, text: str, *, document: bool = False) -> list[float]:
        attempts = 0

        async def request():
            nonlocal attempts
            attempts += 1
            self.calls.embedding += 1
            model_observation(calls=attempts)
            result = await self.embedding.models.embed_content(
                model="gemini-embedding-001", contents=text,
                config=types.EmbedContentConfig(
                    output_dimensionality=DIMENSIONS,
                    task_type="RETRIEVAL_DOCUMENT" if document else "RETRIEVAL_QUERY",
                ),
            )
            values = result.embeddings[0].values if result.embeddings else []
            vector_literal(values or [])
            return values

        return await self._retry(request)

    async def generate(self, prompt: str, schema: dict | None = None) -> str:
        options = run_options.get() or RunOptions()
        config = types.GenerateContentConfig(
            seed=1042, max_output_tokens=8192 if schema is None else options.max_output_tokens,
            temperature=options.temperature,
            thinking_config=types.ThinkingConfig(
                thinking_level=options.thinking_level, include_thoughts=schema is not None,
            ),
            response_mime_type="application/json" if schema else "text/plain",
            response_json_schema=schema,
        )
        attempts = 0

        async def request():
            nonlocal attempts
            attempts += 1
            self.calls.generation += 1
            model_observation(calls=attempts)
            params = {"model": "gemini-3.5-flash", "contents": prompt, "config": config}
            if options.blocking:
                result = self._generation.models.generate_content(**params)
            else:
                result = await self.generation.models.generate_content(**params)
            first = result.candidates[0] if result.candidates else None
            parts = first.content.parts if first and first.content else []
            usage = result.usage_metadata
            model_observation(
                thoughtSummary="\n".join(part.text for part in parts or [] if part.thought and part.text),
                inputTokens=usage.prompt_token_count or 0 if usage else 0,
                outputTokens=usage.candidates_token_count or 0 if usage else 0,
                thoughtTokens=usage.thoughts_token_count or 0 if usage else 0,
                finishReason=first.finish_reason.value if first and first.finish_reason else None,
            )
            if not result.text:
                raise ModelUnavailable("Vertex 응답이 비어 있습니다")
            return result.text

        return await self._retry(request)

    @staticmethod
    async def _retry(request):
        for attempt in range(2):
            try:
                async with asyncio.timeout(22):
                    return await request()
            except errors.APIError as exc:
                if exc.code not in {429, 500, 502, 503, 504}:
                    raise ModelUnavailable(f"Vertex HTTP {exc.code}") from None
            except (TimeoutError, OSError, httpx.TransportError, httpx2.TransportError) as exc:
                model_observation(transportError=type(exc).__name__)
            if attempt == 0:
                await asyncio.sleep(0.5)
        raise ModelUnavailable("Vertex 요청 재시도 한도를 넘었습니다")
