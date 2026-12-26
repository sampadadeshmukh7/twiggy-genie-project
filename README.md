# Twiggy Genie

AI-native food ordering across 6 Indian cities with a FastAPI commerce backend, a per-user authenticated Streamable HTTP MCP server (`/mcp`), and Genie—a streaming web agent backed by the same tools.

- **Live Demo:** https://twiggy-genie-project-ten.vercel.app/
- **Architecture:** See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for the diagram, data model, and trade-offs.

## Tech Stack

| Layer | Technology |
|---|---|
| **Frontend** | Next.js, TypeScript, Tailwind CSS (deployed on **Vercel**) |
| **Backend** | Python, FastAPI, Uvicorn, `asyncpg`, `httpx` (deployed on **Render**) |
| **Auth & Database** | **Supabase** (Auth with Bearer-token verification + Postgres) |
| **Agent & Tools** | Model Context Protocol (**MCP**) server at `/mcp` with 11 typed tools |
| **Real-Time Streaming** | Server-Sent Events (**SSE**) for live chat responses and order tracking |
| **Context API** | **Open-Meteo** for live city-level weather suggestions |
| **Testing & Evals** | Automated end-to-end evaluation suite (`backend/evals/run_evals.py`) |

## Why Safety Lives in Code

Prompt instructions alone can be bypassed by hallucinations or prompt injections in restaurant descriptions. Hard rules are enforced server-side:

- Diet (`veg`, `jain`, `eggetarian`, `nonveg`) and allergen checks run before items enter a cart.
- Closed restaurants cannot enter checkout; orders enforce `subtotal + ₹40 delivery + 5% tax <= min(user_stated_budget, profile_budget)`.
- `place_order` requires a valid, unexpired `confirmation_id` from `preview_order`. Orders above ₹2,000 require a second confirmation (`requires_high_value_confirm`).

## What's Inside

- **Backend (`backend/`):** FastAPI + `asyncpg` + Supabase PostgreSQL seeded with 120 restaurants and 3,000 dishes, distance-based ETA (`prep time + travel`), and an order lifecycle simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
- **MCP Server (`/mcp`):** Remote Streamable HTTP server with per-user Bearer auth and 11 typed tools.
- **Genie Web App (`frontend/`):** TypeScript frontend with streaming chat, visible tool-call traces, live cart, voice input/output, Hinglish support, time/weather suggestions, and shared group-order baskets (`/group/[code]`).

## Core Features / Feature Status : 

### ✦ Genie AI Conversational Agent & Voice I/O
A multi-turn food concierge supporting natural language and **Hinglish** requests. Genie handles multi-turn cart edits, asks a single clarifying question when a request is ambiguous, and generates an itemized order preview before placing anything. Includes **voice input (microphone)** and **audio playback** controls for hands-free ordering.

### 💬 Recent Chats & Multi-Session Workspace
Manage multiple conversations from the Genie sidebar with a **+ New chat** button and a persistent **Recent chats** list. Switch cleanly between past sessions, with automatic workspace reset on logout.

### 🧾 Order History & One-Click Reorder
A dedicated **Orders** tab inside the Genie workspace displays your past orders with status, items, and totals. Jump straight into live tracking for any order or **reorder** previous items back into your cart with a single click.

### 🔌 MCP Server (`/mcp`)
Exposes **11 typed Model Context Protocol (MCP) tools** (verified in MCP Inspector) powering restaurant discovery, menu lookup, cart management, and checkout. Tool execution enforces strict server-side validation—for example, `place_order` rejects any invalid or unverified `confirmation_id`.

### 🛡️ Code-Level Guardrails & Checkout Safeguards
Enforces deterministic, code-level safety checks across both the API and agent tools:
- **Diet & Allergens:** Enforces saved dietary preferences (`veg`, `jain`, `eggetarian`, `nonveg`) and allergen restrictions.
- **Closed-Restaurant Blocking:** Prevents ordering from kitchens that are currently closed.
- **Budget & High-Value Safeguards:** Flags orders that exceed your saved meal budget (showing the exact over-budget amount) and requires an explicit second confirmation for orders over **₹2,000**.
- **Confirmation-ID Verification:** Requires a valid, server-issued `confirmation_id` before finalizing any order.

