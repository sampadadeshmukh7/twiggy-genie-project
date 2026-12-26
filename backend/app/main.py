"""FastAPI application entry point for Twiggy Commerce API."""

import os
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .database import create_tables, engine
from mcp_server.server import mcp, mcp_auth_middleware
from routers.agent import router as agent_router
from routers.auth import router as auth_router
from routers.commerce import router as commerce_router
from routers.group_orders import router as group_orders_router
from services.commerce import CommerceError

mcp_app = mcp.streamable_http_app()

raw_origins = os.getenv(
    "CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"
)
allowed_origins = [o.strip().rstrip("/") for o in raw_origins.split(",") if o.strip()]


@asynccontextmanager
async def lifespan(app: FastAPI):
    await create_tables()
    try:
        async with mcp.session_manager.run():
            yield
    finally:
        await engine.dispose()


app = FastAPI(title="Twiggy Commerce API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.middleware("http")(mcp_auth_middleware)


@app.get("/health")
async def health():
    return {"status": "ok"}


app.include_router(auth_router)
app.include_router(commerce_router)
app.include_router(agent_router)
app.include_router(group_orders_router)
app.mount("/", mcp_app)


@app.exception_handler(CommerceError)
async def commerce_error_handler(request, exc: CommerceError):
    return JSONResponse(
        status_code=exc.status,
        content={"error": {"code": exc.code, "message": exc.message}},
    )