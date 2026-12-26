"""Supabase JWT verification and current-user dependency."""
from pathlib import Path
from uuid import UUID

from dotenv import load_dotenv
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import Session
from app.models import User
from core.supabase_auth import verify_supabase_token

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

CITY_COORDS: dict[str, tuple[float, float]] = {
    "bengaluru": (12.9716, 77.5946),
    "chennai": (13.0827, 80.2707),
    "delhi": (28.6139, 77.2090),
    "hyderabad": (17.3850, 78.4867),
    "mumbai": (19.0760, 72.8777),
    "pune": (18.5204, 73.8567),
}

VALID_DIETS = {"veg", "jain", "eggetarian", "nonveg"}

bearer_scheme = HTTPBearer(auto_error=False)


def get_city_coords(city: str) -> tuple[float, float]:
    return CITY_COORDS.get(city.strip().lower(), CITY_COORDS["bengaluru"])


def normalize_allergens(allergens: list[str] | None) -> list[str]:
    if not allergens:
        return []
    return sorted({a.strip().lower() for a in allergens if a and a.strip()})


async def get_db():
    async with Session() as session:
        yield session


async def get_user_from_token(token: str, db: AsyncSession) -> User:
    """Reusable helper for both FastAPI routes and the /mcp Bearer middleware."""
    claims = verify_supabase_token(token)
    try:
        user_id = UUID(claims["sub"])
    except (KeyError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid user ID in token",
        ) from exc

    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if user:
        return user

    # Auto-provision local User row on first authenticated request from Supabase
    meta = claims.get("user_metadata") or {}
    email = claims.get("email")
    city = str(meta.get("city") or "Bengaluru").strip()
    lat, lng = get_city_coords(city)
    diet = str(meta.get("diet") or "veg").strip().lower()
    if diet not in VALID_DIETS:
        diet = "veg"

    raw_budget = meta.get("default_budget", 500)
    try:
        default_budget = max(50, min(50000, int(raw_budget)))
    except (TypeError, ValueError):
        default_budget = 500

    name = str(
        meta.get("full_name")
        or meta.get("name")
        or (email.split("@")[0] if email else "Twiggy User")
    ).strip()

    user = User(
        id=user_id,
        email=email,
        password_hash=None,
        name=name,
        city=city,
        address=str(meta.get("address") or "City Center").strip(),
        lat=lat,
        lng=lng,
        diet=diet,
        allergens=normalize_allergens(meta.get("allergens")),
        default_budget=default_budget,
    )
    db.add(user)
    try:
        await db.commit()
        await db.refresh(user)
        return user
    except IntegrityError:
        await db.rollback()
        result = await db.execute(select(User).where(User.id == user_id))
        existing = result.scalar_one_or_none()
        if existing:
            return existing
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not provision user for token",
        )


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> User:
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Please sign up or login to your account",
        )
    return await get_user_from_token(credentials.credentials, db)