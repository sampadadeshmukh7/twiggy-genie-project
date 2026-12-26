import asyncio
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4
import sys
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from services import checkout, commerce, guardrails


class FakeSession:
    def __init__(self):
        self.confirmation = None
        self.added = []
        self.deleted = False

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return False

    def begin(self):
        return self

    def add(self, obj):
        self.added.append(obj)

    async def flush(self):
        for obj in self.added:
            if obj.id is None:
                obj.id = uuid4()

    async def scalar(self, statement):
        c = self.confirmation
        values = list(statement.compile().params.values())
        return c if c and c.id in values and c.user_id in values else None

    async def execute(self, statement):
        self.deleted = True


@pytest.fixture
def setup(monkeypatch):
    db = FakeSession()
    user = SimpleNamespace(id=uuid4(), default_budget=5000, diet="veg", allergens=[])
    summary = {"items": [{"id": str(uuid4()), "dish_id": "D1", "name": "Dosa",
        "restaurant_id": "R1", "quantity": 1, "unit_price": 2000, "line_total": 2000}],
        "subtotal": 2000, "delivery_fee": 40, "tax": 100, "total": 2140, "delivery_eta_mins": 25}
    async def lock(*args):
        pass
    async def validate(*args):
        return "R1", summary
    monkeypatch.setattr(checkout, "Session", db)
    monkeypatch.setattr(commerce, "lock_cart", lock)
    monkeypatch.setattr(checkout, "validate_cart", validate)
    return db, user, summary


def test_preview_place_and_reuse(setup):
    db, user, _ = setup
    async def run():
        preview = await checkout.prepare_order(user)
        db.confirmation = db.added[-1]
        assert preview["requires_high_value_confirm"]
        assert datetime.fromisoformat(preview["expires_at"]) > datetime.now(timezone.utc)
        with pytest.raises(commerce.CommerceError, match="second confirmation"):
            await checkout.place_order(user, db.confirmation.id)
        receipt = await checkout.place_order(user, db.confirmation.id, True)
        assert receipt["total_amount"] == 2140 and db.deleted and db.confirmation.used
        with pytest.raises(commerce.CommerceError, match="already used"):
            await checkout.place_order(user, db.confirmation.id, True)
    asyncio.run(run())


def test_invalid_expired_and_wrong_user(setup):
    db, user, _ = setup
    async def run():
        with pytest.raises(commerce.CommerceError, match="not found"):
            await checkout.place_order(user, uuid4())
        await checkout.prepare_order(user)
        db.confirmation = db.added[-1]
        other = SimpleNamespace(id=uuid4())
        with pytest.raises(commerce.CommerceError, match="not found"):
            await checkout.place_order(other, db.confirmation.id, True)
        db.confirmation.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        with pytest.raises(commerce.CommerceError, match="expired"):
            await checkout.place_order(user, db.confirmation.id, True)
        assert not db.deleted
    asyncio.run(run())


def test_budget_override_requires_explicit_flag(setup):
    db, user, _ = setup
    user.default_budget = 500
    async def run():
        with pytest.raises(commerce.CommerceError, match="exceeds budget"):
            await checkout.prepare_order(user)
        preview = await checkout.prepare_order(user, confirm_over_budget=True)
        assert preview["over_budget"] is True
        assert preview["budget_amount"] == 500
        assert preview["over_budget_by"] == 1640
    asyncio.run(run())


def test_track_order(monkeypatch):
    user = SimpleNamespace(id=uuid4())
    order = SimpleNamespace(id=uuid4(), user_id=user.id, status="PLACED", cancelled_at=None,
        created_at=datetime.now(timezone.utc) - timedelta(seconds=35), items=[],
        total_amount=500, delivery_eta_mins=20)
    class TrackingSession(FakeSession):
        async def scalar(self, statement):
            return order if order.user_id in statement.compile().params.values() else None
    monkeypatch.setattr(commerce, "Session", TrackingSession)
    result = asyncio.run(commerce.get_order(user, order.id))
    assert result["status"] == "PREPARING"
    with pytest.raises(commerce.CommerceError, match="not found"):
        asyncio.run(commerce.get_order(SimpleNamespace(id=uuid4()), order.id))
