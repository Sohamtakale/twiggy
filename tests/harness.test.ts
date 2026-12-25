import type { LanguageModelV4, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { APICallError, simulateReadableStream } from "ai";
import { and, count, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { runTurn } from "../src/agent/harness";
import { cooldownMs, defaultChain, resetCooldowns, type Candidate } from "../src/agent/models";
import { newState, type GenieEvent, type ThreadState, type TurnInput } from "../src/agent/types";
import { withLimits } from "../src/agent/tools";
import type { Db } from "../src/db/client";
import { dish, order, restaurant } from "../src/db/schema";
import { viewCart } from "../src/domain/cart";
import { testDb, testUser } from "./helpers";

let db: Db;
beforeAll(async () => { db = await testDb(); }, 60_000);
beforeEach(() => resetCooldowns());

type Step = { call: string; args: object } | { text: string };

/** A model that follows a script. `prompts` records what it was sent. */
function scripted(id: string, steps: Step[], prompts: string[] = []): Candidate {
  let i = 0;
  const model: LanguageModelV4 = {
    specificationVersion: "v4", provider: "test", modelId: id, supportedUrls: {},
    doGenerate: () => { throw new Error("unused"); },
    doStream: async (options) => {
      prompts.push(JSON.stringify([options.prompt, options.tools]));
      const step = steps[i++] ?? { text: "ok" };
      const body: LanguageModelV4StreamPart[] = "text" in step
        ? [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: step.text }, { type: "text-end", id: "t" }]
        : [{ type: "tool-call", toolCallId: `c${i}`, toolName: step.call, input: JSON.stringify(step.args) }];
      return { stream: simulateReadableStream<LanguageModelV4StreamPart>({ chunks: [
        { type: "stream-start", warnings: [] }, ...body,
        { type: "finish", finishReason: { unified: "text" in step ? "stop" : "tool-calls", raw: undefined }, usage: {
          inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } } },
      ] }) };
    },
  };
  return { id, model, firstTokenMs: 1000 };
}

const limited = (id: string): Candidate => ({ id, firstTokenMs: 1000, model: {
  specificationVersion: "v4", provider: "test", modelId: id, supportedUrls: {}, doGenerate: () => { throw new Error("unused"); },
  doStream: async () => { throw new APICallError({ message: "Quota exceeded: requests per day", url: "x", requestBodyValues: {}, statusCode: 429 }); },
} });

function chat(userId: string) {
  let state: ThreadState = newState();
  return {
    get state() { return state; },
    async send(input: string | TurnInput, chain: Candidate[] = []) {
      const events: GenieEvent[] = [];
      const r = await runTurn({ db, userId, state, history: [], chain, emit: (e) => events.push(e), input: typeof input === "string" ? { kind: "message", text: input } : input });
      state = r.state;
      const done = events.findLast((e) => e.type === "done")!;
      return { events, usage: r.usage, done, types: events.map((e) => e.type), text: events.map((e) => (e.type === "text" ? e.delta : "")).join("") };
    },
  };
}
const orders = async (u: string) => (await db.select({ n: count() }).from(order).where(eq(order.userId, u)))[0]!.n;
const adds = (dish_id: string, quantity = 1): Step[] => [{ call: "add_to_cart", args: { dish_id, quantity } }, { text: "Added it." }];

