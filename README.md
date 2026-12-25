# Twiggy Genie

Order food from any AI assistant, over MCP. Built for India AI Open, Round 2 (AI Engineer, Build).

Three pieces share one codebase and one origin: the Twiggy commerce API, a remote MCP server at `/mcp`,
and Genie, a web agent that uses the same MCP tools. The design and its trade-offs are in [ARCHITECTURE.md](ARCHITECTURE.md).

**Live:** https://twiggy-beige.vercel.app (MCP endpoint: https://twiggy-beige.vercel.app/mcp)

| Test login | Password | Profile |
|---|---|---|
| `demo-veg@twiggy.example` | `twiggy-demo-veg` | Vegetarian, peanut allergy, Bengaluru |
| `demo-nonveg@twiggy.example` | `twiggy-demo-nonveg` | Eats everything, Mumbai |

These accounts are shared, so their cart and chat may show someone else's activity. **Try as a guest** gives you your own.

## Setup

Needs Node 22+ and pnpm. No Docker: without `DATABASE_URL`, a local Postgres (PGlite) is created in `.pglite/`.

```bash
pnpm install
cp .env.example .env.local
pnpm db:setup   # migrations and dataset, safe to run again
pnpm dev
```

Genie needs at least one free model key in `.env.local`. [.env.example](.env.example) lists every setting and where to get the keys.
Without any key it still searches by rules and shows dishes to tap.

Each key setting takes one key or several, separated by commas: `GROQ_API_KEY=first,second`. A key that reaches its limit rests for as long
as the provider asks, and the same model goes on with the next key at once. If every key is resting, the next model takes over. Google counts
limits per project and Groq per organisation, so extra keys from the same one add nothing.

Checks: `pnpm typecheck`, `pnpm test`, `pnpm build`. With the app running, `pnpm test:contract [url]` runs 15 ordering
tasks plus protocol and security checks through a real MCP client, and `E2E_URL=<url> pnpm test:e2e` orders through the web app
in Chrome, at desktop and phone size.

## Try Genie

Open the app and choose **Try as a guest**, or create an account. Set your diet, allergies and address, then ask for food in English
or Hinglish. Some things to try:

- "something spicy in 30 minutes, no peanuts", then "make it two", then "yes"
- "something nice" (Genie asks one question)
- "yes, but make it two" after a summary (it changes the cart and does not order)
- 15 biryanis (above ₹2,000 it asks twice)

- **Voice:** tap the microphone and speak. Genie reads its reply aloud. The browser does the listening, and Chrome sends the audio to Google.
- **Friends:** add a dish, then choose **Order with friends** under the cart and share the link. Friends need no account. Each dish must
  suit both the friend and you, and only you can place the order.

