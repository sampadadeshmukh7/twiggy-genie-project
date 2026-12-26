"""Async PostgreSQL connection and table initialization."""
import os
from pathlib import Path
from dotenv import load_dotenv
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase
from sqlalchemy.engine import make_url

load_dotenv(Path(__file__).resolve().parents[2] / ".env")
url = os.environ.get("DATABASE_URL")
if not url:
    raise RuntimeError("Set DATABASE_URL in the project .env file or environment.")
if url.startswith("postgresql://"):
    url = url.replace("postgresql://", "postgresql+asyncpg://", 1)

database_url = make_url(url)
connect_args = {}
if database_url.port == 6543:
    connect_args = {"statement_cache_size": 0, "prepared_statement_cache_size": 0}

engine = create_async_engine(
    database_url, pool_size=5, max_overflow=5, pool_pre_ping=True,
    pool_recycle=300, connect_args=connect_args,
)
Session = async_sessionmaker(engine, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


async def create_tables():
    from . import models
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
