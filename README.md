# Twiggy Genie

Order food from any AI assistant, over MCP. Built for India AI Open, Round 2 (AI Engineer, Build).

Three pieces share one codebase and one origin: the Twiggy commerce API, a remote MCP server at `/mcp`,
and Genie, a web agent that uses the same MCP tools.

## Setup

Needs Node 22+ and pnpm. No Docker: without `DATABASE_URL`, a local Postgres (PGlite) is created in `.pglite/`.

```bash
pnpm install
cp .env.example .env.local
pnpm db:setup   # migrations and dataset, safe to run again
pnpm dev
```

Checks: `pnpm typecheck`, `pnpm test`, `pnpm build`. With the app running, `pnpm test:contract [url]` runs 15 ordering
tasks plus protocol and security checks through a real MCP client.

## Get a test token

```bash
curl -X POST "$URL/api/eval/token" -H "content-type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_..."}
```

Each call creates a new user with that profile. `diet` is `veg`, `jain`, `eggetarian` or `nonveg`. Tokens last 60 days.
Signed-in users create and revoke their own tokens through `/api/tokens`.

## Connect an MCP client

The endpoint is `$URL/mcp` (Streamable HTTP) with the header `Authorization: Bearer <token>`.

**Cursor** (`.cursor/mcp.json`):

```json
{ "mcpServers": { "twiggy": { "url": "https://YOUR-APP/mcp", "headers": { "Authorization": "Bearer twg_..." } } } }
```

**MCP Inspector:** run `npx @modelcontextprotocol/inspector`, choose Streamable HTTP, then enter the URL and the bearer token.

| Tool | Purpose |
|---|---|
| `search_restaurants` | Dishes the user can have, by text, cuisine, price, spice, rating and delivery time |
| `get_menu` | A full menu, with the reason when a dish is blocked |
| `add_to_cart`, `update_cart_item`, `view_cart` | Cart changes. Quantity 0 removes a dish |
| `preview_order` | Final check. Returns a `confirmation_id` valid for 10 minutes |
| `place_order` | Needs that id. Above ₹2,000 it asks for a second confirmation |
| `track_order`, `cancel_order` | Status, and cancelling before preparation starts |
| `get_preferences` | Profile and usual dishes |

## REST API

Same rules as the MCP tools, using a login cookie or a bearer token. Profile and token changes need a login.

`GET /api/restaurants`, `GET /api/restaurants/:id/menu`, `GET|POST|PATCH /api/cart`, `POST /api/orders/preview`,
`GET|POST /api/orders`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel`, `GET|PUT /api/profile`, `GET|POST /api/tokens`,
`DELETE /api/tokens/:id`, `/api/auth/*`

## Feature status

| Feature | Status |
|---|---|
| M1 Auth and profile | API done, screens not started |
| M2 Commerce API | Done |
| M3 MCP server | Done, not yet checked in a desktop client |
| M4 Genie agent | Not started |
| M5 Guardrails in code | Server rules done, agent turn gate not started |
| M6 Evals | Not started |
