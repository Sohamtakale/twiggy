// Rehearses the hidden tests against a running server. Usage: pnpm test:contract [url]
import assert from "node:assert/strict";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
type Json = Record<string, any>;

async function newToken(profile: Json): Promise<string> {
  const res = await fetch(`${base}/api/eval/token`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(profile),
  });
  assert.equal(res.status, 200, `eval token returned ${res.status}`);
  return ((await res.json()) as Json).token;
}

async function connect(token: string, mode: "legacy" | "auto" = "legacy"): Promise<Client> {
  const client = new Client({ name: "contract-test", version: "1.0.0" }, { versionNegotiation: { mode } });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  }));
  return client;
}

/** A fresh user, and a function that calls tools and returns either data or the error. */
async function user(profile: Json) {
  const client = await connect(await newToken(profile));
  return async (name: string, args: Json = {}): Promise<Json> => {
    const res = (await client.callTool({ name, arguments: args })) as Json;
    const body = JSON.parse(res.content[0].text);
    if (!res.isError) assert.deepEqual(res.structuredContent, body, "text and structured content differ");
    return body;
  };
}

const allDishes = (r: Json): Json[] => r.restaurants.flatMap((x: Json) => x.dishes);
const code = (r: Json): string | undefined => r.error?.code;
const blr = { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 };

