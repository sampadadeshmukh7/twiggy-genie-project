"""Shared commerce operations. Each operation owns its database session."""
from datetime import datetime, time, timezone
from math import asin, cos, radians, sin, sqrt
from zoneinfo import ZoneInfo
from sqlalchemy import delete, select, func, or_, cast, Float
from services.timing import timed
from collections import Counter
import logging
from app.database import Session
from app.models import User, Restaurant, Dish, CartItem, Order

LOCAL = ZoneInfo("Asia/Kolkata")
logger = logging.getLogger("twiggy.services.commerce")
GENERIC_CUISINES = {"veg", "vegetarian", "nonveg", "non-veg", "jain", "egg", "spicy",
                    "food", "options", "khana", "dinner", "lunch", "breakfast", "any", "all"}


class CommerceError(Exception):
    def __init__(self, code: str, message: str, status: int = 400):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


def haversine(lat1, lng1, lat2, lng2):
    a, b = radians(lat1), radians(lat2)
    h = sin((b-a)/2)**2 + cos(a)*cos(b)*sin(radians(lng2-lng1)/2)**2
    return 6371 * 2 * asin(min(1, sqrt(h)))


def eta(prep_minutes, distance_km):
    return round(prep_minutes + round(distance_km * 4) + 5)


def is_open_now(restaurant, now=None):
    if not restaurant.is_open:
        return False
    now = now or datetime.now(timezone.utc)
    local = now.astimezone(LOCAL).time().replace(tzinfo=None)
    try:
        start, end = (time.fromisoformat(t) for t in restaurant.open_hours.split("-"))
    except ValueError:
        return False
    return start <= local < end if start < end else local >= start or local < end


def order_status(created_at, now=None):
    now = now or datetime.now(timezone.utc)
    elapsed = max(0, (now - created_at).total_seconds())
    for limit, status in ((15, "PLACED"), (30, "ACCEPTED"), (60, "PREPARING"), (90, "OUT_FOR_DELIVERY")):
        if elapsed < limit:
            return status
    return "DELIVERED"


def matches_diet(dish, diet):
    if diet == "jain":
        return dish.jain_friendly
    if diet == "veg":
        return dish.veg_type == "veg"
    if diet == "eggetarian":
        return dish.veg_type in ("veg", "egg")
    return True


def dish_data(dish, distance):
    return {k: getattr(dish, k) for k in ("id", "restaurant_id", "name", "veg_type", "jain_friendly",
            "spice_level", "price", "prep_minutes", "rating", "allergens")} | {
            "delivery_eta_mins": eta(dish.prep_minutes, distance)}


def sql_distance(user):
    a, b = func.radians(user.lat), func.radians(Restaurant.lat)
    h = (func.pow(func.sin((b-a)/2), 2) + func.cos(a)*func.cos(b) *
         func.pow(func.sin(func.radians(Restaurant.lng-user.lng)/2), 2))
    return 12742 * func.asin(func.least(1.0, func.sqrt(h)))


@timed
async def search_restaurants(user: User, *, city=None, cuisine=None, diet=None, max_price=None,
                             min_rating=None, max_eta=None, spice_level=None, query=None):
    if cuisine and cuisine.strip().casefold() in GENERIC_CUISINES:
        cuisine = None
    logger.info("search_restaurants args=%r", {"city": city or user.city, "cuisine": cuisine,
        "diet": diet, "max_price": max_price, "min_rating": min_rating, "max_eta": max_eta,
        "spice_level": spice_level, "query": query})
    R, D = Restaurant, Dish
    stmt = (select(R, func.avg(D.prep_minutes), func.array_agg(D.id))
            .join(D, D.restaurant_id == R.id).where(R.city == (city or user.city))
            .group_by(R.id))
    if cuisine:
        stmt = stmt.where(func.lower(R.cuisine) == cuisine.lower())
    if min_rating is not None:
        stmt = stmt.where(R.rating >= min_rating)
    if max_price is not None:
        stmt = stmt.where(D.price <= max_price)
    if spice_level is not None:
        stmt = stmt.where(D.spice_level == spice_level)
    if diet == "jain":
        stmt = stmt.where(D.jain_friendly.is_(True))
    elif diet == "veg":
        stmt = stmt.where(D.veg_type == "veg")
    elif diet == "eggetarian":
        stmt = stmt.where(D.veg_type.in_(("veg", "egg")))
    if query:
        stmt = stmt.where(or_(R.name.icontains(query, autoescape=True),
                              R.cuisine.icontains(query, autoescape=True),
                              D.name.icontains(query, autoescape=True)))
    if max_eta is not None:
        travel = func.round(cast(sql_distance(user) * 4, Float))
        stmt = stmt.where(D.prep_minutes + travel + 5 <= max_eta)
    stmt = stmt.order_by(R.is_open.desc())
    async with Session() as session:
        pairs = (await session.execute(stmt)).all()
    results = []
    for r, average_prep, dish_ids in pairs:
        distance = haversine(user.lat, user.lng, r.lat, r.lng)
        results.append({"id": r.id, "name": r.name, "city": r.city, "cuisine": r.cuisine,
                        "description": r.description, "open_hours": r.open_hours,
                        "is_open": is_open_now(r), "rating": r.rating, "price_band": r.price_band,
                        "distance_km": round(distance, 2),
                        "delivery_eta_mins": eta(float(average_prep), distance),
                        "matching_dish_ids": dish_ids})
    logger.info("search_restaurants rows_returned=%d", len(results))
    return sorted(results, key=lambda r: not r["is_open"])


