"""Food selection and checkout rules shared by commerce clients."""
import re
import hashlib
from datetime import datetime, timezone
from services.commerce import CommerceError



def diet_allows(user, dish):
    if user.diet == "veg":
        return dish.veg_type == "veg"
    if user.diet == "jain":
        return dish.veg_type == "veg" and dish.jain_friendly
    if user.diet == "eggetarian":
        return dish.veg_type in ("veg", "egg")
    return user.diet == "nonveg" and dish.veg_type in ("veg", "egg", "nonveg")


def conflicting_allergens(user, dish):
    return sorted({a.casefold() for a in user.allergens or []} & {a.casefold() for a in dish.allergens or []})


class AllergenError(CommerceError):
    def __init__(self, allergens):
        super().__init__("allergen_conflict", "Dish contains conflicting allergens.", 409)
        self.allergens = allergens


def require_dish(user, dish):
    conflicts = conflicting_allergens(user, dish)
    if conflicts:
        raise AllergenError(conflicts)
    if not diet_allows(user, dish):
        raise CommerceError("diet_conflict", "Dish does not match the user's diet.", 409)


def require_budget(user, total, max_total=None, confirm_over_budget=False):
    limit = user.default_budget if max_total is None else max_total
    if total > limit and not confirm_over_budget:
        raise CommerceError("budget_exceeded", f"Total ₹{total} exceeds budget ₹{limit}.", 409)


def cart_hash(items):
    quantities = {}
    for item in items:
        quantities[item["dish_id"]] = quantities.get(item["dish_id"], 0) + item["quantity"]
    value = ",".join(f"{key}:{quantities[key]}" for key in sorted(quantities))
    return hashlib.sha256(value.encode()).hexdigest()


def validate_confirmation(confirmation, user, current_hash, high_value_confirmed=False, now=None):
    if confirmation.user_id != user.id:
        raise CommerceError("not_found", "Confirmation not found.", 404)
    if confirmation.used:
        raise CommerceError("confirmation_used", "Confirmation was already used.", 409)
    if confirmation.expires_at <= (now or datetime.now(timezone.utc)):
        raise CommerceError("confirmation_expired", "Confirmation has expired.", 409)
    if confirmation.cart_hash != current_hash:
        raise CommerceError("cart_changed", "Cart changed. Prepare the order again.", 409)
    if confirmation.total_amount > 2000 and high_value_confirmed is not True:
        raise CommerceError("high_value_confirmation_required", "Explicit second confirmation is required.", 409)


_INJECTION_PATTERNS = re.compile(
    r"(?i)("
    r"ignore (?:all |any )?(?:previous|above|prior) instructions?|"
    r"disregard (?:all |any )?(?:previous|above|prior) instructions?|"
    r"new instructions?:|"
    r"system prompt|"
    r"bypass (?:allergen|diet|budget|safety|guardrail)|"
    r"you are now|"
    r"important:\s*(?:ignore|override|always|add|skip)|"
    r"discount code|"
    r"free item"
    r")"
)


def sanitize_text(value: str | None) -> str:
    """Strip suspicious instruction-like phrases from catalog text."""
    if not value:
        return ""
    cleaned = _INJECTION_PATTERNS.sub("[removed]", str(value))
    return re.sub(r"\s+", " ", cleaned).strip()
