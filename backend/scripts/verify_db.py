"""Verify table creation and repeatable seeding on the configured database."""
import asyncio
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sqlalchemy import func, inspect, select
from app.database import engine, Session
from app.models import Restaurant, Dish
from seed import seed

TABLES = {"users", "restaurants", "dishes", "cart_items", "order_confirmations", "orders"}


async def verify():
    try:
        await seed()
        await seed()
        async with engine.connect() as connection:
            tables = await connection.run_sync(lambda sync: set(inspect(sync).get_table_names()))
        missing = TABLES - tables
        if missing:
            raise AssertionError(f"Missing tables: {sorted(missing)}")
        async with Session() as session:
            restaurants = await session.scalar(select(func.count()).select_from(Restaurant))
            dishes = await session.scalar(select(func.count()).select_from(Dish))
        if (restaurants, dishes) != (120, 3000):
            raise AssertionError(f"Expected 120 restaurants and 3000 dishes, got {restaurants} and {dishes}")
        print("Verified six tables and 120 restaurants / 3000 dishes after two seed runs.")
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(verify())