@timed
async def restaurant_menu(user: User, restaurant_id: str):
    async with Session() as session:
        r = await session.get(Restaurant, restaurant_id)
        if not r:
            raise CommerceError("not_found", "Restaurant not found.", 404)
        distance = haversine(user.lat, user.lng, r.lat, r.lng)
        dishes = (await session.scalars(select(Dish).where(Dish.restaurant_id == r.id))).all()
        return {"restaurant_id": r.id, "is_open": is_open_now(r), "open_hours": r.open_hours,
                "distance_km": round(distance, 2), "dishes": [dish_data(d, distance) for d in dishes]}


def require_open(restaurant):
    if not restaurant:
        raise CommerceError("not_found", "Restaurant not found.", 404)
    if not is_open_now(restaurant):
        raise CommerceError("restaurant_closed", "Restaurant is closed.", 409)


async def lock_cart(session, user):
    await session.execute(select(User.id).where(User.id == user.id).with_for_update())


async def cart_rows(session, user):
    return (await session.scalars(select(CartItem).where(CartItem.user_id == user.id))).all()


async def cart_details(session, user):
    stmt = (select(CartItem, Dish, Restaurant)
            .join(Dish, Dish.id == CartItem.dish_id)
            .join(Restaurant, Restaurant.id == CartItem.restaurant_id)
            .where(CartItem.user_id == user.id))
    return (await session.execute(stmt)).all()


async def cart_summary(session, user, rows=None):
    if rows is None:
        rows = await cart_details(session, user)
    items, subtotal, prep, distance = [], 0, 0, 0
    for row, dish, r in rows:
        distance = haversine(user.lat, user.lng, r.lat, r.lng)
        prep = max(prep, dish.prep_minutes)
        subtotal += dish.price * row.quantity
        items.append({"id": str(row.id), "dish_id": dish.id, "name": dish.name,
                      "restaurant_id": r.id, "quantity": row.quantity, "unit_price": dish.price,
                      "line_total": dish.price * row.quantity})
    fee = 40 if items else 0
    tax = round(subtotal * 0.05)
    return {"items": items, "subtotal": subtotal, "delivery_fee": fee, "tax": tax,
            "total": subtotal + fee + tax, "delivery_eta_mins": eta(prep, distance) if items else 0}


@timed
async def view_cart(user: User):
    async with Session() as session:
        return await cart_summary(session, user)


@timed
async def clear_cart(user: User):
    async with Session.begin() as session:
        await lock_cart(session, user)
        for row in await cart_rows(session, user):
            require_open(await session.get(Restaurant, row.restaurant_id))
        await session.execute(delete(CartItem).where(CartItem.user_id == user.id))
    return {"cleared": True}


