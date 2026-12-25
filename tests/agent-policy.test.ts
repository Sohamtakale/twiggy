import { describe, expect, it } from "vitest";
import intents from "../data/intents.json";
import { decide, type PolicyState } from "../src/agent/policy";
import { isAnyOfThese, isBrowsing, isPureNo, isPureYes, understand } from "../src/agent/understand";

const idle: PolicyState = { cart: [], hasPendingPreview: false, activeOrderId: null, justAsked: false };
const cart = [{ dishId: "D0001", name: "Masala Dosa" }];

describe("sample intents", () => {
  it("asks exactly when the dataset says to ask", () => {
    for (const i of intents) {
      const asks = decide(i.text, idle).kind === "ask";
      expect([i.id, i.text, asks]).toEqual([i.id, i.text, "asks_clarifying_question" in i.expect]);
    }
  });
  it("finds every budget and allergen that is written in the text", () => {
    for (const i of intents) {
      const facts = understand(i.text);
      if ("max_total" in i.expect) expect([i.id, facts.maxTotal]).toEqual([i.id, i.expect.max_total]);
      const written = /peanut|dairy|gluten|soy/.exec(i.text)?.[0];
      if (written) expect([i.id, facts.allergens]).toEqual([i.id, [written]]);
    }
  });
});

describe("reading limits", () => {
  it("does not mix up money and minutes", () => {
    expect(understand("under 30 minutes")).toMatchObject({ maxEtaMinutes: 30, maxTotal: undefined });
    expect(understand("under ₹1,500 in 40 min")).toMatchObject({ maxTotal: 1500, maxEtaMinutes: 40 });
  });
  it("reads Hinglish", () => {
    expect(understand("kuch teekha mangwao 300 ke andar, 30 minute mein, bina peanuts")).toMatchObject({
      maxTotal: 300, maxEtaMinutes: 30, minSpice: 4, allergens: ["peanut"],
    });
    expect(understand("400 se kam, dairy nahi")).toMatchObject({ maxTotal: 400, allergens: ["dairy"] });
  });
  it("keeps unknown allergies and ignores denied ones", () => {
    expect(understand("I'm allergic to fish and mustard").allergens).toEqual(["fish", "mustard"]);
    expect(understand("I'm not allergic to peanuts").allergens).toEqual([]);
    expect(understand("egg fried rice please").allergens).toEqual([]);
  });
  it("tells mild from spicy", () => {
    expect(understand("something less spicy")).toMatchObject({ minSpice: undefined, maxSpice: 2 });
  });
});

describe("yes means yes", () => {
  it.each(["yes", "Yes!", "yes please", "haan kar do", "ok go ahead", "Confirm", "theek hai"])("accepts %s", (t) => expect(isPureYes(t)).toBe(true));
  it.each(["yes but make it two", "yes, and add a dosa", "yes?", "is it spicy", "yesterday", "ok 2", "not yes", "yes if it's under 300", "no"])(
    "rejects %s", (t) => expect(isPureYes(t)).toBe(false));
  it("recognises no", () => {
    expect(isPureNo("no, cancel it")).toBe(true);
    expect(isPureNo("no peanuts please")).toBe(false);
  });
});

describe("leaving the choice to Genie", () => {
  it.each(["ok, get me the closest alternative you have", "ok, get 10 of the closest alternative you have", "you choose", "either is fine", "any of them", "yes, the first one please", "koi bhi chalega", "aap choose karo"])(
    "accepts %s", (t) => expect(isAnyOfThese(t)).toBe(true));
  it.each(["neither", "not the first one", "the first one without onions", "any without peanuts", "something else", "yes", "the second one", "which is best?", "cancel"])(
    "rejects %s", (t) => expect(isAnyOfThese(t)).toBe(false));
  it("adds the first offered dish, and only when dishes were offered", () => {
    expect(decide("you choose", { ...idle, justAsked: true, offered: ["D0001", "D0002"] })).toEqual({ kind: "add_offered", dishId: "D0001" });
    expect(decide("you choose", { ...idle, justAsked: true }).kind).toBe("act");
  });
  it("tells looking from ordering", () => {
    for (const t of ["which dessert places are open right now?", "show me jain food", "what do you have", "kya milega"]) expect([t, isBrowsing(t)]).toEqual([t, true]);
    for (const t of ["jain food, gluten free", "get me a light jain lunch", "chicken biryani for two"]) expect([t, isBrowsing(t)]).toEqual([t, false]);
  });
});

