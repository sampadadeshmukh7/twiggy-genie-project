"""Auth, profile, and mandatory hackathon /api/eval/token endpoints backed by Supabase Auth."""
import asyncio
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import User
from core.security import (
    get_city_coords,
    get_current_user,
    get_db,
    normalize_allergens,
)
from core.supabase_auth import get_supabase_admin, get_supabase_public

router = APIRouter(prefix="/api", tags=["auth"])

DietType = Literal["veg", "jain", "eggetarian", "nonveg"]


class SignupRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=320)
    password: str = Field(..., min_length=6)
    name: str = Field(..., min_length=1, max_length=200)
    city: str = Field(default="Bengaluru")
    address: str = Field(default="City Center")
    diet: DietType = "veg"
    allergens: list[str] = Field(default_factory=list)
    default_budget: int = Field(default=500, ge=50, le=50000)


class LoginRequest(BaseModel):
    email: str
    password: str


class ProfileUpdateRequest(BaseModel):
    name: str | None = None
    city: str | None = None
    address: str | None = None
    diet: DietType | None = None
    allergens: list[str] | None = None
    default_budget: int | None = Field(default=None, ge=50, le=50000)


class EvalTokenRequest(BaseModel):
    diet: DietType = "veg"
    allergens: list[str] = Field(default_factory=list)
    city: str = "Bengaluru"
    budget: int = Field(default=500, ge=1)


class UserResponse(BaseModel):
    id: UUID
    email: str | None
    name: str
    city: str
    address: str
    lat: float
    lng: float
    diet: str
    allergens: list[str]
    default_budget: int

    model_config = {"from_attributes": True}


class AuthResponse(BaseModel):
    token: str
    user: UserResponse


class EvalTokenResponse(BaseModel):
    token: str


@router.post("/auth/signup", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def signup(payload: SignupRequest, db: AsyncSession = Depends(get_db)):
    email = payload.email.strip().lower()
    allergens = normalize_allergens(payload.allergens)

    def _supa_signup():
        return get_supabase_public().auth.sign_up(
            {
                "email": email,
                "password": payload.password,
                "options": {
                    "data": {
                        "full_name": payload.name.strip(),
                        "city": payload.city.strip(),
                        "address": payload.address.strip(),
                        "diet": payload.diet,
                        "allergens": allergens,
                        "default_budget": payload.default_budget,
                    }
                },
            }
        )

    try:
        res = await asyncio.to_thread(_supa_signup)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Supabase signup failed: {exc}") from exc

    if not res.user or not res.session:
        raise HTTPException(
            status_code=400,
            detail="Signup did not return an active session. Ensure 'Confirm email' is disabled in Supabase.",
        )

    user_id = UUID(res.user.id)
    lat, lng = get_city_coords(payload.city)
    existing = await db.execute(select(User).where(User.id == user_id))
    user = existing.scalar_one_or_none()
    if not user:
        user = User(
            id=user_id,
            email=email,
            password_hash=None,
            name=payload.name.strip(),
            city=payload.city.strip(),
            address=payload.address.strip(),
            lat=lat,
            lng=lng,
            diet=payload.diet,
            allergens=allergens,
            default_budget=payload.default_budget,
        )
        db.add(user)
        await db.commit()
        await db.refresh(user)

    return AuthResponse(token=res.session.access_token, user=UserResponse.model_validate(user))


@router.post("/auth/login", response_model=AuthResponse)
async def login(payload: LoginRequest, db: AsyncSession = Depends(get_db)):
    email = payload.email.strip().lower()

    def _supa_login():
        return get_supabase_public().auth.sign_in_with_password(
            {"email": email, "password": payload.password}
        )

    try:
        res = await asyncio.to_thread(_supa_login)
    except Exception as exc:
        raise HTTPException(status_code=401, detail="Invalid email or password") from exc

    if not res.user or not res.session:
        raise HTTPException(status_code=401, detail="Invalid email or password")

    user_id = UUID(res.user.id)
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        meta = res.user.user_metadata or {}
        city = str(meta.get("city") or "Bengaluru").strip()
        lat, lng = get_city_coords(city)
        user = User(
            id=user_id,
            email=email,
            password_hash=None,
            name=str(meta.get("full_name") or email.split("@")[0]).strip(),
            city=city,
            address=str(meta.get("address") or "City Center").strip(),
            lat=lat,
            lng=lng,
            diet=str(meta.get("diet") or "veg"),
            allergens=normalize_allergens(meta.get("allergens")),
            default_budget=int(meta.get("default_budget") or 500),
        )
        db.add(user)
        await db.commit()
        await db.refresh(user)

    return AuthResponse(token=res.session.access_token, user=UserResponse.model_validate(user))


@router.get("/profile", response_model=UserResponse)
async def get_profile(current_user: User = Depends(get_current_user)):
    return UserResponse.model_validate(current_user)


@router.put("/profile", response_model=UserResponse)
async def update_profile(
    payload: ProfileUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if payload.name is not None:
        current_user.name = payload.name.strip()
    if payload.city is not None:
        current_user.city = payload.city.strip()
        current_user.lat, current_user.lng = get_city_coords(payload.city)
    if payload.address is not None:
        current_user.address = payload.address.strip()
    if payload.diet is not None:
        current_user.diet = payload.diet
    if payload.allergens is not None:
        current_user.allergens = normalize_allergens(payload.allergens)
    if payload.default_budget is not None:
        current_user.default_budget = payload.default_budget

    await db.commit()
    await db.refresh(current_user)
    return UserResponse.model_validate(current_user)


@router.post("/eval/token", response_model=EvalTokenResponse)
async def create_eval_token(payload: EvalTokenRequest, db: AsyncSession = Depends(get_db)):
    """Mandatory automated-grading contract: creates a fresh isolated Supabase user and returns a real Supabase JWT."""
    uid = uuid4().hex[:12]
    email = f"eval-{uid}@twiggy-eval.local"
    password = f"EvalPass!{uuid4().hex[:16]}"
    allergens = normalize_allergens(payload.allergens)
    city = payload.city.strip()
    name = f"Eval User {uid[:8]}"

    def _provision_and_login():
        admin = get_supabase_admin()
        created = admin.auth.admin.create_user(
            {
                "email": email,
                "password": password,
                "email_confirm": True,
                "user_metadata": {
                    "full_name": name,
                    "city": city,
                    "address": f"{city} Central",
                    "diet": payload.diet,
                    "allergens": allergens,
                    "default_budget": payload.budget,
                },
            }
        )
        signed_in = get_supabase_public().auth.sign_in_with_password(
            {"email": email, "password": password}
        )
        return created.user.id, signed_in.session.access_token

    try:
        supa_uid, access_token = await asyncio.to_thread(_provision_and_login)
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to create eval Supabase user: {exc}"
        ) from exc

    lat, lng = get_city_coords(city)
    eval_user = User(
        id=UUID(supa_uid),
        email=email,
        password_hash=None,
        name=name,
        city=city,
        address=f"{city} Central",
        lat=lat,
        lng=lng,
        diet=payload.diet,
        allergens=allergens,
        default_budget=payload.budget,
    )
    db.add(eval_user)
    await db.commit()

    return EvalTokenResponse(token=access_token)