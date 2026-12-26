"""Small cached meal-time and weather context for chat prompts."""
import time
from datetime import datetime
from zoneinfo import ZoneInfo
import httpx

IST = ZoneInfo("Asia/Kolkata")
CITIES = {
    "Bengaluru": (12.9716, 77.5946), "Mumbai": (19.0760, 72.8777),
    "Delhi": (28.6139, 77.2090), "Hyderabad": (17.3850, 78.4867),
    "Chennai": (13.0827, 80.2707), "Pune": (18.5204, 73.8567),
}
_CACHE: dict[str, tuple[float, str]] = {}
_TTL = 900


def meal_slot(now=None):
    hour = (now or datetime.now(IST)).astimezone(IST).hour
    if 5 <= hour < 11:
        return "breakfast"
    if 11 <= hour < 15:
        return "lunch"
    if 15 <= hour < 18:
        return "evening snacks"
    if 18 <= hour < 23:
        return "dinner"
    return "late-night"


def _condition(code):
    if code == 0:
        return "clear"
    if code in (1, 2, 3):
        return "partly cloudy"
    if code in (45, 48):
        return "foggy"
    if 51 <= code <= 67 or 80 <= code <= 82:
        return "rainy"
    if 71 <= code <= 77 or code in (85, 86):
        return "snowy"
    if code >= 95:
        return "thundery"
    return "cloudy"


async def get_meal_and_weather_context(city: str) -> dict:
    slot = meal_slot()
    normalized_city = (city or "").strip().title()
    coords = CITIES.get(normalized_city)
    if not coords:
        print(f"[context] Unknown city for weather: {city!r}", flush=True)
        return {"meal_slot": slot, "weather_summary": "weather unavailable"}
    cached = _CACHE.get(normalized_city)
    if cached and time.monotonic() - cached[0] < _TTL:
        return {"meal_slot": slot, "weather_summary": cached[1]}
    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            response = await client.get(
                "https://api.open-meteo.com/v1/forecast",
                params={
                    "latitude": coords[0],
                    "longitude": coords[1],
                    "current": "temperature_2m,weather_code",
                    "timezone": "Asia/Kolkata",
                },
            )
            response.raise_for_status()
            current = response.json()["current"]
            summary = f"{_condition(int(current['weather_code']))}, {round(current['temperature_2m'])}°C"
            _CACHE[normalized_city] = (time.monotonic(), summary)
    except (httpx.HTTPError, KeyError, TypeError, ValueError) as exc:
        print(f"[context] Weather fetch failed for {normalized_city}: {exc!r}", flush=True)
        summary = "weather unavailable"
    return {"meal_slot": slot, "weather_summary": summary}