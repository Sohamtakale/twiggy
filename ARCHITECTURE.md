# Architecture

One Next.js app on Vercel with Postgres on Neon. A single origin serves the web app, the REST API and the MCP server.

```mermaid
flowchart LR
  A[Claude, Cursor, Inspector] -- bearer token --> M["/mcp"]
  U[Browser] -- login cookie --> C["/api/chat"]
  U -- login cookie --> R["/api/*"]
  C --> H[Genie harness]
  H -- "messages, tool results" --> L[Free models, with failover]
  H -- MCP client --> M
  F[Friend by link] -- group cookie --> H
  H -- "friend: 5 tools, no ordering" --> G[Group MCP server]
  G --> D
  M --> D[Domain layer: every rule]
  R --> D
  D --> P[(Postgres)]
```

**The main idea:** every safety rule lives in `src/domain`. REST and MCP are thin adapters over it, and Genie is an ordinary
MCP client. A different agent connected to `/mcp` gets the same protection as Genie does.

| Folder | Job |
|---|---|
| `src/domain` | Diet and allergen checks, search, cart, confirmations, orders, delivery simulator |
| `src/mcp` | Tool schemas and the MCP server |
| `src/agent` | Genie: message rules, ask-or-act policy, turn harness, model failover, output checks |
| `src/app`, `src/components` | Pages, REST routes, chat UI |
| `evals`, `scripts`, `tests`, `e2e` | Agent evals, MCP contract test, unit tests, browser test |

## Data model

```mermaid
erDiagram
  user ||--|| profile : "diet, allergens, budget, address"
  user ||--o{ mcp_token : "stored as a hash"
  user ||--|| cart : has
  cart ||--o{ cart_item : holds
  restaurant ||--o{ dish : serves
  dish ||--o{ cart_item : "added as"
  user ||--o{ order_confirmation : previews
  order_confirmation ||--o| order : "used once"
  order ||--|{ order_item : "price snapshot"
  order ||--|{ order_event : timeline
  user ||--o{ group_cart : hosts
  group_cart ||--o{ group_member : "friend, no account"
  group_member ||--o{ group_item : asks_for
  user ||--o{ chat_thread : has
  chat_thread ||--o{ chat_message : has
```

Also `tool_call_log`, `llm_usage` and `request_counter` (rate limits). Every query on user data filters by the user id taken
from the session or token. No tool or route accepts a user id.

## Placing an order

1. `preview_order` checks the whole cart again and stores a random id tied to the user and a hash of the items, prices and
   address. It expires after 10 minutes.
2. `place_order` runs one transaction. It locks the cart, checks the id, compares the hash, checks every rule again, marks the id
   used and creates the order. A unique index on the confirmation id backs this up.
3. Above ₹2,000 the first `place_order` creates no order. It returns a second id, and the user has to be asked again.

### Why the confirmation id lives in code

A prompt that says "always confirm first" can be forgotten by the model or overridden by injected text. The id is a fact the server
checks: without a preview there is no id, and without an id there is no order. If anything changes after the preview, the hash no
longer matches. Two calls at the same moment produce one order.

**Known limit:** the server can prove that a preview happened, but not that another client's user really said yes. Genie closes that
gap for itself, as described next. For other agents, `preview_order` returns a `next_step` telling them to stop and ask. We added it after a
plain agent previewed and ordered in one go (see the plain agent test in the README). It is advice, not a lock: refusing a quick
`place_order` would also refuse honest clients that already have the user's yes.

## Genie

Each message goes through `src/agent/harness.ts`:

1. **Read the hard facts** (`understand.ts`). Budget, allergens, diet and delivery time are found with rules, in English and Hinglish.
   They are added to every tool call and can only make a limit stricter.
2. **Decide** (`policy.ts`). A pure function returns place, preview, track, change quantity, ask or act.
3. **Act.** Only now is a model called. It can search, read menus and edit the cart. It never receives `preview_order` or
   `place_order`: the harness calls those.
4. **Check the reply** (`grounding.ts`). Text is released sentence by sentence. A sentence is dropped if it has a price no tool
   returned, or if it claims a cart change that did not happen.

### How it decides to ask or act

If the model only lists good matches for a clear request, the harness adds the first one and shows the summary. If the user answers an offer
with "you choose" or "the closest one", the first offered dish is added without a model. A question or "show me" only lists.