describe("policy", () => {
  it("places only when a preview is waiting", () => {
    expect(decide("yes", { ...idle, cart, hasPendingPreview: true }).kind).toBe("place");
    expect(decide("yes", { ...idle, cart }).kind).toBe("preview");
    expect(decide("yes but make it two", { ...idle, cart, hasPendingPreview: true }).kind).toBe("act");
  });
  it("resolves 'make it two' only when it is clear what 'it' is", () => {
    expect(decide("make it two", { ...idle, cart })).toEqual({ kind: "set_quantity", dishId: "D0001", quantity: 2 });
    expect(decide("make it two", { ...idle, cart: [...cart, { dishId: "D0002", name: "Idli" }] }).kind).toBe("ask");
    expect(decide("make it spicy", { ...idle, cart }).kind).toBe("act");
  });
  it("never asks twice in a row", () => {
    expect(decide("anything", idle).kind).toBe("ask");
    expect(decide("anything", { ...idle, justAsked: true }).kind).toBe("act");
  });
  it("asks for a vague Hinglish request and acts on a clear one", () => {
    expect(decide("mujhe kuch acha khana hai", idle).kind).toBe("ask");
    expect(decide("ek paneer biryani mangwao", idle).kind).toBe("act");
  });
});

describe("Hindi script", () => {
  it("reads limits and answers", () => {
    expect(understand("मुझे मूंगफली से एलर्जी है, 300 रुपये के अंदर कुछ तीखा")).toMatchObject({ allergens: ["peanut"], maxTotal: 300, minSpice: 4 });
    expect(isPureYes("हाँ कर दो")).toBe(true);
    expect(isPureNo("नहीं")).toBe(true);
  });
  it("is not a plain yes when a word cannot be read", () => {
    for (const t of ["yes लेकिन रुको", "हाँ पर रुको", "ok но подожди"]) expect(isPureYes(t)).toBe(false);
    expect(isPureYes("yes 👍")).toBe(true);
  });
});

describe("cancelling", () => {
  const s = { cart: [], hasPendingPreview: false, activeOrderId: "ord_1", justAsked: false };
  it.each(["cancel", "please cancel that order", "cancel my order", "wait, cancel it", "order cancel kar do"])("needs no model: %s", (t) =>
    expect(decide(t, s)).toEqual({ kind: "cancel", orderId: "ord_1" }));
  it.each(["can I cancel?", "don't cancel my order", "cancel the drink"])("leaves alone: %s", (t) => expect(decide(t, s).kind).not.toBe("cancel"));
  it("drops the summary, not the earlier order, when a summary is waiting", () =>
    expect(decide("cancel it", { ...s, hasPendingPreview: true }).kind).toBe("discard_preview"));
});

describe("checking out in words", () => {
  const base = { cart: [{ dishId: "D0001", name: "Mysore Masala Dosa" }], hasPendingPreview: false, activeOrderId: null, justAsked: false, offered: undefined, lang: "en" as const };
  it.each(["checkout", "Check out my cart", "check out please", "that's all", "ok that's it", "I'm done", "show me the bill", "bill please", "review my order", "bas itna hi", "bill dikhao"])("%s shows the bill, and never orders", (t) => {
    expect(decide(t, base).kind).toBe("preview");
    expect(decide(t, { ...base, hasPendingPreview: true }).kind).toBe("preview");
  });
  it.each(["check out the biryani places", "that's all wrong", "checkout under 300", "I'm done with dosa, get me pizza", "is that all?", "nothing else but paneer"])("%s is not a checkout", (t) => {
    expect(decide(t, base).kind).not.toBe("preview");
  });
});
