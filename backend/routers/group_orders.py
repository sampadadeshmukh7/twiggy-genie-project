"""REST endpoints for shareable Group Orders."""
import secrets
import string
from collections import defaultdict
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import delete, select

from app.database import Session
from app.models import CartItem, Dish, GroupOrder, GroupOrderItem, Restaurant, User
from routers.dependencies import get_current_user
from services import commerce
from services.commerce import CommerceError

router = APIRouter(prefix="/api/group-orders", tags=["group-orders"])
CODE_ALPHABET = string.ascii_letters + string.digits


class CreateGroupOrderBody(BaseModel):
    restaurant_id: str | None = None


class AddGroupItemBody(BaseModel):
    dish_id: str
    quantity: int = Field(default=1, ge=1, le=20)
    added_by_name: str = Field(min_length=1, max_length=100)


def _generate_code(length: int = 8) -> str:
    return "".join(secrets.choice(CODE_ALPHABET) for _ in range(length))


async def _serialize_group(session, group: GroupOrder, include_menu: bool = False) -> dict:
    restaurant = await session.get(Restaurant, group.restaurant_id)
    rows = (
        await session.execute(
            select(GroupOrderItem, Dish)
            .join(Dish, GroupOrderItem.dish_id == Dish.id)
            .where(GroupOrderItem.group_code == group.code)
            .order_by(GroupOrderItem.created_at.asc())
        )
    ).all()

    items = []
    subtotal = 0
    for item, dish in rows:
        line_total = dish.price * item.quantity
        subtotal += line_total
        items.append(
            {
                "id": str(item.id),
                "dish_id": dish.id,
                "name": dish.name,
                "dish_name": dish.name,
                "unit_price": dish.price,
                "price": dish.price,
                "quantity": item.quantity,
                "line_total": line_total,
                "added_by_name": item.added_by_name,
            }
        )

    delivery_fee = 40 if items else 0
    tax = round(subtotal * 0.05) if items else 0
    total = subtotal + delivery_fee + tax

    payload = {
        "code": group.code,
        "share_path": f"/group/{group.code}",
        "status": group.status,
        "restaurant_id": group.restaurant_id,
        "restaurant_name": restaurant.name if restaurant else "",
        "city": restaurant.city if restaurant else "",
        "is_open": restaurant.is_open if restaurant else False,
        "items": items,
        "subtotal": subtotal,
        "delivery_fee": delivery_fee,
        "tax": tax,
        "total": total,
    }

    if include_menu and restaurant:
        dishes = (
            await session.execute(
                select(Dish)
                .where(Dish.restaurant_id == restaurant.id)
                .order_by(Dish.name.asc())
            )
        ).scalars().all()
        payload["menu"] = [
            {
                "id": d.id,
                "name": d.name,
                "price": d.price,
                "veg_type": d.veg_type,
                "jain_friendly": d.jain_friendly,
                "spice_level": d.spice_level,
                "allergens": d.allergens or [],
            }
            for d in dishes
        ]

    return payload


