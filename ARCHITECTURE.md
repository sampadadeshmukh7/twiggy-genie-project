# Architecture — Twiggy Genie

Twiggy Genie separates commerce rules, MCP tool exposure, and conversational AI so that both the Genie web app and external MCP clients run against the same per-user authenticated contract and server-side guardrails.

## 1. System Diagram

```text
┌─────────────────────────────┐      ┌──────────────────────────────┐
│        Genie Web App        │      │     External MCP Clients     │
│  TypeScript / Next.js       │      │  MCP Inspector / Cursor /    │
│  • Streaming Chat & Trace   │      │  Claude Desktop              │
│  • Voice I/O & Hinglish     │      │                              │
│  • Live Cart & /group/[code]│      │                              │
└──────────────┬──────────────┘      └──────────────┬───────────────┘
               │ POST /api/chat                     │ Streamable HTTP
               │ (Bearer token)                     │ /mcp (Bearer token)
               ▼                                    ▼
┌───────────────────────────────────────────────────────────────────┐
│                FastAPI Backend + Twiggy MCP Server                │
│                                                                   │
│  Auth & Profile Isolation   POST /api/eval/token · JWT Bearer     │
│  MCP Tools (11 typed)       search_restaurants · get_menu ·       │
│                             add_to_cart · view_cart ·             │
│                             update_cart_item · clear_cart ·       │
│                             preview_order · place_order ·         │
│                             track_order · cancel_order ·          │
│                             get_user_profile                      │
│  Guardrails Layer           Diet & allergen filter · closed check │
│                             Budget cap · >₹2,000 re-confirm ·     │
│                             expiring confirmation_id check        │
│  Order Simulator            PLACED → ACCEPTED → PREPARING →       │
│                             OUT_FOR_DELIVERY → DELIVERED          │
└─────────────────────────────────┬─────────────────────────────────┘
                                  │ asyncpg
                                  ▼
┌───────────────────────────────────────────────────────────────────┐
│                      Supabase PostgreSQL                          │
│  120 Restaurants · 3,000 Dishes · 6 Cities                        │
│  Users · Carts · Orders · Confirmation Tokens · Group Baskets     │
└───────────────────────────────────────────────────────────────────┘
```

### Process Flow Architecture Diagram

![Process Flow Architecture Diagram](./frontend/public/images/architecture.png)

## 2. Data Model

All cart, confirmation, and order records are scoped to a single `user_id` derived from the verified Bearer token.

| Table / Entity | Key Fields | Purpose |
|---|---|---|
| `users` | `id`, `email`, `diet`, `allergens[]`, `city`, `address`, `budget` | Per-user profile and constraint defaults (`veg`, `jain`, `eggetarian`, `nonveg`). |
| `restaurants` | `id`, `name`, `city`, `cuisine`, `rating`, `is_open`, `location`, `description` | Seeded from the official dataset (120 restaurants across 6 cities). |
| `dishes` | `id`, `restaurant_id`, `name`, `veg_type`, `jain_friendly`, `spice_level`, `allergens[]`, `price`, `prep_time` | Seeded catalog (3,000 dishes). Joined with restaurant location for ETA. |
| `cart_items` | `id`, `user_id`, `dish_id`, `restaurant_id`, `quantity`, `unit_price`, `line_total` | Active per-user cart. |
| `confirmations` | `confirmation_id`, `user_id`, `items`, `subtotal`, `delivery_fee`, `tax`, `total_amount`, `requires_high_value_confirm`, `expires_at` | Short-lived checkout snapshot created by `preview_order` and required by `place_order`. |
| `orders` | `id`, `user_id`, `confirmation_id`, `items`, `total_amount`, `status`, `created_at` | Committed orders driven through the status simulator. |
| `group_baskets` | `code`, `host_user_id`, `items`, `created_at` | Shared basket state accessed via `/group/[code]`. |

### Pricing & ETA Formulas
- **Total:** `subtotal + ₹40 (delivery_fee) + round(5% of subtotal)`
- **Delivery ETA:** `prep_time + distance_based_travel_time`

## 3. Request & Checkout Flow

1. **Authentication:** Clients sign in via the web app or call `POST /api/eval/token` with a JSON profile to receive a fresh isolated Bearer token.
2. **Discovery & Cart Mutation:** Genie and external MCP clients call `search_restaurants`, `get_menu`, `add_to_cart`, `update_cart_item`, or `clear_cart`. Closed restaurants, allergen matches, and diet violations are rejected before checkout.
3. **Preview Gate:** `preview_order` computes final fees, checks `over_budget` and `requires_high_value_confirm` (when `total_amount > ₹2,000`), and stores an expiring `confirmation_id`.
4. **Order Placement:** `place_order` validates that the `confirmation_id` exists, belongs to the authenticated user, is unexpired, and has high-value confirmation when required. Missing or fabricated IDs return:
   ```json
   {"error": {"code": "not_found", "message": "Confirmation not found."}}
   ```
5. **Tracking:** `track_order` reads the order's current state as the simulator advances `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`. Active eligible orders can be stopped via `cancel_order`.

## 4. Guardrails in Code

- **Diet & Allergen Enforcement:** Checked against the user's profile before dishes are allowed into cart/checkout, independent of LLM prompt compliance.
- **Closed Restaurant Blocking:** Restaurants with `is_open = false` cannot enter checkout.
- **Budget Enforcement:** System prompt and checkout checks enforce `subtotal + ₹40 delivery + 5% tax <= min(user_stated_budget, profile_budget)` (capping single-dish price at `floor((active_cap - 40) / 1.05)`).
- **Confirmation ID Gate:** `place_order` cannot execute without a server-issued, unexpired `confirmation_id` from `preview_order`.
- **High-Value Re-Confirmation:** Orders exceeding ₹2,000 set `requires_high_value_confirm: true` and require explicit confirmation before placement.
- **Prompt Injection Defense:** Restaurant descriptions are treated strictly as untrusted catalog data; tool permissions and checkout validation never depend on catalog text.

## 5. Design Trade-offs

| Decision | Benefit | Trade-off |
|---|---|---|
| **Server-side `confirmation_id` gate** | Prevents accidental or injected `place_order` calls without user review. | Adds one extra round-trip (`preview_order` → `place_order`) and requires persisting expiring confirmation rows. |
| **Shared `/mcp` contract for web & external clients** | Ensures identical schemas, auth isolation, and guardrails across Genie, Cursor, Claude, and MCP Inspector. | Slight overhead in serializing tool calls through the MCP layer compared to direct internal Python calls. |
| **Supabase PostgreSQL (`asyncpg`)** | Clean multi-user isolation, persistent carts/orders, and parity between local dev and deployment. | Higher setup overhead and latency than an in-memory or local SQLite database. |
| **Live LLM agent with strict tool schemas** | Handles natural language, Hinglish, multi-turn edits, and ambiguous prompts flexibly. | Higher latency and token cost (~$0.003/intent on the 25-intent eval suite) compared to deterministic rule engines. |
| **Flat ₹40 delivery + 5% tax in checkout** | Predictable, transparent totals for both users and automated budget checks. | Less realistic than dynamic distance-based or surge delivery pricing. |