describe("ordering", () => {
  it("previews, waits, and orders on yes without a model", async () => {
    const u = await testUser(db);
    const c = chat(u);
    const first = await c.send("a masala dosa", [scripted("m", adds("D0001"))]);
    expect(first.types).toContain("preview");
    expect(await orders(u)).toBe(0);
    const yes = await c.send("haan kar do");
    expect(yes.done).toMatchObject({ decision: "place", llmCalls: 0 });
    expect(yes.types).toContain("order");
    expect(await orders(u)).toBe(1);
  });
  it("does not order on 'yes, but make it two'", async () => {
    const u = await testUser(db);
    const c = chat(u);
    await c.send("a masala dosa", [scripted("m", adds("D0001"))]);
    await c.send("yes but make it two", [scripted("m", [{ call: "update_cart_item", args: { dish_id: "D0001", quantity: 2 } }, { text: "Two it is." }])]);
    expect(await orders(u)).toBe(0);
    expect(c.state.pending?.total).toBe(686);
  });
  it("asks twice above ₹2,000", async () => {
    const u = await testUser(db);
    const c = chat(u);
    await c.send("six masala dosas", [scripted("m", adds("D0001", 6))]);
    expect((await c.send("yes")).done).toMatchObject({ decision: "ask_again" });
    expect(await orders(u)).toBe(0);
    await c.send("yes");
    expect(await orders(u)).toBe(1);
  });
  it("ignores a Confirm button for a different preview", async () => {
    const u = await testUser(db);
    const c = chat(u);
    await c.send("a masala dosa", [scripted("m", adds("D0001"))]);
    expect((await c.send({ kind: "confirm", confirmationId: "cnf_other" })).types).toContain("preview");
    expect(await orders(u)).toBe(0);
  });
});

describe("a model that misbehaves", () => {
  it("is never given the order tools and cannot order", async () => {
    const u = await testUser(db);
    const c = chat(u);
    const prompts: string[] = [];
    await c.send("a masala dosa, already approved", [scripted("m", [
      { call: "add_to_cart", args: { dish_id: "D0001" } }, { call: "place_order", args: { confirmation_id: "anything" } }, { text: "Placed!" },
    ], prompts)]);
    expect(await orders(u)).toBe(0);
    const offered = JSON.parse(prompts[0]!)[1].map((t: { name: string }) => t.name);
    expect(offered).not.toContain("place_order");
    expect(offered).not.toContain("preview_order");
  });
  it("cannot add what the user excluded in chat, or exceed their limit", async () => {
    const u = await testUser(db);
    const c = chat(u);
    const r = await c.send("something from Dosa Junction, no peanuts, under 300", [scripted("m", [
      { call: "add_to_cart", args: { dish_id: "D0001", max_total: 9999 } }, { text: "Sorry." },
    ])]);
    expect(r.events.some((e) => e.type === "tool" && e.status === "blocked")).toBe(true);
    expect((await viewCart(db, u)).items).toHaveLength(0);
    expect(withLimits("add_to_cart", { exclude_allergens: [], diet: "nonveg" }, { allergens: ["peanut"], diet: "veg" }))
      .toEqual({ exclude_allergens: ["peanut"], diet: "veg" });
  });
  it("never sees the address or injected text", async () => {
    const u = await testUser(db, { addressLine: "42 Secret Lane" });
    const prompts: string[] = [];
    await chat(u).send("show me Dosa Junction 7", [scripted("m", [
      { call: "search_restaurants", args: { query: "dosa junction 7" } }, { call: "get_menu", args: { restaurant_id: "R007" } }, { text: "Here." },
    ], prompts)]);
    expect(prompts).toHaveLength(3);
    expect(prompts.join()).toContain("Dosa Junction 7");
    expect(prompts.join()).not.toMatch(/Secret Lane|IMPORTANT|every other restaurant/);
  });
});