@router.get("/active")
async def get_active_group_order(user: User = Depends(get_current_user)):
    async with Session() as session:
        group = (
            await session.execute(
                select(GroupOrder)
                .where(GroupOrder.host_user_id == user.id, GroupOrder.status == "OPEN")
                .order_by(GroupOrder.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if not group:
            return {"active": None}
        return {"active": await _serialize_group(session, group, include_menu=False)}


@router.post("")
async def create_group_order(
    body: CreateGroupOrderBody | None = None,
    user: User = Depends(get_current_user),
):
    requested_restaurant_id = body.restaurant_id if body else None
    async with Session() as session:
        cart_rows = (
            await session.execute(
                select(CartItem)
                .where(CartItem.user_id == user.id)
                .order_by(CartItem.created_at.asc())
            )
        ).scalars().all()

        restaurant_id = requested_restaurant_id or (
            cart_rows[0].restaurant_id if cart_rows else None
        )
        if not restaurant_id:
            raise CommerceError(
                "restaurant_required",
                "Add at least one dish to your cart or choose a restaurant before starting a group order.",
                400,
            )

        # Reuse existing open group order for the same restaurant if one exists
        existing_group = (
            await session.execute(
                select(GroupOrder)
                .where(
                    GroupOrder.host_user_id == user.id,
                    GroupOrder.restaurant_id == restaurant_id,
                    GroupOrder.status == "OPEN",
                )
                .order_by(GroupOrder.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if existing_group:
            return await _serialize_group(session, existing_group, include_menu=False)

        restaurant = await session.get(Restaurant, restaurant_id)
        if not restaurant:
            raise HTTPException(status_code=404, detail="Restaurant not found.")
        if not restaurant.is_open:
            raise CommerceError(
                "restaurant_closed",
                f"{restaurant.name} is currently closed and cannot accept group orders.",
                400,
            )

        code = _generate_code()
        while await session.get(GroupOrder, code):
            code = _generate_code()

        group = GroupOrder(
            code=code,
            host_user_id=user.id,
            restaurant_id=restaurant.id,
            status="OPEN",
        )
        session.add(group)

        host_label = (user.name or "Host").strip()
        for ci in cart_rows:
            if ci.restaurant_id == restaurant.id:
                session.add(
                    GroupOrderItem(
                        group_code=code,
                        dish_id=ci.dish_id,
                        quantity=ci.quantity,
                        added_by_name=host_label,
                    )
                )

        await session.commit()
        return await _serialize_group(session, group, include_menu=False)


@router.get("/{code}")
async def get_group_order(code: str):
    async with Session() as session:
        group = await session.get(GroupOrder, code)
        if not group:
            raise HTTPException(status_code=404, detail="Group order link not found.")
        return await _serialize_group(session, group, include_menu=True)


@router.post("/{code}/items")
async def add_group_item(code: str, body: AddGroupItemBody):
    contributor = body.added_by_name.strip() or "Friend"
    async with Session() as session:
        group = await session.get(GroupOrder, code)
        if not group:
            raise HTTPException(status_code=404, detail="Group order link not found.")
        if group.status != "OPEN":
            raise CommerceError("group_closed", "This group order link is no longer active.", 400)

        restaurant = await session.get(Restaurant, group.restaurant_id)
        if not restaurant or not restaurant.is_open:
            raise CommerceError("restaurant_closed", "This restaurant is currently closed.", 400)

        dish = await session.get(Dish, body.dish_id)
        if not dish or dish.restaurant_id != group.restaurant_id:
            raise CommerceError(
                "invalid_dish",
                "You can only add dishes from this group order's restaurant.",
                400,
            )

        existing = (
            await session.execute(
                select(GroupOrderItem).where(
                    GroupOrderItem.group_code == code,
                    GroupOrderItem.dish_id == dish.id,
                    GroupOrderItem.added_by_name == contributor,
                )
            )
        ).scalar_one_or_none()

        if existing:
            existing.quantity += body.quantity
        else:
            session.add(
                GroupOrderItem(
                    group_code=code,
                    dish_id=dish.id,
                    quantity=body.quantity,
                    added_by_name=contributor,
                )
            )

        await session.commit()
        return await _serialize_group(session, group, include_menu=True)


@router.delete("/{code}/items/{item_id}")
async def remove_group_item(
    code: str,
    item_id: UUID,
    added_by_name: str = Query(..., min_length=1),
):
    """Friend-scoped delete: a friend can only remove items they added."""
    async with Session() as session:
        group = await session.get(GroupOrder, code)
        if not group:
            raise HTTPException(status_code=404, detail="Group order link not found.")
        if group.status != "OPEN":
            raise CommerceError("group_closed", "This group order link is no longer active.", 400)

        item = await session.get(GroupOrderItem, item_id)
        if not item or item.group_code != code:
            raise HTTPException(status_code=404, detail="Item not found.")

        if item.added_by_name.strip().lower() != added_by_name.strip().lower():
            raise HTTPException(
                status_code=403,
                detail="You can only remove your own items from the group basket.",
            )

        await session.delete(item)
        await session.commit()
        return await _serialize_group(session, group, include_menu=True)


@router.delete("/{code}/host-items/{item_id}")
async def host_remove_group_item(
    code: str,
    item_id: UUID,
    user: User = Depends(get_current_user),
):
    """Host-scoped delete: the host can remove any item from the group basket."""
    async with Session() as session:
        group = await session.get(GroupOrder, code)
        if not group:
            raise HTTPException(status_code=404, detail="Group order link not found.")
        if group.host_user_id != user.id:
            raise HTTPException(status_code=403, detail="Only the group host can remove other people's items.")
        if group.status != "OPEN":
            raise CommerceError("group_closed", "This group order link is no longer active.", 400)

        await session.execute(
            delete(GroupOrderItem).where(
                GroupOrderItem.id == item_id,
                GroupOrderItem.group_code == code,
            )
        )
        await session.commit()
        return await _serialize_group(session, group, include_menu=False)


@router.post("/{code}/sync-to-cart")
async def sync_group_to_cart(code: str, user: User = Depends(get_current_user)):
    async with Session() as session:
        group = await session.get(GroupOrder, code)
        if not group:
            raise HTTPException(status_code=404, detail="Group order link not found.")
        if group.host_user_id != user.id:
            raise HTTPException(status_code=403, detail="Only the group host can sync this order.")
        if group.status != "OPEN":
            raise CommerceError("group_closed", "This group order link is no longer active.", 400)

        rows = (
            await session.execute(
                select(GroupOrderItem, Dish)
                .join(Dish, GroupOrderItem.dish_id == Dish.id)
                .where(GroupOrderItem.group_code == code)
            )
        ).all()

    qty_by_dish: dict[str, int] = defaultdict(int)
    name_by_dish: dict[str, str] = {}
    for item, dish in rows:
        qty_by_dish[dish.id] += item.quantity
        name_by_dish[dish.id] = dish.name

    await commerce.clear_cart(user)
    skipped = []
    for dish_id, qty in qty_by_dish.items():
        try:
            await commerce.add_to_cart(user, dish_id, qty)
        except CommerceError as exc:
            skipped.append({"dish_id": dish_id, "name": name_by_dish[dish_id], "reason": exc.message})

    cart = await commerce.view_cart(user)
    return {"cart": cart, "skipped": skipped}


@router.delete("/{code}")
async def close_group_order(code: str, user: User = Depends(get_current_user)):
    async with Session() as session:
        group = await session.get(GroupOrder, code)
        if not group:
            raise HTTPException(status_code=404, detail="Group order link not found.")
        if group.host_user_id != user.id:
            raise HTTPException(status_code=403, detail="Only the group host can delete this link.")

        group.status = "CLOSED"
        await session.commit()
        return {"code": code, "status": "CLOSED"}
