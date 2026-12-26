import asyncio
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
import sys
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from services import commerce
from services.commerce import CommerceError, eta, haversine, is_open_now, order_status, require_open


def test_distance_and_eta():
    assert haversine(0, 0, 0, 1) == pytest.approx(111.195, rel=0.001)
    assert haversine(12, 77, 12, 77) == 0
    assert eta(20, 2.5) == 35


def test_overnight_and_closed():
    restaurant = SimpleNamespace(is_open=True, open_hours="18:00-02:00")
    # 20:30 and 01:30 India time
    assert is_open_now(restaurant, datetime(2026, 1, 1, 15, 0, tzinfo=timezone.utc))
    assert is_open_now(restaurant, datetime(2026, 1, 1, 20, 0, tzinfo=timezone.utc))
    assert not is_open_now(restaurant, datetime(2026, 1, 1, 21, 0, tzinfo=timezone.utc))
    restaurant.is_open = False
    with pytest.raises(CommerceError) as error:
        require_open(restaurant)
    assert error.value.code == "restaurant_closed"


@pytest.mark.parametrize("seconds,status", [(0, "PLACED"), (15, "ACCEPTED"), (30, "PREPARING"),
                                           (60, "OUT_FOR_DELIVERY"), (90, "DELIVERED"), (120, "DELIVERED")])
def test_status(seconds, status):
    created = datetime(2026, 1, 1, tzinfo=timezone.utc)
    assert order_status(created, created + timedelta(seconds=seconds)) == status


def test_preference_memory_from_recent_orders(monkeypatch):
    class Result:
        def all(self):
            return [
                ([{"name": "Paneer Biryani", "quantity": 2}, {"name": "Naan", "quantity": 1}], "Meghana's"),
                ([{"name": "Paneer Biryani", "quantity": 1}], "Meghana's"),
                ([{"name": "Masala Dosa", "quantity": 1}], "Dosa House"),
            ]

    class FakeSession:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def execute(self, statement):
            return Result()

    monkeypatch.setattr(commerce, "Session", FakeSession)
    user = SimpleNamespace(id="user-1")
    result = asyncio.run(commerce.get_user_preference_memory(user))
    assert result["favorite_restaurant"] == "Meghana's"
    assert result["favorite_dishes"][0] == {"name": "Paneer Biryani", "count": 3}
    assert result["last_order"] == {
        "restaurant": "Meghana's", "dishes": ["Paneer Biryani", "Naan"]}


def test_generic_veg_cuisine_leaves_diet_filter(monkeypatch):
    restaurant = SimpleNamespace(
        id="R-PUNE", name="Pune Veg Kitchen", city="Pune", cuisine="North Indian",
        description="", open_hours="00:00-23:59", is_open=True, rating=4.5,
        price_band=2, lat=18.52, lng=73.85)

    class Result:
        def all(self):
            return [(restaurant, 20.0, ["D1"])]

    class FakeSession:
        statement = None
        async def __aenter__(self):
            return self
        async def __aexit__(self, *args):
            return False
        async def execute(self, statement):
            self.statement = statement
            return Result()

    db = FakeSession()
    monkeypatch.setattr(commerce, "Session", lambda: db)
    user = SimpleNamespace(city="Pune", lat=18.52, lng=73.85)
    rows = asyncio.run(commerce.search_restaurants(user, city="Pune", cuisine=" veg ", diet="veg"))
    sql = str(db.statement.compile())
    assert rows and rows[0]["name"] == "Pune Veg Kitchen" and rows[0]["is_open"]
    assert "lower(restaurants.cuisine)" not in sql
    assert "dishes.veg_type" in sql