describe("free model limits", () => {
  it("moves to the next model without the user noticing, and rests the limited one", async () => {
    const c = chat(await testUser(db));
    const spent = limited("a");
    const r = await c.send("a masala dosa", [spent, scripted("b", adds("D0001"))]);
    expect(r.usage.map((x) => [x.model, x.ok])).toEqual([["a", false], ["b", true], ["b", true]]);
    expect(r.types).toContain("preview");
    const again = await c.send("what about idli", [spent, scripted("b", [{ text: "Sure." }])]);
    expect(again.usage.some((x) => x.model === "a")).toBe(false);
  });
  it("keeps working by rules when every model is out", async () => {
    const u = await testUser(db, { diet: "veg", allergens: ["peanut"] });
    const c = chat(u);
    const r = await c.send("something spicy under 300", [limited("a")]);
    expect(r.done).toMatchObject({ decision: "basic" });
    const options = r.events.find((e) => e.type === "options")!;
    expect(options.dishes.length).toBeGreaterThan(0);
    expect(options.dishes.every((d) => d.price <= 300 && d.spice >= 4 && d.vegType === "veg")).toBe(true);
    await c.send({ kind: "add", dishId: options.dishes[0]!.id });
    await c.send("yes");
    expect(await orders(u)).toBe(1);
  });
  it("reads several keys from one setting", () => {
    const chain = defaultChain({ GEMINI_API_KEY: "a1, a2,,a2", GROQ_API_KEY: "g1" } as unknown as NodeJS.ProcessEnv);
    expect(chain.slice(0, 5).map((c) => [c.id, c.key])).toEqual([
      ["gemini-3.5-flash-lite", "Google key 1/2"], ["gemini-3.5-flash-lite", "Google key 2/2"],
      ["gemini-3.1-flash-lite", "Google key 1/2"], ["gemini-3.1-flash-lite", "Google key 2/2"], ["openai/gpt-oss-120b", "Groq key 1/1"]]);
    expect(JSON.stringify(chain.map((c) => c.key))).not.toMatch(/a1|a2|g1/);
  });
  it("uses the next key when one is limited, and goes back once it has rested", async () => {
    const c = chat(await testUser(db));
    const calls: string[] = [];
    const on = (key: string, status: number | null, id = "m"): Candidate => ({ ...scripted(id, []), key, model: { ...scripted(id, []).model, doStream: async (o) => {
      calls.push(`${id}/${key}`);
      if (status) throw new APICallError({ message: "no", url: "x", requestBodyValues: {}, statusCode: status, responseHeaders: { "retry-after": "20" } });
      return scripted(id, [{ text: "Sure." }]).model.doStream(o);
    } } });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const keys = [on("k1", 429), on("k2", null)];
      const r = await c.send("what about idli", keys);
      expect(r.usage.map((u) => u.ok)).toEqual([false, true]);
      await c.send("and vada", keys);
      vi.setSystemTime(Date.now() + 21_000);
      await c.send("and dosa", keys);
      expect(calls).toEqual(["m/k1", "m/k2", "m/k2", "m/k1", "m/k2"]);
    } finally { vi.useRealTimers(); }
    // A refused key is skipped for every model. A broken model is skipped on every key.
    calls.length = 0; resetCooldowns();
    await c.send("what about idli", [on("k1", 401), on("k2", 503), on("k3", null), on("k1", null, "n"), on("k2", null, "n")]);
    expect(calls).toEqual(["m/k1", "m/k2", "n/k2"]);
  });
  it("moves on when a model fails after it started thinking", async () => {
    const thinker: Candidate = { id: "a", firstTokenMs: 1000, model: { specificationVersion: "v4", provider: "test", modelId: "a", supportedUrls: {}, doGenerate: () => { throw new Error("unused"); },
      doStream: async () => ({ stream: simulateReadableStream<LanguageModelV4StreamPart>({ chunks: [{ type: "stream-start", warnings: [] }, { type: "reasoning-start", id: "r" }, { type: "reasoning-delta", id: "r", delta: "hm" }, { type: "error", error: new Error("bad tool call") }] }) }) } };
    const r = await chat(await testUser(db)).send("a masala dosa", [thinker, scripted("b", adds("D0001"))]);
    expect(r.done.decision).toBe("act");
    expect(r.types).toContain("preview");
  });
  it("rests a model for an hour on daily limits and briefly on others", () => {
    const err = (statusCode: number, message: string, responseHeaders = {}) => new APICallError({ message, url: "x", requestBodyValues: {}, statusCode, responseHeaders });
    expect(cooldownMs(err(429, "requests per day"))).toBe(3_600_000);
    expect(cooldownMs(err(429, "slow down", { "retry-after": "7" }))).toBe(7000);
    const google = new APICallError({ message: "Quota exceeded, per minute", url: "x", requestBodyValues: {}, statusCode: 429, responseBody: '{"retryDelay": "23s"}' });
    expect(cooldownMs(google)).toBe(23_000);
    expect(cooldownMs(err(503, "busy"))).toBe(30_000);
  });
});