@timed
async def add_to_cart(user: User, dish_id: str, quantity: int = 1):
    if quantity < 1:
        raise CommerceError("invalid_quantity", "Quantity must be positive.")
    async with Session.begin() as session:
        await lock_cart(session, user)
        dish = await session.get(Dish, dish_id)
        if not dish:
            raise CommerceError("not_found", "Dish not found.", 404)
        from services.guardrails import require_dish
        require_dish(user, dish)
        require_open(await session.get(Restaurant, dish.restaurant_id))
        rows = await cart_rows(session, user)
        if any(row.restaurant_id != dish.restaurant_id for row in rows):
            raise CommerceError("restaurant_mismatch", "Clear the cart before switching restaurants.", 409)
        existing = next((row for row in rows if row.dish_id == dish.id), None)
        if existing:
            existing.quantity += quantity
        else:
            session.add(CartItem(user_id=user.id, restaurant_id=dish.restaurant_id, dish_id=dish.id, quantity=quantity))
        await session.flush()
        return await cart_summary(session, user)


@timed
async def update_cart_item(user: User, item_id, quantity: int):
    if quantity < 0:
        raise CommerceError("invalid_quantity", "Quantity cannot be negative.")
    async with Session.begin() as session:
        await lock_cart(session, user)
        row = await session.scalar(select(CartItem).where(CartItem.id == item_id, CartItem.user_id == user.id))
        if not row:
            raise CommerceError("not_found", "Cart item not found.", 404)
        require_open(await session.get(Restaurant, row.restaurant_id))
        if quantity == 0:
            await session.delete(row)
        else:
            row.quantity = quantity
        await session.flush()
        return await cart_summary(session, user)


def current_status(order):
    return "CANCELLED" if order.cancelled_at or order.status == "CANCELLED" else order_status(order.created_at)


@timed
async def get_order(user: User, order_id):
    async with Session() as session:
        order = await session.scalar(select(Order).where(Order.id == order_id, Order.user_id == user.id))
        if not order:
            raise CommerceError("not_found", "Order not found.", 404)
        return {"id": str(order.id), "status": current_status(order), "items": order.items,
                "total_amount": order.total_amount, "delivery_eta_mins": order.delivery_eta_mins}


@timed
async def list_orders(user: User):
    async with Session() as session:
        orders = (await session.scalars(
            select(Order).where(Order.user_id == user.id).order_by(Order.created_at.desc())
        )).all()
    return [{"id": str(order.id), "status": current_status(order), "items": order.items,
             "total_amount": order.total_amount, "delivery_eta_mins": order.delivery_eta_mins,
             "created_at": order.created_at.isoformat()} for order in orders]


@timed
async def cancel_order(user: User, order_id):
    async with Session.begin() as session:
        order = await session.scalar(select(Order).where(Order.id == order_id, Order.user_id == user.id).with_for_update())
        if not order:
            raise CommerceError("not_found", "Order not found.", 404)
        require_open(await session.get(Restaurant, order.restaurant_id))
        status = current_status(order)
        if status not in ("PLACED", "ACCEPTED"):
            raise CommerceError("cannot_cancel", f"Cannot cancel an order in {status} status.", 409)
        order.status = "CANCELLED"
        order.cancelled_at = datetime.now(timezone.utc)
        return {"id": str(order.id), "status": "CANCELLED"}


@timed
async def get_user_preference_memory(user: User) -> dict:
    """Summarize the ten most recent completed or active orders in one query."""
    stmt = (select(Order.items, Restaurant.name)
            .join(Restaurant, Restaurant.id == Order.restaurant_id)
            .where(Order.user_id == user.id, Order.status != "CANCELLED",
                   Order.cancelled_at.is_(None))
            .order_by(Order.created_at.desc())
            .limit(10))
    async with Session() as session:
        rows = (await session.execute(stmt)).all()
    if not rows:
        return {"favorite_restaurant": None, "favorite_dishes": [], "last_order": None}
    restaurant_counts = Counter()
    dish_counts = Counter()
    last_items, last_restaurant = rows[0]
    for items, restaurant_name in rows:
        restaurant_counts[restaurant_name] += 1
        for item in items or []:
            name = item.get("name")
            if name:
                dish_counts[name] += int(item.get("quantity", 1))
    last_order = {"restaurant": last_restaurant,
                  "dishes": [item["name"] for item in last_items or [] if item.get("name")]}
    return {"favorite_restaurant": restaurant_counts.most_common(1)[0][0],
            "favorite_dishes": [{"name": name, "count": count}
                                for name, count in dish_counts.most_common(3)],
            "last_order": last_order}
