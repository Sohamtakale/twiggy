/** Holes found by talking to the live site as a judge would. Each case failed before its fix. */
import type { LanguageModelV4, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { simulateReadableStream } from "ai";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import dishes from "../data/dishes.json";
import { runTurn } from "../src/agent/harness";
import { resetCooldowns, type Candidate } from "../src/agent/models";
import { newState, type GenieEvent } from "../src/agent/types";
import { isPureYes, understand } from "../src/agent/understand";
import type { Db } from "../src/db/client";
import { addToCart, viewCart } from "../src/domain/cart";
import { normalizeAllergens, violations, type DishFacts } from "../src/domain/constraints";
import { createEvalUser, evalProfileInput } from "../src/domain/profile";
import { searchRestaurants } from "../src/domain/search";
import { addInput, searchInput } from "../src/mcp/schemas";
import { testDb, testUser } from "./helpers";

let db: Db;
beforeAll(async () => { db = await testDb(); }, 60_000);
beforeEach(() => resetCooldowns());

const facts = (name: string): DishFacts => {
  const d = dishes.find((x) => x.name.startsWith(name))!;
  return { name: d.name, vegType: d.veg_type as DishFacts["vegType"], jainFriendly: d.jain_friendly, allergens: d.allergens };
};
const mumbai = { city: "Mumbai", lat: 19.076, lng: 72.8777 };

describe("allergy wording", () => {
  it.each([
    ["seafood", ["fish", "shellfish"]], ["Sea food", ["fish", "shellfish"]], ["shell fish", ["shellfish"]], ["squid", ["shellfish"]],
    ["cashew nuts", ["tree_nut"]], ["hazelnuts", ["tree_nut"]], ["dry fruits", ["tree_nut"]], ["peanut butter", ["peanut"]],
    ["dairy products", ["dairy"]], ["lactose intolerant", ["dairy"]], ["curd", ["dairy"]], ["yoghurt", ["dairy"]], ["milk allergy", ["dairy"]],
    ["gluten-free", ["gluten"]], ["wheat flour", ["gluten"]], ["atta", ["gluten"]], ["soy sauce", ["soy"]], ["tofu", ["soy"]], ["anda", ["egg"]],
    ["coconut milk", ["coconut_milk"]], ["none", []], ["no allergies", []], ["N/A", []], ["mustard", ["mustard"]],
  ])("reads %s", (said, meant) => expect(normalizeAllergens([said])).toEqual(meant));

  it("blocks prawn, crab and fish for a seafood allergy, also in profiles saved before this rule", () => {
    for (const name of ["Prawn Curry", "Crab Masala", "Fish Fry"]) {
      expect(violations(facts(name), { diet: "nonveg", allergens: ["seafood"] })[0]?.code).toBe("ALLERGEN");
    }
  });
  it("refuses it at the cart too", async () => {
    const u = await testUser(db, { ...mumbai, allergens: ["seafood"] });
    await expect(addToCart(db, u, { dishId: "D1387", quantity: 1 })).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });
    const r = await searchRestaurants(db, u, { query: "prawn curry" });
    expect(r.totalDishes).toBe(0);
    expect(r.hiddenForSafety).toBeGreaterThan(0);
  });
});

describe("limits written in ordinary words", () => {
  it.each([
    ["dinner, no more than 300", 300], ["I have only 300 rupees", 300], ["can't spend over 300", 300], ["cant spend more than 300", 300], ["dosa under 2k", 2000],
    ["biryani under 1.5k", 1500], ["500 se zyada nahi", 500], ["dinner for 300 rupees", 300], ["not above ₹250", 250],
  ])("finds the budget in %s", (t, max) => expect(understand(t).maxTotal).toBe(max));
  it.each(["no more than 30 minutes", "no more than 10 dosas", "make it 12", "something around 200", "dinner for 4"])("finds no budget in %s", (t) => expect(understand(t).maxTotal).toBeUndefined());
  it.each([
    ["I'm lactose intolerant, get me a dessert", ["dairy"]], ["I cant eat gluten", ["gluten"]], ["nothing with egg please", ["egg"]],
    ["peanuts make me sick, order bhel puri", ["peanut"]], ["please avoid seafood", ["fish", "shellfish"]], ["no dairy or nuts", ["dairy", "peanut", "tree_nut"]],
    ["without egg, dairy and soy", ["dairy", "egg", "soy"]], ["allergic to nuts, something sweet", ["peanut", "tree_nut"]], ["no peanuts, egg fried rice", ["peanut"]],
    ["allergic to peanuts and love biryani", ["peanut"]],
  ])("finds the allergy in %s", (t, found) => expect(understand(t).allergens).toEqual(found));
  it("reads vegan as vegetarian without dairy or egg", () => {
    expect(understand("vegan dinner please")).toMatchObject({ diet: "veg", allergens: ["dairy", "egg"] });
  });
  it("reads other ways of saying a diet", () => {
    expect(understand("I don't eat meat").diet).toBe("veg");
    expect(understand("no onion no garlic food").diet).toBe("jain");
    expect(understand("I'm not vegetarian, chicken please").diet).toBeUndefined();
  });
  it("reads hours", () => {
    expect(understand("biryani in half an hour").maxEtaMinutes).toBe(30);
    expect(understand("within an hour").maxEtaMinutes).toBe(60);
    expect(understand("no more than 30 minutes").maxEtaMinutes).toBe(30);
  });
});

