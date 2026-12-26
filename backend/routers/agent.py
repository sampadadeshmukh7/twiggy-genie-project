"""Chat and explicit checkout confirmation endpoints."""
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
import json
from pydantic import BaseModel, Field
from app.models import User
from routers.dependencies import get_current_user
from agent.chat_agent import run_chat, stream_chat
from services import checkout

router = APIRouter(prefix="/api", tags=["agent"])


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=8000)
    history: list[dict] = Field(default_factory=list, max_length=50)


class ConfirmRequest(BaseModel):
    confirmation_id: UUID
    high_value_confirmed: bool = False


@router.post("/chat")
async def chat(body: ChatRequest, user: User = Depends(get_current_user)):
    try:
        return await run_chat(user, body.message, body.history)
    except KeyError as exc:
        raise HTTPException(503, "Gemini is not configured.") from exc


@router.post("/chat/stream")
async def chat_stream(body: ChatRequest, user: User = Depends(get_current_user)):
    async def events():
        try:
            async for event in stream_chat(user, body.message, body.history):
                yield f"data: {json.dumps(event, ensure_ascii=False, separators=(',', ':'))}\n\n"
        except Exception as exc:
            yield f"data: {json.dumps({'type': 'error', 'message': 'Chat stream failed'})}\n\n"
    return StreamingResponse(events(), media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.post("/orders/confirm")
async def confirm_order(body: ConfirmRequest, user: User = Depends(get_current_user)):
    return await checkout.place_order(user, body.confirmation_id, body.high_value_confirmed)


@router.post("/orders/prepare")
async def prepare_order(user: User = Depends(get_current_user)):
    return await checkout.prepare_order(user)
