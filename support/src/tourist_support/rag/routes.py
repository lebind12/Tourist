from typing import Annotated

from fastapi import APIRouter, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field

from .chat import ChatResponse, InputText, Turn, answer
from .limits import RateLimitExceeded, RateLimitUnavailable, enforce_rate_limit
from .search import (
    PublicHit,
    SearchUnavailable,
    Source,
    SourceChanged,
    read_source,
    retrieve,
)

NON_BLANK = r"\S"


class Problem(BaseModel):
    message: str


def _problem(
    status: int, message: str, headers: dict[str, str] | None = None
) -> JSONResponse:
    return JSONResponse(
        status_code=status,
        content=Problem(message=message).model_dump(),
        headers=headers,
    )


class ProjectRagRoute(APIRoute):
    def get_route_handler(self):
        handle = super().get_route_handler()

        async def handle_project_request(request: Request) -> Response:
            try:
                return await handle(request)
            except RequestValidationError:
                return _problem(422, "요청 내용을 확인해 주세요.")
            except RateLimitExceeded as exc:
                return _problem(
                    429,
                    "잠시 후 다시 시도해 주세요.",
                    {"Retry-After": str(exc.retry_after)},
                )
            except (SearchUnavailable, RateLimitUnavailable):
                return _problem(503, "문서 검색에 연결하지 못했어요.")

        return handle_project_request


router = APIRouter(
    prefix="/project",
    route_class=ProjectRagRoute,
    responses={422: {"model": Problem}, 503: {"model": Problem}},
)


class SearchRequest(BaseModel):
    query: InputText


class SearchResponse(BaseModel):
    hits: list[PublicHit]


class ChatRequest(BaseModel):
    question: InputText
    history: list[Turn] = Field(max_length=6)


LIMIT_RESPONSE = {
    429: {
        "model": Problem,
        "description": "Request limit exceeded.",
        "headers": {
            "Retry-After": {
                "required": True,
                "schema": {"type": "integer", "minimum": 1},
            }
        },
    }
}


async def _check_limit(request: Request) -> None:
    # The ASGI server resolves forwarded addresses only for its trusted proxies.
    await enforce_rate_limit(request.client.host if request.client else "")


@router.post("/search", operation_id="searchProjectDocuments", responses=LIMIT_RESPONSE)
async def search_project_documents(
    body: SearchRequest, request: Request
) -> SearchResponse:
    await _check_limit(request)
    return SearchResponse(hits=await retrieve(body.query))


@router.post(
    "/chat",
    operation_id="chatAboutProject",
    responses=LIMIT_RESPONSE,
)
async def chat_about_project(body: ChatRequest, request: Request) -> ChatResponse:
    await _check_limit(request)
    return await answer(body.question, body.history)


SourceParameter = Annotated[str, Query(min_length=1, pattern=NON_BLANK)]


@router.get(
    "/source",
    operation_id="readProjectSource",
    response_model=Source,
    responses={404: {"model": Problem}, 409: {"model": SourceChanged}},
)
async def read_project_source(
    path: SourceParameter, version: SourceParameter, section: SourceParameter
) -> Source | JSONResponse:
    result = await read_source(path, version, section)
    if result is None:
        return _problem(404, "이 출처는 더 이상 공개되지 않아요.")
    if isinstance(result, SourceChanged):
        return JSONResponse(status_code=409, content=result.model_dump())
    return result