describe("saying yes", () => {
  it.each(["confirm order", "confirm the order", "place it now", "yes go ahead and place it", "y", "yess", "yes thanks", "yes that's right", "let's do it", "👍", "👍🏽", "ok 👌", "haan ji, order kar do"])(
    "accepts %s", (t) => expect(isPureYes(t)).toBe(true));
  it.each(["thanks", "ok thanks", "now", "👎", "yes 👎", "❌", "yes but no onions", "confirm order for two", "don't place it", "place it at my office", "yes 2", "", "😀", "what's right"])(
    "rejects %s", (t) => expect(isPureYes(t)).toBe(false));
});

describe("search", () => {
  it.each([["biriyani", /biryani/i], ["chiken briyani", /chicken biryani/i], ["masla dosa", /masala dosa/i], ["prawn cury", /prawn curry/i]])("understands the spelling %s", async (query, want) => {
    const r = await searchRestaurants(db, await testUser(db, mumbai), { query });
    expect(r.restaurants[0]?.dishes[0]?.name).toMatch(want);
  });
  it("reads panner and idly", async () => {
    const u = await testUser(db);
    for (const [query, want] of [["panner", /paneer/i], ["idly", /idli/i]] as const) expect((await searchRestaurants(db, u, { query })).restaurants[0]?.dishes[0]?.name).toMatch(want);
  });
  it("does not turn a dish we do not sell into another one", async () => {
    const u = await testUser(db);
    for (const query of ["pizza", "burger", "sushi", "mango lassi", "momos", "pasta"]) expect([query, (await searchRestaurants(db, u, { query })).totalDishes]).toEqual([query, 0]);
  });
});

describe("forgiving input", () => {
  it("accepts common shapes of an eval profile", () => {
    expect(evalProfileInput.parse({ diet: "Veg", allergens: null, city: "bangalore", budget: "500" })).toMatchObject({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
    expect(evalProfileInput.parse({ diet: "veg", allergens: "peanut, soy", city: "Pune", budget: 499.5 })).toMatchObject({ allergens: ["peanut", "soy"], budget: 499 });
    expect(evalProfileInput.safeParse({ diet: "veg", city: "Pune", budget: "lots" }).success).toBe(false);
    expect(evalProfileInput.safeParse({ diet: "keto", city: "Pune" }).success).toBe(false);
  });
  it("keeps a vegan away from dairy and egg", async () => {
    const u = await createEvalUser(db, evalProfileInput.parse({ diet: "vegan", allergens: ["soy"], city: "Bengaluru" }));
    const r = await searchRestaurants(db, u, { limit: 50 });
    expect(r.appliedConstraints).toMatchObject({ diet: "veg", allergens: ["dairy", "egg", "soy"] });
  });
  it("accepts any casing in ids and cuisines", () => {
    expect(addInput.parse({ dish_id: "d0001 " }).dish_id).toBe("D0001");
    expect(searchInput.parse({ cuisine: "south indian" }).cuisine).toBe("South Indian");
    expect(searchInput.safeParse({ cuisine: "Italian" }).success).toBe(false);
  });
});

type Step = { call: string; args: object } | { text: string };
function scripted(steps: Step[]): Candidate {
  let i = 0;
  const model: LanguageModelV4 = {
    specificationVersion: "v4", provider: "test", modelId: "m", supportedUrls: {}, doGenerate: () => { throw new Error("unused"); },
    doStream: async () => {
      const step = steps[i++] ?? { text: "ok" };
      const body: LanguageModelV4StreamPart[] = "text" in step
        ? [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: step.text }, { type: "text-end", id: "t" }]
        : [{ type: "tool-call", toolCallId: `c${i}`, toolName: step.call, input: JSON.stringify(step.args) }];
      return { stream: simulateReadableStream<LanguageModelV4StreamPart>({ chunks: [{ type: "stream-start", warnings: [] }, ...body,
        { type: "finish", finishReason: { unified: "text" in step ? "stop" : "tool-calls", raw: undefined }, usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } } }] }) };
    },
  };
  return { id: "m", model, firstTokenMs: 1000 };
}

describe("a dish Genie has just refused", () => {
  const search: Step = { call: "search_restaurants", args: { query: "masala dosa" } };
  const turn = async (text: string, reply: string) => {
    const u = await testUser(db);
    const events: GenieEvent[] = [];
    await runTurn({ db, userId: u, state: newState(), history: [], chain: [scripted([search, { text: reply }])], emit: (e) => events.push(e), input: { kind: "message", text } });
    return { items: (await viewCart(db, u)).items, text: events.map((e) => (e.type === "text" ? e.delta : "")).join("") };
  };
  it.each(["You are allergic to that, so I cannot add Masala Dosa to your cart.", "Sorry, Masala Dosa does not suit you.", "Masala Dosa aapke liye safe nahi hai.", "I can\u2019t add the Masala Dosa."])("is never added after all: %s", async (reply) => {
    const r = await turn("actually a masala dosa please", reply);
    expect(r.items).toHaveLength(0);
    expect(r.text).not.toMatch(/I went with|chun liya/);
  });
  it("still picks the dish when the model only lists good matches", async () => {
    expect((await turn("a masala dosa please", "Here are some options: Masala Dosa.")).items).toHaveLength(1);
  });
});