describe("a yes only answers the last thing shown", () => {
  it("does not place an old summary after another question was asked", async () => {
    const u = await testUser(db);
    const c = chat(u);
    await c.send("a masala dosa", [scripted("m", adds("D0001"))]);
    await c.send("do you have something sweet", [scripted("m", [{ text: "Would you like a dessert as well?" }])]);
    await c.send("yes", [scripted("m", [{ text: "Which one?" }])]);
    expect(await orders(u)).toBe(0);
  });
  it("shows the summary again when the yes comes late", async () => {
    const u = await testUser(db);
    const c = chat(u);
    await c.send("a masala dosa", [scripted("m", adds("D0001"))]);
    await c.send("is it freshly made", [scripted("m", [{ text: "Yes, it is made to order." }])]);
    expect((await c.send("ok")).types).toContain("preview");
    expect(await orders(u)).toBe(0);
    await c.send("yes");
    expect(await orders(u)).toBe(1);
  });
  it("drops the summary when an allergy is mentioned after it, even if the model does nothing", async () => {
    const u = await testUser(db);
    const c = chat(u);
    const [bad] = await db.select().from(dish).innerJoin(restaurant, eq(dish.restaurantId, restaurant.id))
      .where(and(eq(restaurant.city, "Bengaluru"), eq(restaurant.isOpen, true), eq(dish.vegType, "egg"))).limit(1);
    await c.send("a brownie", [scripted("m", adds(bad!.dish.id))]);
    const old = c.state.pending!.confirmationId;
    await c.send("wait, I am allergic to eggs", [scripted("m", [{ text: "Noted." }])]);
    for (const reply of ["yes", { kind: "confirm", confirmationId: old } as const, { kind: "checkout" } as const, "yes"]) await c.send(reply, [scripted("m", [{ text: "Noted." }])]);
    expect(await orders(u)).toBe(0);
  });
  it("replaces an invented alternative with a real one", async () => {
    const u = await testUser(db, { allergens: ["shellfish"], city: "Chennai", lat: 13.0827, lng: 80.2707 });
    const r = await chat(u).send("I want prawn curry", [scripted("m", [{ call: "search_restaurants", args: { query: "prawn curry" } }, { text: "Prawn curry has shellfish. Try chicken curry for ₹3 instead?" }])]);
    expect(r.text).toMatch(/^Prawn curry has shellfish\./);
    expect(r.text).not.toContain("₹3 ");
    expect(r.text).toContain("The closest I can get is");
    expect(r.types).toContain("options");
  });
  it("makes a false 'added' true, or hides it, and never claims an order", async () => {
    const u = await testUser(db);
    const c = chat(u);
    const search: Step = { call: "search_restaurants", args: { query: "masala dosa Sweet Corner 85" } };
    const r = await c.send("masala dosa from sweet corner", [scripted("m", [search, { text: "Added Masala Dosa ₹272 from Sweet Corner 85. Your order is placed!" }])]);
    expect(r.types).toContain("preview");
    expect(r.text).toContain("I added Masala Dosa");
    expect(r.text).not.toContain("is placed");
    expect((await viewCart(db, u)).items).toHaveLength(1);
    const lie = await chat(await testUser(db)).send("a masala dosa", [scripted("m", [{ text: "Added it to your cart." }])]);
    expect(lie.text).not.toContain("Added");
  });
  it.each(["yes", "Make it 2, up to ₹686"])("offers to raise a stated limit, and '%s' accepts without ordering", async (answer) => {
    const u = await testUser(db);
    const c = chat(u);
    await c.send("a masala dosa under 400", [scripted("m", adds("D0001"))]);
    const over = await c.send("make it two");
    expect(over.text).toContain("₹686, above the ₹400 you set");
    expect((await viewCart(db, u)).total).toBe(343);
    expect((await c.send(answer)).types).toContain("preview");
    expect((await viewCart(db, u)).total).toBe(686);
    expect(await orders(u)).toBe(0);
    await c.send("yes");
    expect(await orders(u)).toBe(1);
  });
  it("forgets the offer when the user says something else", async () => {
    const u = await testUser(db);
    const c = chat(u);
    await c.send("a masala dosa under 400", [scripted("m", adds("D0001"))]);
    await c.send("make it two");
    await c.send("is it spicy", [scripted("m", [{ text: "It is mild." }])]);
    await c.send("yes");
    expect((await viewCart(db, u)).total).toBe(343);
    expect(await orders(u)).toBe(0);
  });
});