### ⚡ Real-Time Streaming, Tool Traces & Persistent Memory
Streams Genie's responses token-by-token over Server-Sent Events (SSE) with automatic fallback, shows a readable, expandable **Tool activity** trace of every backend tool called in real time, and persists your profile preferences (city, address, diet, allergens, and budget) across sessions.

### 🔎 Multi-City Restaurant Discovery & Menus
Browse and filter kitchens across **Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, and Pune** by cuisine, veg/Jain diet, maximum price, minimum rating, delivery ETA, and keyword search. Open any restaurant to view its full menu with Jain-friendly badges, spice levels, prep times, allergen lists, and live open/closed status.

### 🛒 Interactive Cart & Bill Breakdown
Slide-out cart drawer with quantity steppers, single-item removal, clear-cart controls, and an itemized bill summary showing subtotal, delivery fee, 5% tax, final total, and estimated delivery time.

### 👥 Live Group Ordering (`/group/[code]`)
Start a shared group order directly from your cart and invite friends with a shareable link. View a live participant-by-participant basket with automatic polling, remove items as the host, and sync everyone's selections into your main cart in one click (with clear notices for any skipped items).

### 📦 Live Order Tracking & Status Simulator
Displays an order confirmation card and a visual step-by-step timeline (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`) powered by a built-in **order status simulator**. Live updates stream via SSE into both the tracker and Genie chat, with early-stage order cancellation (`PLACED` / `ACCEPTED`).

### 🌦️ Live Weather & Meal-Time Context
Fetches current local weather (via Open-Meteo, cached per city) and detects the current IST meal slot (breakfast, lunch, evening snacks, dinner, or late-night) so Genie tailors suggestions to the moment—like warm comfort food on cool or rainy evenings and lighter options in hot weather.

### 🔐 Supabase Auth, Profile Sync & Per-User Isolation
Email/password sign-up and login powered by Supabase Auth with FastAPI Bearer-token verification, automatic Postgres user provisioning, an editable profile drawer synced with Supabase, friendly sign-in prompts for logged-out visitors, and strict **per-user cart and order isolation**.

### 🧪 Automated End-to-End Agent Evaluations
Includes an automated evaluation suite (`backend/evals/run_evals.py`) running **25 live end-to-end user intents** to verify multi-turn ordering accuracy, tool reliability, and guardrail enforcement.

## Local Setup

### 1. Environment Variables (`.env.example`)

## Environment Variables

Copy the example environment files and fill in your credentials before running locally or deploying.

### Frontend (`frontend/.env.local`)

```env
NEXT_PUBLIC_API_URL=[http://127.0.0.1:8000](http://127.0.0.1:8000)
NEXT_PUBLIC_SUPABASE_URL=[https://your-project.supabase.co](https://your-project.supabase.co)
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key


# Database (Supabase Postgres)
DATABASE_URL=postgresql+asyncpg://postgres:your-password@your-host:5432/postgres

# Supabase Auth
SUPABASE_URL=[https://your-project.supabase.co](https://your-project.supabase.co)
SUPABASE_ANON_KEY=your-supabase-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-supabase-service-role-key

# LLM Provider (use the key for the provider configured in your backend)
GEMINI_API_KEY=your-llm-api-key

# CORS / Frontend Origin
CORS_ORIGINS=http://localhost:3000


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


## AI Usage Log

This project was developed with AI-assisted coding and debugging tools while keeping architecture decisions, final edits, and live verification under human review.

| Tool | Role |
|---|---|
| **Codex** | Assisted with full-stack implementation across frontend UI components, backend APIs, MCP tool integration, and layout polish. |
| **Gemini** | Assisted with authentication flow setup, live weather integration reliability, Genie system prompt tuning, MCP tool verification, and end-to-end evaluation planning. ||
