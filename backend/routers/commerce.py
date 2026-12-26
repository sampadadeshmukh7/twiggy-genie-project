"""REST adapter for the shared commerce service."""
from typing import Literal
from uuid import UUID
from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field
from fastapi.responses import StreamingResponse
import asyncio
import json
from datetime import datetime, timezone
from app.models import User
from routers.dependencies import get_current_user
from services import commerce

router = APIRouter(prefix="/api", tags=["commerce"])


class AddItem(BaseModel):
    dish_id: str
    quantity: int = Field(default=1, ge=1)


class UpdateItem(BaseModel):
    quantity: int = Field(ge=0)


@router.get("/restaurants")
async def restaurants(user: User = Depends(get_current_user), city: str | None = None,
                      cuisine: str | None = None,
                      diet: Literal["veg", "jain", "eggetarian", "nonveg"] | None = None,
                      max_price: int | None = Query(None, ge=0), min_rating: float | None = Query(None, ge=0, le=5),
                      max_eta: int | None = Query(None, ge=0), spice_level: int | None = Query(None, ge=0, le=5),
                      query: str | None = None):
    return await commerce.search_restaurants(user, city=city, cuisine=cuisine, diet=diet, max_price=max_price,
                                             min_rating=min_rating, max_eta=max_eta, spice_level=spice_level, query=query)


@router.get("/restaurants/{restaurant_id}/menu")
async def menu(restaurant_id: str, user: User = Depends(get_current_user)):
    return await commerce.restaurant_menu(user, restaurant_id)


@router.get("/cart")
async def cart(user: User = Depends(get_current_user)):
    return await commerce.view_cart(user)


@router.post("/cart/items")
async def add_item(body: AddItem, user: User = Depends(get_current_user)):
    return await commerce.add_to_cart(user, body.dish_id, body.quantity)


@router.patch("/cart/items/{item_id}")
async def update_item(item_id: UUID, body: UpdateItem, user: User = Depends(get_current_user)):
    return await commerce.update_cart_item(user, item_id, body.quantity)


@router.delete("/cart")
async def clear(user: User = Depends(get_current_user)):
    return await commerce.clear_cart(user)


@router.get("/orders/{order_id}")
async def order(order_id: UUID, user: User = Depends(get_current_user)):
    return await commerce.get_order(user, order_id)


@router.get("/orders")
async def order_history(user: User = Depends(get_current_user)):
    return await commerce.list_orders(user)


@router.get("/orders/{order_id}/stream")
async def order_stream(order_id: UUID, request: Request, user: User = Depends(get_current_user)):
    # Perform the ownership-scoped lookup before starting the response.
    initial = await commerce.get_order(user, order_id)

    async def events(request):
        previous = None
        current = initial
        while True:
            status = current["status"]
            if status != previous:
                payload = {"order_id": str(order_id), "status": status,
                           "eta_mins": current["delivery_eta_mins"],
                           "updated_at": datetime.now(timezone.utc).isoformat()}
                yield f"data: {json.dumps(payload, separators=(',', ':'))}\n\n"
                previous = status
            if status in ("DELIVERED", "CANCELLED") or await request.is_disconnected():
                break
            await asyncio.sleep(2)
            current = await commerce.get_order(user, order_id)

    return StreamingResponse(events(request), media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.post("/orders/{order_id}/cancel")
async def cancel(order_id: UUID, user: User = Depends(get_current_user)):
    return await commerce.cancel_order(user, order_id)