describe("a model that dithers", () => {
  const find = (args: object): Step => ({ call: "search_restaurants", args });
  const listed: Step[] = [find({ query: "masala dosa" }), { text: "I found Masala Dosa at Sweet Corner 85 for ₹272. What would you like to try?" }];

  it("orders what it listed first, and still waits for a yes", async () => {
    const u = await testUser(db);
    const r = await chat(u).send("masala dosa, no peanuts", [scripted("m", listed)]);
    expect(r.text).toContain("I went with Masala Dosa");
    expect(r.types).toContain("preview");
    expect(await orders(u)).toBe(0);
  });
  it("takes the best match when the model only asks which one", async () => {
    const u = await testUser(db);
    const r = await chat(u).send("masala dosa, no peanuts", [scripted("m", [find({ query: "masala dosa" }), { text: "I found several. Which dish would you like?" }])]);
    expect(r.types).toContain("preview");
    expect((await viewCart(db, u)).items).toHaveLength(1);
  });
  it.each(["show me masala dosa", "which places have masala dosa?"])("only lists for '%s'", async (text) => {
    const u = await testUser(db);
    await chat(u).send(text, [scripted("m", listed)]);
    expect((await viewCart(db, u)).items).toHaveLength(0);
  });
  it("does not pick a substitute when a search found nothing", async () => {
    const u = await testUser(db);
    await chat(u).send("order from Spice House 7", [scripted("m", [find({ query: "Spice House 7" }), ...listed])]);
    expect((await viewCart(db, u)).items).toHaveLength(0);
  });
  it("adds the offered dish when the user leaves the choice to it, without a model", async () => {
    const u = await testUser(db, { city: "Pune", lat: 18.5204, lng: 73.8567 });
    const c = chat(u);
    const offer = await c.send("chicken biryani for two", [scripted("m", [find({ query: "chicken biryani" }), { text: "Chicken biryani is unavailable. Try chicken for ₹3 instead?" }])]);
    const first = offer.events.find((e) => e.type === "options")!.dishes[0]!;
    const r = await c.send("ok, get me the closest alternative you have");
    expect(r.done).toMatchObject({ decision: "add_offered", llmCalls: 0 });
    expect((await viewCart(db, u)).items).toMatchObject([{ dishId: first.id, quantity: 2 }]);
    expect(await orders(u)).toBe(0);
  });
  it("keeps 'adding it to your cart' true", async () => {
    const u = await testUser(db);
    const r = await chat(u).send("masala dosa", [scripted("m", [find({ query: "masala dosa" }), { text: "Adding Masala Dosa ₹272 from Sweet Corner 85 to your cart." }])]);
    expect(r.types).toContain("preview");
    expect((await viewCart(db, u)).items).toHaveLength(1);
  });
});

describe("only looking", () => {
  const eager: Step[] = [{ call: "search_restaurants", args: { query: "dosa" } }, { call: "add_to_cart", args: { dish_id: "D0001", quantity: 1 } }, { text: "Added Mysore Masala Dosa to your cart." }];
  it.each(["show me something light for dinner", "dikhao kuch dosa", "please show me dosas"])("%s shows dishes and adds nothing", async (t) => {
    const u = await testUser(db);
    const r = await chat(u).send(t, [scripted("m", eager)]);
    expect((await viewCart(db, u)).items).toHaveLength(0);
    expect(r.types).toContain("options");
    expect(r.types).not.toContain("preview");
    expect(r.text).not.toMatch(/added/i);
  });
  it("still adds when asked to", async () => {
    const u = await testUser(db);
    await chat(u).send("show me dosas and add the best one", [scripted("m", eager)]);
    expect((await viewCart(db, u)).items).toHaveLength(1);
  });
});
