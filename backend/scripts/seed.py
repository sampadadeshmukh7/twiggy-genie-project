"""Run with python backend/scripts/seed.py from the project root."""
import asyncio
import json
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sqlalchemy.dialects.postgresql import insert
from app.database import Session, create_tables, engine
from app.models import Restaurant, Dish

DATA = Path(__file__).resolve().parents[2] / "data"


async def seed():
    restaurants = json.loads((DATA / "restaurants.json").read_text(encoding="utf-8-sig"))
    dishes = json.loads((DATA / "dishes.json").read_text(encoding="utf-8-sig"))
    await create_tables()
    async with Session.begin() as session:
        for model, rows in ((Restaurant, restaurants), (Dish, dishes)):
            for start in range(0, len(rows), 500):
                statement = insert(model).values(rows[start:start + 500])
                updates = {column.name: statement.excluded[column.name]
                           for column in model.__table__.columns if column.name != "id"}
                await session.execute(statement.on_conflict_do_update(index_elements=["id"], set_=updates))
    return len(restaurants), len(dishes)


async def main():
    try:
        restaurants, dishes = await seed()
        print(f"Upserted {restaurants} restaurants and {dishes} dishes.")
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
