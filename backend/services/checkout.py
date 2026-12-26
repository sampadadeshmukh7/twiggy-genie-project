"""Transactional order confirmation and placement."""
from datetime import datetime, timedelta, timezone
from sqlalchemy import delete, select
from app.database import Session
from app.models import Dish, Restaurant, CartItem, Order, OrderConfirmation
from services import commerce, guardrails
from services.timing import timed


async def validate_cart(session, user):
    rows = await commerce.cart_details(session, user)
    if not rows:
        raise commerce.CommerceError("empty_cart", "Cart is empty.", 409)
    restaurant_id = rows[0][0].restaurant_id
    if any(row.restaurant_id != restaurant_id for row, _, _ in rows):
        raise commerce.CommerceError("restaurant_mismatch", "Cart contains multiple restaurants.", 409)
    commerce.require_open(rows[0][2])
    for row, dish, _ in rows:
        if not dish or dish.restaurant_id != restaurant_id:
            raise commerce.CommerceError("invalid_cart", "Cart contains an invalid dish.", 409)
        guardrails.require_dish(user, dish)
    return restaurant_id, await commerce.cart_summary(session, user, rows)


@timed
async def prepare_order(user, max_total=None, confirm_over_budget=False):
    async with Session.begin() as session:
        await commerce.lock_cart(session, user)
        restaurant_id, summary = await validate_cart(session, user)
        guardrails.require_budget(user, summary["total"], max_total, confirm_over_budget)
        budget_limit = user.default_budget if max_total is None else max_total
        expires = datetime.now(timezone.utc) + timedelta(minutes=10)
        confirmation = OrderConfirmation(user_id=user.id, restaurant_id=restaurant_id,
            cart_hash=guardrails.cart_hash(summary["items"]), total_amount=summary["total"],
            requires_high_value_confirm=summary["total"] > 2000, expires_at=expires)
        session.add(confirmation)
        await session.flush()
        return {"confirmation_id": str(confirmation.id), "items": summary["items"],
                "subtotal": summary["subtotal"], "delivery_fee": summary["delivery_fee"],
                "tax": summary["tax"], "total_amount": summary["total"],
                "delivery_eta_mins": summary["delivery_eta_mins"], "expires_at": expires.isoformat(),
                "requires_high_value_confirm": confirmation.requires_high_value_confirm,
                "over_budget": summary["total"] > budget_limit,
                "budget_amount": budget_limit,
                "over_budget_by": max(0, summary["total"] - budget_limit)}


@timed
async def place_order(user, confirmation_id, high_value_confirmed=False):
    async with Session.begin() as session:
        await commerce.lock_cart(session, user)
        confirmation = await session.scalar(select(OrderConfirmation).where(
            OrderConfirmation.id == confirmation_id, OrderConfirmation.user_id == user.id).with_for_update())
        if not confirmation:
            raise commerce.CommerceError("not_found", "Confirmation not found.", 404)
        # Check expiry, reuse and the high-value requirement before reading the cart.
        guardrails.validate_confirmation(confirmation, user, confirmation.cart_hash, high_value_confirmed)
        restaurant_id, summary = await validate_cart(session, user)
        guardrails.validate_confirmation(confirmation, user, guardrails.cart_hash(summary["items"]), high_value_confirmed)
        if restaurant_id != confirmation.restaurant_id or summary["total"] != confirmation.total_amount:
            raise commerce.CommerceError("cart_changed", "Cart total changed. Prepare the order again.", 409)
        confirmation.used = True
        items = [{k: v for k, v in item.items() if k != "id"} for item in summary["items"]]
        order = Order(user_id=user.id, restaurant_id=restaurant_id, items=items,
                      total_amount=summary["total"], delivery_eta_mins=summary["delivery_eta_mins"], status="PLACED")
        session.add(order)
        await session.execute(delete(CartItem).where(CartItem.user_id == user.id))
        await session.flush()
        return {"order_id": str(order.id), "status": "PLACED", "items": items,
                "total_amount": order.total_amount, "delivery_eta_mins": order.delivery_eta_mins}
