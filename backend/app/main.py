from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.database import init_db
from app.routers.chat import router as chat_router
from app.routers.auth import router as auth_router
from app.routers.documents import router as documents_router
from app.routers.pipelines import executions_router, router as pipelines_router
from app.routers.projects import router as projects_router
from app.security import require_demo_access
from app.settings import get_settings


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    init_db()
    yield


app = FastAPI(title="RagKit API", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Content-Type", "Authorization"],
)
app.include_router(auth_router, prefix="/api")
app.include_router(
    documents_router,
    prefix="/api",
    dependencies=[Depends(require_demo_access)],
)
app.include_router(
    chat_router,
    prefix="/api",
    dependencies=[Depends(require_demo_access)],
)
app.include_router(
    pipelines_router,
    prefix="/api",
    dependencies=[Depends(require_demo_access)],
)
app.include_router(
    executions_router,
    prefix="/api",
    dependencies=[Depends(require_demo_access)],
)
app.include_router(
    projects_router,
    prefix="/api",
    dependencies=[Depends(require_demo_access)],
)


@app.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok", "service": "ragkit-api"}
