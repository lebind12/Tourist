from typing import Annotated

from fastapi import APIRouter, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field

from .search import Hit, SearchUnavailable, Source, SourceChanged, read_source, retrieve

NON_BLANK = r"\S"


class Problem(BaseModel):
    message: str


def _problem(status: int, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status, content=Problem(message=message).model_dump()
    )


class ProjectRagRoute(APIRoute):
    def get_route_handler(self):
        handle = super().get_route_handler()

        async def handle_project_request(request: Request) -> Response:
            try:
                return await handle(request)
            except RequestValidationError:
                return _problem(422, "요청 내용을 확인해 주세요.")
            except SearchUnavailable:
                return _problem(503, "문서 검색에 연결하지 못했어요.")

        return handle_project_request


router = APIRouter(
    prefix="/project",
    route_class=ProjectRagRoute,
    responses={422: {"model": Problem}, 503: {"model": Problem}},
)


class SearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=1000, pattern=NON_BLANK)


class SearchResponse(BaseModel):
    hits: list[Hit]


@router.post("/search", operation_id="searchProjectDocuments")
async def search_project_documents(request: SearchRequest) -> SearchResponse:
    return SearchResponse(hits=await retrieve(request.query))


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
