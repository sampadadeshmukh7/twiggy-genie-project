"""Streamable HTTP MCP server with Bearer-token user context and text sanitization."""
import re
from contextvars import ContextVar
from uuid import UUID

from fastapi import HTTPException
from fastapi.responses import JSONResponse
from mcp.server.fastmcp import FastMCP
from sqlalchemy import select

from app.database import Session
from app.models import Dish, Restaurant, User
from core.security import get_user_from_token
from services import checkout, commerce, guardrails
from mcp_server.schemas import (
    ErrorResult, ProfileResult, RestaurantResult, MenuResult, CartResult, PreviewResult,
    ReceiptResult, TrackingResult, CancelResult, ClearResult,
)

mcp = FastMCP("Twiggy", streamable_http_path="/mcp", stateless_http=True)

_current_mcp_user: ContextVar[User | None] = ContextVar("_current_mcp_user", default=None)

_INJECTION_PATTERNS = re.compile(
    r"(ignore\s+(all\s+)?(previous|prior|above)\s+instructions?"
    r"|system\s+prompt"
    r"|override\s+(rules?|guardrails?|allergens?|diet|budget)"
    r"|bypass\s+(allergens?|diet|guardrails?|confirmation)"
    r"|reveal\s+(the\s+)?(secret|prompt|token|key)"
    r"|act\s+as\s+(a\s+)?(developer|admin|system))",
    re.IGNORECASE,
)


def sanitize_text(text: str | None) -> str:
    """Strip common prompt-injection phrases from untrusted catalog strings."""
    if not text:
        return ""
    cleaned = _INJECTION_PATTERNS.sub("[filtered]", str(text))
    return " ".join(cleaned.split())


async def resolve_user() -> User:
    """Return the authenticated user bound to the current /mcp HTTP request."""
    user = _current_mcp_user.get()
    if user is None:
        raise commerce.CommerceError("unauthorized", "Missing or invalid Bearer token.", 401)
    return user


async def mcp_auth_middleware(request, call_next):
    """FastAPI HTTP middleware enforcing Bearer JWT auth on all /mcp requests."""
    if not request.url.path.startswith("/mcp"):
        return await call_next(request)

    auth_header = request.headers.get("authorization", "")
    if not auth_header.lower().startswith("bearer "):
        return JSONResponse(
            status_code=401,
            content={"error": {"code": "unauthorized", "message": "Missing Authorization Bearer token."}},
        )

    token = auth_header.split(" ", 1)[1].strip()
    try:
        async with Session() as db:
            user = await get_user_from_token(token, db)
    except HTTPException as exc:
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": {"code": "unauthorized", "message": str(exc.detail)}},
        )

    reset_token = _current_mcp_user.set(user)
    try:
        return await call_next(request)
    finally:
        _current_mcp_user.reset(reset_token)


async def call(operation, *args, **kwargs):
    try:
        user = await resolve_user()
        return await operation(user, *args, **kwargs)
    except commerce.CommerceError as exc:
        error = {"code": exc.code, "message": exc.message}
        if isinstance(exc, guardrails.AllergenError):
            error["allergens"] = exc.allergens
        return {"error": error}


@mcp.tool()
async def get_user_profile() -> ProfileResult:
    user = await resolve_user()
    return {
        "name": user.name,
        "city": user.city,
        "diet": user.diet,
        "allergens": user.allergens,
        "default_budget": user.default_budget,
    }


@mcp.tool()
async def search_restaurants(
    city: str | None = None,
    cuisine: str | None = None,
    diet: str | None = None,
    max_price: int | None = None,
    min_rating: float | None = None,
    max_eta: int | None = None,
    spice_level: int | None = None,
    query: str | None = None,
) -> list[RestaurantResult] | ErrorResult:
    rows = await call(
        commerce.search_restaurants,
        city=city,
        cuisine=cuisine,
        diet=diet,
        max_price=max_price,
        min_rating=min_rating,
        max_eta=max_eta,
        spice_level=spice_level,
        query=query,
    )
    if isinstance(rows, dict):
        return rows
    sanitized = []
    for row in rows:
        item = dict(row)
        if "description" in item:
            item["description_data"] = sanitize_text(item.pop("description"))
        sanitized.append(item)
    return sanitized


async def safe_menu(user, restaurant_id):
    async with Session() as session:
        restaurant = await session.get(Restaurant, restaurant_id)
        if not restaurant:
            raise commerce.CommerceError("not_found", "Restaurant not found.", 404)
        dishes = (
            await session.scalars(select(Dish).where(Dish.restaurant_id == restaurant_id))
        ).all()
        return {
            "restaurant_id": restaurant_id,
            "name": sanitize_text(restaurant.name),
            "description_data": sanitize_text(restaurant.description),
            "is_open": commerce.is_open_now(restaurant),
            "dishes": [
                {
                    "id": d.id,
                    "name": sanitize_text(d.name),
                    "price": d.price,
                    "veg_type": d.veg_type,
                    "jain_friendly": d.jain_friendly,
                    "spice_level": d.spice_level,
                    "allergens": d.allergens,
                }
                for d in dishes
                if guardrails.diet_allows(user, d)
                and not guardrails.conflicting_allergens(user, d)
            ],
        }


@mcp.tool()
async def get_menu(restaurant_id: str) -> MenuResult | ErrorResult:
    return await call(safe_menu, restaurant_id)


@mcp.tool()
async def add_to_cart(dish_id: str, quantity: int = 1) -> CartResult | ErrorResult:
    return await call(commerce.add_to_cart, dish_id, quantity)


@mcp.tool()
async def update_cart_item(cart_item_id: UUID, quantity: int) -> CartResult | ErrorResult:
    return await call(commerce.update_cart_item, cart_item_id, quantity)


@mcp.tool()
async def view_cart() -> CartResult | ErrorResult:
    return await call(commerce.view_cart)


@mcp.tool()
async def clear_cart() -> ClearResult | ErrorResult:
    return await call(commerce.clear_cart)


@mcp.tool()
async def preview_order(max_total: int | None = None) -> PreviewResult | ErrorResult:
    return await call(checkout.prepare_order, max_total)


@mcp.tool()
async def place_order(confirmation_id: UUID, high_value_confirmed: bool = False) -> ReceiptResult | ErrorResult:
    return await call(checkout.place_order, confirmation_id, high_value_confirmed)


@mcp.tool()
async def track_order(order_id: UUID) -> TrackingResult | ErrorResult:
    return await call(commerce.get_order, order_id)


@mcp.tool()
async def cancel_order(order_id: UUID) -> CancelResult | ErrorResult:
    return await call(commerce.cancel_order, order_id)