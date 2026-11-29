from fastapi import FastAPI

from .rag.routes import router as project_rag_router

app = FastAPI()
app.include_router(project_rag_router)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
