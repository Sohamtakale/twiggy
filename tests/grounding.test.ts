import { beforeAll, describe, expect, it } from "vitest";
import { claimIn, isGrounded, pricesIn, refusals, SentenceGate } from "../src/agent/grounding";
import { decide } from "../src/agent/policy";
import { findLanguage } from "../src/agent/understand";
import type { Db } from "../src/db/client";
import { searchRestaurants } from "../src/domain/search";
import { testDb, testUser } from "./helpers";

describe("invented prices", () => {
  it("reads prices in every common form", () => {
    expect(pricesIn("₹1,234 or Rs. 300 or rs 40 or 250 rupees, 5 items in 20 minutes")).toEqual([1234, 300, 40, 250]);
  });
  it("accepts known prices and their multiples only", () => {
    expect(isGrounded("Two for ₹462", [231], [2])).toBe(true);
    expect(isGrounded("Chicken curry for ₹320", [231, 184])).toBe(false);
    expect(isGrounded("No price here", [])).toBe(true);
  });
  it("drops only the sentence with the unknown price, whatever the chunks", () => {
    const text = "Prawn curry has shellfish. Try chicken curry for ₹320? Idli is Rs. 100 though.";
    for (const size of [1, 3, 7, 200]) {
      const gate = new SentenceGate((s) => isGrounded(s, [100]));
      let out = "";
      for (let i = 0; i < text.length; i += size) out += gate.push(text.slice(i, i + size));
      expect(out + gate.flush()).toBe("Prawn curry has shellfish. Idli is Rs. 100 though.");
      expect(gate.dropped).toEqual(["Try chicken curry for ₹320?"]);
    }
  });
});

describe("claims", () => {
  it.each([["Added it to your cart.", "changed"], ["Dosa add kar diya hai", "changed"], ["I have not added anything", null], ["Would you like me to add it?", null], ["Your order has been placed", "placed"],
    ["Adding Idli Sambar (Combo) ₹343 from Chaat Hub to your cart.", "changed"], ["Adding 10 of these to your cart would exceed your limit", null], ["I'll add it to your cart if you like", null]])("%s", (text, claim) => {
    expect(claimIn(text)).toBe(claim);
  });
});

describe("language", () => {
  it.each([["order something spicy under 300", "en"], ["egg fried rice please", "en"], ["Kuch teekha mangwao", "hinglish"], ["मुझे खाना चाहिए", "hinglish"], ["masala dosa", undefined], ["yes", undefined]])("%s", (text, lang) => {
    expect(findLanguage(text)).toBe(lang);
  });
  it("asks in the user's language", () => {
    const d = decide("kuch bhi", { cart: [], hasPendingPreview: false, activeOrderId: null, justAsked: false, lang: "hinglish" });
    expect(d).toMatchObject({ kind: "ask", question: expect.stringContaining("Kya mood hai") });
  });
});

describe("alternatives", () => {
  let db: Db;
  beforeAll(async () => { db = await testDb(); }, 60_000);
  it("offers real, safe dishes when nothing matches, and says how they differ", async () => {
    const u = await testUser(db, { diet: "nonveg", allergens: ["shellfish"], city: "Chennai" });
    const r = await searchRestaurants(db, u, { query: "prawn curry" });
    expect(r.totalDishes).toBe(0);
    expect(r.alternatives.length).toBeGreaterThan(0);
    for (const a of r.alternatives) {
      expect(a.allergens).not.toContain("shellfish");
      expect(a.differs).toContain("not prawn curry");
    }
  });
  it("stays empty when the search has results", async () => {
    const u = await testUser(db, { diet: "nonveg", allergens: [], city: "Mumbai" });
    expect((await searchRestaurants(db, u, { query: "chicken biryani" })).alternatives).toEqual([]);
  });
  it("trusts a named restaurant over a guessed cuisine, and explains a miss", async () => {
    const u = await testUser(db, { city: "Pune", lat: 18.5204, lng: 73.8567 });
    expect((await searchRestaurants(db, u, { query: "rogan josh Dosa House 41", cuisine: "South Indian" })).totalDishes).toBe(3);
    const late = await searchRestaurants(db, u, { query: "rogan josh Dosa House 41", maxEtaMinutes: 30 });
    expect(late.alternatives[0]).toMatchObject({ restaurantName: "Dosa House 41", differs: [expect.stringContaining("slower")] });
    expect((await searchRestaurants(db, u, { query: "Desi Darbar 65" })).notes).toEqual(["Desi Darbar 65 is closed right now."]);
    expect((await searchRestaurants(db, u, { query: "fish fry Biryani Hub 96" })).notes).toEqual(["Biryani Hub 96 is in Chennai and does not deliver to Pune."]);
  });
});

describe("typographic characters from models", () => {
  const through = (text: string) => { const gate = new SentenceGate(() => true); return gate.push(text) + gate.flush(); };
  it("turns curly apostrophes, odd spaces and odd hyphens into plain ones", () => {
    expect(through("I can\u2019t add Prawn\u202fCurry, it\u00a0is non\u2011veg.")).toBe("I can't add Prawn Curry, it is non-veg.");
  });
  it("so a refusal and a denied claim are still recognised", () => {
    expect(refusals(through("I can\u2019t add Prawn Curry."))).toHaveLength(1);
    expect(claimIn(through("I haven\u2019t added it to your cart."))).toBeNull();
  });
});