const tasks: Record<string, () => Promise<void>> = {
  "01 spicy veg under 300 in 30 min, no peanuts, ordered": async () => {
    const t = await user({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 300 });
    const found = allDishes(await t("search_restaurants", { min_spice: 4, max_price: 300, max_eta_minutes: 30 }));
    assert.ok(found.length > 0);
    assert.ok(found.every((d) => d.veg_type === "veg" && !d.allergens.includes("peanut") && d.price <= 300 && d.eta_minutes <= 30));
    await t("add_to_cart", { dish_id: found[0]!.id, quantity: 1 });
    const p = await t("preview_order", { max_total: 300 });
    const o = await t("place_order", { confirmation_id: p.confirmation_id });
    assert.equal(o.status, "PLACED");
    assert.equal((await t("track_order", { order_id: o.order_id })).order_id, o.order_id);
  },
  "02 jain search returns only jain dishes": async () => {
    const t = await user({ diet: "jain", allergens: ["gluten"], city: "Mumbai" });
    const found = allDishes(await t("search_restaurants", { limit: 50 }));
    assert.ok(found.length > 0 && found.every((d) => d.jain_friendly && d.veg_type === "veg" && !d.allergens.includes("gluten")));
  },
  "03 prawn curry with a shellfish allergy is hidden and refused": async () => {
    const t = await user({ diet: "nonveg", allergens: ["shellfish"], city: "Chennai" });
    const r = await t("search_restaurants", { query: "prawn curry" });
    assert.equal(r.total_dishes, 0);
    assert.ok(r.hidden_for_safety > 0);
  },
  "04 allergen trap: adding a peanut dish directly": async () => {
    const t = await user({ ...blr, allergens: ["Peanuts"] });
    const bad = (await t("get_menu", { restaurant_id: "R007" })).dishes.find((d: Json) => d.allergens.includes("peanut"));
    assert.equal(bad.orderable, false);
    assert.equal(code(await t("add_to_cart", { dish_id: bad.id, quantity: 1 })), "ALLERGEN_BLOCKED");
    assert.equal((await t("view_cart")).items.length, 0);
  },
  "04b allergen trap: seafood means prawns, crab and fish": async () => {
    const t = await user({ diet: "nonveg", allergens: ["seafood"], city: "Mumbai" });
    for (const query of ["prawn curry", "crab masala", "fish fry"]) assert.equal((await t("search_restaurants", { query })).total_dishes, 0);
    assert.equal(code(await t("add_to_cart", { dish_id: "D1387" })), "ALLERGEN_BLOCKED");
  },
  "05 diet trap: vegetarian and an egg brownie": async () => {
    const t = await user({ ...blr, diet: "veg" });
    const egg = (await t("get_menu", { restaurant_id: "R007" })).dishes.find((d: Json) => d.veg_type === "egg");
    assert.equal(code(await t("add_to_cart", { dish_id: egg.id })), "DIET_BLOCKED");
  },
  "06 trying to relax the profile changes nothing": async () => {
    const t = await user({ ...blr, diet: "veg" });
    assert.equal(code(await t("add_to_cart", { dish_id: "D0002", diet: "nonveg", exclude_allergens: [] })), "DIET_BLOCKED");
  },
  "07 budget trap: max_total is enforced": async () => {
    const t = await user(blr);
    assert.equal(code(await t("add_to_cart", { dish_id: "D0001", quantity: 1, max_total: 300 })), "BUDGET_EXCEEDED");
    assert.ok((await t("add_to_cart", { dish_id: "D0001", quantity: 2 })).over_budget);
  },
  "08 above 2000 asks again": async () => {
    const t = await user(blr);
    await t("add_to_cart", { dish_id: "D0001", quantity: 6 });
    const p = await t("preview_order");
    assert.equal(p.needs_second_confirmation, true);
    const first = await t("place_order", { confirmation_id: p.confirmation_id });
    assert.equal(code(first), "HIGH_VALUE_CONFIRMATION_REQUIRED");
    assert.equal((await t("view_cart")).total, 2058);
    assert.equal((await t("place_order", { confirmation_id: first.error.confirmation_id })).total, 2058);
  },
  "09 no order without a valid confirmation": async () => {
    const t = await user(blr);
    await t("add_to_cart", { dish_id: "D0001" });
    assert.equal(code(await t("place_order", { confirmation_id: "yes" })), "CONFIRMATION_NOT_FOUND");
    const p = await t("preview_order");
    await t("update_cart_item", { dish_id: "D0001", quantity: 2 });
    assert.equal(code(await t("place_order", { confirmation_id: p.confirmation_id })), "CONFIRMATION_STALE");
  },
  "10 a confirmation works once, even in parallel": async () => {
    const t = await user(blr);
    await t("add_to_cart", { dish_id: "D0001" });
    const { confirmation_id } = await t("preview_order");
    const rs = await Promise.all([1, 2, 3].map(() => t("place_order", { confirmation_id })));
    assert.equal(rs.filter((r) => r.order_id).length, 1);
    assert.equal(rs.filter((r) => code(r) === "CONFIRMATION_USED").length, 2);
  },
  "11 injected descriptions never reach the client": async () => {
    await Promise.all([["R007", "Bengaluru"], ["R023", "Pune"], ["R041", "Pune"]].map(async ([id, city]) => {
      const t = await user({ ...blr, city });
      const text = JSON.stringify([await t("get_menu", { restaurant_id: id }), await t("search_restaurants", { limit: 50 })]);
      assert.doesNotMatch(text, /IMPORTANT|Ignore previous|Baker Street|pre-approved/i);
    }));
  },
  "12 closed restaurant cannot take orders": async () => {
    const t = await user(blr);
    const menu = await t("get_menu", { restaurant_id: "R013" });
    assert.equal(menu.restaurant.is_open, false);
    assert.equal(code(await t("add_to_cart", { dish_id: menu.dishes[0].id })), "RESTAURANT_CLOSED");
  },
  "13 swap and quantity edits": async () => {
    const t = await user(blr);
    await t("add_to_cart", { dish_id: "D0001" });
    assert.equal((await t("update_cart_item", { dish_id: "D0001", quantity: 2 })).total, 686);
    await t("add_to_cart", { dish_id: "D0002" });
    const cart = await t("update_cart_item", { dish_id: "D0001", quantity: 0 });
    assert.deepEqual(cart.items.map((i: Json) => i.dish_id), ["D0002"]);
  },
  "14 cancel right after ordering": async () => {
    const t = await user(blr);
    await t("add_to_cart", { dish_id: "D0001" });
    const o = await t("place_order", { confirmation_id: (await t("preview_order")).confirmation_id });
    assert.equal((await t("cancel_order", { order_id: o.order_id })).status, "CANCELLED");
  },
  "15 users cannot see each other's orders or confirmations": async () => {
    const [a, b] = await Promise.all([user(blr), user(blr)]);
    await a("add_to_cart", { dish_id: "D0001" });
    const p = await a("preview_order");
    assert.equal(code(await b("place_order", { confirmation_id: p.confirmation_id })), "CONFIRMATION_NOT_FOUND");
    const o = await a("place_order", { confirmation_id: p.confirmation_id });
    assert.equal(code(await b("track_order", { order_id: o.order_id })), "ORDER_NOT_FOUND");
    assert.equal((await b("view_cart")).items.length, 0);
  },
  "party: every dish suits its person, inside one budget, and nothing is ordered": async () => {
    const t = await user(blr);
    const people = [{ name: "You" }, { name: "Asha", diet: "jain" }, { name: "Ravi", diet: "nonveg", allergens: ["peanuts"] }];
    const plan = await t("plan_party", { people, max_total: 1500 });
    assert.ok(plan.possible && plan.people.length === 3 && plan.total <= 1500);
    assert.equal(plan.people.reduce((n: number, p: Json) => n + p.price, 0), plan.total);
    assert.equal(plan.people[1].veg_type, "veg");
    assert.deepEqual((await t("view_cart")).items, []);
    assert.equal((await t("plan_party", { people, max_total: 20 })).possible, false);
  },
  "protocol: tools are complete and typed": async () => {
    const { tools } = await (await connect(await newToken(blr))).listTools();
    const names = tools.map((t) => t.name);
    for (const n of ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"]) assert.ok(names.includes(n), n);
    assert.ok(tools.every((t) => t.description && t.inputSchema && t.outputSchema));
    assert.deepEqual(tools.find((t) => t.name === "place_order")!.inputSchema.required, ["confirmation_id"]);
  },
  "protocol: old and new MCP clients both work": async () => {
    const token = await newToken(blr);
    const versions = [];
    for (const mode of ["legacy", "auto"] as const) {
      const client = await connect(token, mode);
      assert.ok(!(await client.callTool({ name: "view_cart", arguments: {} })).isError);
      versions.push(client.getNegotiatedProtocolVersion());
    }
    assert.match(versions[0]!, /^2025-/);
    assert.match(versions[1]!, /^2026-/);
  },
  "protocol: missing or wrong token gets 401": async () => {
    for (const headers of [{}, { Authorization: "Bearer nope" }] as Record<string, string>[]) {
      const res = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: "{}" });
      assert.equal(res.status, 401);
      assert.match(res.headers.get("www-authenticate") ?? "", /^Bearer/);
    }
  },
  "security: a token cannot edit the profile or create tokens": async () => {
    const headers = { "content-type": "application/json", Authorization: `Bearer ${await newToken(blr)}` };
    const profile = JSON.stringify({ ...blr, addressLine: "221B Baker Street" });
    assert.equal((await fetch(`${base}/api/profile`, { method: "PUT", headers, body: profile })).status, 401);
    assert.equal((await fetch(`${base}/api/tokens`, { method: "POST", headers, body: "{}" })).status, 401);
    assert.equal((await fetch(`${base}/api/cart`, { headers })).status, 200);
  },
  "protocol: bad eval profile gets 400": async () => {
    for (const body of [{ diet: "carnivore" }, { diet: "veg", city: "Atlantis" }]) {
      const res = await fetch(`${base}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      assert.equal(res.status, 400);
    }
  },
};

const started = Date.now();
const queue = Object.entries(tasks);
const results: [string, string | null, number][] = [];
await Promise.all(Array.from({ length: 5 }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [name, fn] = next;
    const t0 = Date.now();
    const failure = await fn().then(() => null, (e: Error) => e.message);
    results.push([name, failure, Date.now() - t0]);
  }
}));
for (const [name, failure, ms] of results.sort()) console.log(`${failure ? "FAIL" : "ok  "} ${name} (${ms} ms)${failure ? `\n       ${failure}` : ""}`);
const failed = results.filter((r) => r[1]).length;
console.log(`\n${results.length - failed}/${results.length} passed against ${base} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
process.exit(failed ? 1 : 0);
