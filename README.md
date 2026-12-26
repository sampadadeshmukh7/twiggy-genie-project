# Twiggy Genie

AI-native food ordering across 6 Indian cities with a FastAPI commerce backend, a per-user authenticated Streamable HTTP MCP server (`/mcp`), and Genie—a streaming web agent backed by the same tools.

- **Live Demo:** `https://<your-live-url>`
- **Architecture:** See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for the diagram, data model, and trade-offs.

## Why Safety Lives in Code

Prompt instructions alone can be bypassed by hallucinations or prompt injections in restaurant descriptions. Hard rules are enforced server-side:

- Diet (`veg`, `jain`, `eggetarian`, `nonveg`) and allergen checks run before items enter a cart.
- Closed restaurants cannot enter checkout; orders enforce `subtotal + ₹40 delivery + 5% tax <= min(user_stated_budget, profile_budget)`.
- `place_order` requires a valid, unexpired `confirmation_id` from `preview_order`. Orders above ₹2,000 require a second confirmation (`requires_high_value_confirm`).

## What's Inside

- **Backend (`backend/`):** FastAPI + `asyncpg` + Supabase PostgreSQL seeded with 120 restaurants and 3,000 dishes, distance-based ETA (`prep time + travel`), and an order lifecycle simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
- **MCP Server (`/mcp`):** Remote Streamable HTTP server with per-user Bearer auth and 11 typed tools.
- **Genie Web App (`frontend/`):** TypeScript frontend with streaming chat, visible tool-call traces, live cart, voice input/output, Hinglish support, time/weather suggestions, and shared group-order baskets (`/group/[code]`).

## Feature Status

| Area | Status | Notes |
|---|---|---|
| **M1** Auth & Profile | Done | Sign up/login, per-user cart/order isolation, diet/allergens/city/budget profile. |
| **M2** Commerce API | Done | Filters (cuisine, veg/Jain, price, rating, ETA), closed-restaurant blocking, status simulator. |
| **M3** MCP Server (`/mcp`) | Done | 11 typed tools verified in MCP Inspector; `place_order` rejects invalid `confirmation_id`. |
| **M4** Genie Agent | Done | Multi-turn edits, one clarifying question when ambiguous, preview before ordering. |
| **M5** Guardrails | Done | Code-level diet, allergen, closed-restaurant, >₹2,000, and confirmation-ID checks. |
| **M6** Evals | Done | 25 live end-to-end intents via `backend/evals/run_evals.py`. |
| **G1–G3** Streaming, Memory, Tracking | Done | Readable tool trace, profile preference persistence, live order tracking. |
| **Bonus** | Done | Voice I/O, Hinglish, shared group orders (`/group/[code]`), time/weather suggestions. |

## Local Setup

### 1. Environment Variables (`.env.example`)

Copy `.env.example` to `backend/.env` and `frontend/.env.local`:


### 2. Run Backend

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
cd backend
pip install -r requirements.txt
python -m uvicorn app.main:app --reload --port 8000
```

- API docs: `http://127.0.0.1:8000/docs`
- MCP endpoint: `http://127.0.0.1:8000/mcp`

### 3. Run Frontend

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000`.

### Test Logins

- **Automated tests (recommended):** use `POST /api/eval/token` below to create a fresh isolated user per run.
- **Demo account:** `demo@twiggy.local` *(or sign up directly in the UI)*.

## MCP Server & Test Tokens

Create a fresh user and Bearer token:

```bash
curl -X POST [http://127.0.0.1:8000/api/eval/token](http://127.0.0.1:8000/api/eval/token) \
  -H "Content-Type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanuts"], "city": "Delhi", "budget": 500}'
```

Connect MCP Inspector, Cursor, or Claude Desktop:
- **Transport:** Streamable HTTP
- **URL:** `http://127.0.0.1:8000/mcp`
- **Header:** `Authorization: Bearer <token>`

**Tools (11 total):** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`, `update_cart_item`, `clear_cart`, `get_user_profile`.

**Verified negative safety test (MCP Inspector):** Calling `place_order` with `confirmation_id: "00000000-0000-0000-0000-000000000000"` returns:
```json
{"error": {"code": "not_found", "message": "Confirmation not found."}}
```

## Evaluation Results (M6)

With the backend running on port `8000`:

```powershell
cd backend
python evals/run_evals.py --limit 25
```

| Tasks | Task success | Constraint violations | Avg tool calls | Avg latency | P95 latency | Total cost | Avg cost |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 25 | 100.0% | 0 | 3.12 | 20.02s | 38.44s | $0.076142 | $0.003046 |