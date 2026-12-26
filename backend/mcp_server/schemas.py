"""Structured MCP tool results."""
from typing import TypedDict, NotRequired


class ErrorDetail(TypedDict):
    code: str
    message: str
    allergens: NotRequired[list[str]]


class ErrorResult(TypedDict):
    error: ErrorDetail


class ProfileResult(TypedDict):
    name: str
    city: str
    diet: str
    allergens: list[str]
    default_budget: int


class RestaurantResult(TypedDict):
    id: str
    name: str
    city: str
    cuisine: str
    description_data: str
    open_hours: str
    is_open: bool
    rating: float
    price_band: int
    distance_km: float
    delivery_eta_mins: int
    matching_dish_ids: list[str]


class DishResult(TypedDict):
    id: str
    name: str
    price: int
    veg_type: str
    jain_friendly: bool
    spice_level: int
    allergens: list[str]


class MenuResult(TypedDict):
    restaurant_id: str
    name: str
    description_data: str
    is_open: bool
    dishes: list[DishResult]


class CartLine(TypedDict):
    id: str
    dish_id: str
    name: str
    restaurant_id: str
    quantity: int
    unit_price: int
    line_total: int


class CartResult(TypedDict):
    items: list[CartLine]
    subtotal: int
    delivery_fee: int
    tax: int
    total: int
    delivery_eta_mins: int


class PreviewResult(TypedDict):
    confirmation_id: str
    items: list[CartLine]
    subtotal: int
    delivery_fee: int
    tax: int
    total_amount: int
    delivery_eta_mins: int
    expires_at: str
    requires_high_value_confirm: bool


class OrderLine(TypedDict):
    dish_id: str
    name: str
    restaurant_id: str
    quantity: int
    unit_price: int
    line_total: int


class ReceiptResult(TypedDict):
    order_id: str
    status: str
    items: list[OrderLine]
    total_amount: int
    delivery_eta_mins: int


class TrackingResult(TypedDict):
    id: str
    status: str
    items: list[OrderLine]
    total_amount: int
    delivery_eta_mins: int


class CancelResult(TypedDict):
    id: str
    status: str


class ClearResult(TypedDict):
    cleared: bool