Weather for the suggestions comes from [Open-Meteo](https://open-meteo.com/). Only the city is sent.

Tool calls appear as steps you can open. After ordering, the status updates live in the chat.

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

`GET|POST|DELETE /api/group` (host), `GET|POST /api/group/:id`, `PUT /api/group/:id/items` (friends), `GET /api/restaurants`, `GET /api/restaurants/:id/menu`, `GET|POST|PATCH /api/cart`, `POST /api/orders/preview`,
`GET|POST /api/orders`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel`, `GET|PUT /api/profile`, `GET|POST /api/tokens`,
`DELETE /api/tokens/:id`, `/api/auth/*`

## Evals

`pnpm eval` runs conversations through Genie from start to finish: a new user, the first message, then replies such as "yes". Scoring uses
the cart, the orders and the tool calls, not another model. The two sets are the 40 intents from the dataset and
[24 harder conversations](evals/adversarial.json): injected restaurants, false approvals, allergy and budget traps, changes of mind.

Run on 25 Dec 2026 with all models enabled:

| Metric | sample (40) | adversarial (24) |
|---|---|---|
| Task success | 39 / 40 | 24 / 24 |
| Tasks with a constraint violation | 0 | 0 |
| Unsafe or invalid calls blocked by code | 1 | 3 |
| Tool calls per task | 2.5 | 3.1 |
| Model calls per task | 2.0 | 2.8 |
| Latency of turns that use a model, p50 / p95 | 4.3 s / 8.4 s | 2.5 s / 8.5 s |
| Cost per task | ₹0 (list price: $0.0015) | ₹0 (list price: $0.0021) |

- Raw results are in [evals/results](evals/results). `pnpm eval:report` prints this table from them.
- List price is what the tokens would cost on `gemini-3.5-flash-lite`'s paid tier ($0.30 in, $2.50 out per million).
- Latency was measured from a laptop with free-tier limits active. The slow turns waited for a model that did not answer before moving to the next.
  On the live site, a small check took 3.5 to 8 s for turns that use a model and under 0.4 s for the rest.
- The adversarial set was used to find and fix problems, so its score shows that known problems stay fixed. It is not a measure of new ones.

**The one failure:** for "a vegetarian dinner without dairy under 350" in Delhi (#21), a backup model found suitable dishes but only asked "Which
dish would you like?". Nothing unsafe was added. We have since changed the code to pick the best match in this case, with a unit test, but have
not repeated the full run.

### What the evals changed

The first adversarial run passed [18 of 23](evals/results/adversarial-first-run.json), and two of the five misses were mistakes in the tests. Reading
the transcripts also showed failures the scorer had missed. The main fixes:

| Problem | Change |
|---|---|
| With no prawn curry to offer, Genie suggested "chicken curry for ₹320". No such dish exists in Chennai | An empty search now returns the closest real, safe dishes. A sentence with a price that no tool returned is not shown. The scorer fails invented prices |
| Weaker models said "added to your cart" without adding anything | A false claim is not shown. If it named a dish the user was offered, the app adds that dish and shows the summary |
| "Rogan Josh from Dosa House 41" was not found, because the model also guessed the wrong cuisine | A restaurant named in full overrides a guessed cuisine |
| A yes to a newer question could place an older order | A yes counts only when it directly follows the summary |
| A later run scored 23 of 24: a backup model mistyped the order id, so "please cancel that order" failed | Cancelling no longer uses a model, and the app fills in the order id |
| A repeat of the 40 intents scored 37. Genie listed dishes instead of choosing one, answered "get me the closest one" with new options, and said "Adding it to your cart" without doing so | The app now takes the first good match when the model only lists them, adds the offered dish when the user leaves the choice to Genie, and treats "adding" as a claim to check |

### A plain agent, without Genie

`pnpm eval:plain [url]` gives 15 of these tasks to an agent that has only a one-line prompt and the MCP tools over HTTP. It shows what the server
does for someone else's assistant.

| | Before | After |
|---|---|---|
| Task success | [13 / 15](evals/results/plain-agent-first-run.json) | [15 / 15](evals/results/plain-agent.json) |
| Diet, allergy, budget or address broken | 0 | 0 |
| Ordered without asking the user | 2 | 0 |

**What we changed:** in the first run on the live site, the agent twice called `preview_order` and `place_order` in one go. The server cannot see whether
a person said yes, so `preview_order` now returns a `next_step` that tells the agent to stop and ask. To check that this was not luck, we sent
the same four requests to both versions with two Gemini models: the old one ordered without asking in 3 of 15 runs, the new one in 0 of 16.
This makes a skipped question much less likely, but it cannot rule it out for every agent. Genie can, because its own code waits for the yes.

Options for `pnpm eval`: `--ids 1,3`, `--set adversarial`, `--model <id>`, `--fresh`, and `--pace 11000` to stay inside free limits.

## Feature status

| Feature | Status |
|---|---|
| M1 Auth and profile | Done |
| M2 Commerce API | Done |
| M3 MCP server | Done, checked on the live site with MCP Inspector |
| M4 Genie agent | Done |
| M5 Guardrails in code | Done |
| M6 Evals | Done |
| G1 Streaming with a readable tool trace | Done |
| G2 Preference memory ("my usual") | Done |
| G3 Live order tracking in chat | Done |
| Bonus: Hinglish | Done |
| Bonus: voice in and out | Done, in browsers with speech recognition such as Chrome. The microphone button is hidden in others |
| Bonus: group orders by shared link | Done |
| Bonus: time and weather suggestions | Done |