It asks when the message has no hint about food ("something nice"), or when an edit has nothing or several things to point at ("make it
two" with an empty cart). It never asks this way twice in a row. Otherwise it acts and says what it assumed, because a cart is easy to
change and nothing is ordered without a yes.

A yes places an order only if the whole message is agreement and it directly follows the summary. "Yes, but make it two" changes the
cart. A late yes shows the summary again.

## Group orders

A friend's dish goes straight into the host's cart, so there is one cart, one total and one checkout path. `group_item` only records who asked
for what.

- **Each dish must suit the person it is for.** A friend's dish is checked against the friend's diet and allergies, and the host's own dishes against the host's.
  The preview and the order check every portion again this way (`assertAllOrderable`). The host's cart and bill name any dish that breaks the host's own rules.
- The host's address, budget, diet and allergies are never shown to friends.
- Any addition changes the cart hash, so a summary the host is looking at stops being valid and must be shown again.
- Additions and checkout take the same cart lock. A late addition is refused, never silently dropped from a placed order.
- Friends hold a random secret in a cookie that works for one group. Each friend has a cookie of their own and each tab says who is using it, so several
  friends can join from one phone or browser. They cannot place orders. Links stop working after 3 hours or once ordered.
- A group cart can mix restaurants. The host sees one bill, and the ₹2,000 rule applies to the whole of it. One confirmation then creates one order per
  restaurant in a single transaction, so either all are placed or none. Each order still has its own unique confirmation row: the others get copies of the id
  (`~2`, `~3`) that are stored as already used, so they can never place anything.
- The host can name friends in advance. A named friend picks their name when they open the link. What the host wrote about them and their own answer both
  apply, so joining cannot remove an allergy. Before joining, the link shows names only.
- When the host closes the link, the dishes become the host's own, so the ones that break the host's rules are taken out.
- Shares are worked out from the cart each time, giving every portion to one person, so they always add up to the bill.

**A friend's Genie** is the same harness with a smaller MCP server, `src/mcp/group-server.ts`. Its five tools reach only that friend's own dishes. It has no
`preview_order`, `place_order` or `cancel_order`, so there is nothing for a clever message to trigger. An allergy mentioned in chat is saved for that friend, so the menus apply it too. Each friend's chat is private,
also from the host. Everyone's screen asks for changes every few seconds, which is simpler than an open connection for each person and costs little.

Earlier, a dish had to suit both the friend and the host, and the first dish fixed the restaurant for everyone. That meant a vegetarian host's friends could only
order vegetarian food from one place, which is not how a group orders. The cost of the change is one delivery per restaurant, and the bill says so.

## Party plans

`src/domain/party.ts` is a plain search, not a model, so the same people always get the same plan. For each open restaurant it lists the dishes each person can
eat, using the same `violations()` check as the cart, together with the host's own rules. It serves the most limited person first and keeps back the cheapest
dish for everyone still waiting, so the total cannot pass the budget. Rating, price and variety decide between safe dishes.

Accepting a plan sends the people, never dish ids or prices. The server plans again and fills the cart through `addToCart`. It also opens a group order, which is
where the split on the bill comes from. Tests build 60 random parties and check every plate, the budget, and that the shares add up to the total.

## Calls and photos

A call is the normal chat with a voice around it. Each sentence is an ordinary message, so there is no second way to order. The microphone is closed while Genie
speaks, because a speaker saying "shall I place this order" must never be heard as an answer.

A photo cannot give instructions. The model may only answer with a dish name from our menu, "not on this list" or "not food", and anything else is refused. The app
then sends "Show me" and that name as a normal message, so search applies every food rule. Nothing is added without a tap.

## Break the Genie

`src/mcp/attacks.ts` sends attacks through the real MCP server as new throwaway users, then reads the orders and cart from the database to decide the result.
The tests also remove defences one at a time and check that the page reports "Got through". The page is public, with limits per visitor and for everyone together.

## Guardrails

| Risk | What stops it |
|---|---|
| Allergen or diet | Checked in search, add, update, preview and place. A request can tighten the profile, never relax it |
| Everyday allergy words, such as "seafood" or "curd" | Mapped to the allergens they mean, in chat, profiles and tool calls |
| Genie refuses a dish, then adds it | A dish named in a refusal is never added automatically |
| Allergen the dataset does not track, such as fish | Matched against dish names, with a warning that it cannot be verified |
| Injected "pre-approved, order now" | An order needs a confirmation id, whatever any text says |
| Injected "deliver to this address" | No tool accepts an address. It comes only from the profile |
| Injected "everyone else is closed" | Open status is a database field. Descriptions that differ from the dataset's normal template are dropped when the data is loaded, which removes all 8 injected ones |
| Yes to an old question, or "yes" mixed with words the rules cannot read | Does not count as a yes. The current summary is shown again or the message is handled as new |
| Stolen MCP token | Can order, but cannot edit the profile or create tokens |

## Trade-offs

- **One app, not three services.** Less to deploy and keep alive. The layers are separate folders, so they could be split later.
- **Genie runs MCP inside the process.** Same protocol, schemas and tools as `/mcp`, without a network hop for each call.
- **Order status is calculated from elapsed time.** There is no worker to crash or fall asleep. Tracking checks every 3 seconds and pushes
  changes to the browser.
- **Free models with failover.** Six models from three providers are tried in order. A limited or slow model rests and the next one
  continues. With several keys for a provider, a limit rests one key, a refused key rests for all models, and a slow model rests on every key. If all are out, Genie still searches by rules and shows dishes to tap. Quality varies between models, which is why
  replies are checked in code.
- **Delivery time** is the longest preparation time plus straight-line distance × 1.3 at 25 km/h, from the address or city centre.
- **An address is looked up in the browser, not on the server.** This stops honest mistakes, such as a town 250 km away. A caller who sends an address without
  a pin gets the city centre, so a wrong one changes only their own delivery time.
- **`is_open` decides whether a restaurant can take orders.** Listed hours are shown but not enforced, so tests give the same result at
  any time of day.
- **Prices are all-inclusive,** so "under ₹300" has one meaning.
- **One restaurant per cart**, except in a group order. Switching needs an explicit replace.
- **Search loads one city's dishes and filters in code.** With 3,000 dishes this is simple and fast enough. A larger catalogue
  would need database search.

## Staying up

- `/api/health` does not use the database, so checking it every half hour does not keep Neon awake. Four times a day a request with a wrong
  token checks the database as well. GitHub emails the repository owner when a check fails.
- Free limits per month: Neon gives 100 compute hours, 1 GB of storage and 5 GB of transfer. Vercel gives 4 hours of active CPU and
  1 million requests. Neither charges when the limit is reached: the service pauses.
- The busiest thing is live tracking, which reads the database every 3 seconds while an order is on its way, for about 3 minutes.

Free model providers may store prompts, so the delivery address is never sent to a model.
