import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client";
import { dish, order } from "../src/db/schema";
import { addToCart, viewCart } from "../src/domain/cart";
import { DIETS, tighten, violations } from "../src/domain/constraints";
import { CITIES, type City } from "../src/domain/geo";
import { hostGroup } from "../src/domain/group";
import { acceptParty, partyInput, planParty } from "../src/domain/party";
import { requireProfile } from "../src/domain/profile";
import { testDb, testUser } from "./helpers";

let db: Db;
let dishes: Map<string, typeof dish.$inferSelect>;
beforeAll(async () => { db = await testDb(); dishes = new Map((await db.select().from(dish)).map((d) => [d.id, d])); }, 60_000);

/** Repeatable "random" numbers, so a failure can be run again. */
function dice(seed: number) { let s = seed; return (n: number) => { s = (s * 48271) % 2147483647; return s % n; }; }
const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish", "seafood", "fish"];

describe("random parties", () => {
  it("never break one person's rules or the budget, and shares always add up", async () => {
    const roll = dice(7);
    let planned = 0, refused = 0;
    for (let round = 0; round < 60; round++) {
      const city = Object.keys(CITIES)[roll(6)] as City;
      const host = await testUser(db, { city, ...CITIES[city], diet: roll(3) ? "nonveg" : "veg", allergens: roll(4) ? [] : [ALLERGENS[roll(9)]!] });
      const input = partyInput.parse({
        people: Array.from({ length: 2 + roll(9) }, (_, i) => ({ name: i ? `P${i}` : "You", diet: DIETS[roll(4)], allergens: roll(3) ? [] : [ALLERGENS[roll(9)]!] })),
        maxTotal: roll(4) ? 300 + roll(3000) : null,
      });
      const plan = await planParty(db, host, input);
      if (!plan.possible) { refused++; expect(plan.problem).toMatch(/₹|safe|suits/); continue; }
      planned++;
      const p = await requireProfile(db, host);
      expect(plan.people).toHaveLength(input.people.length);
      for (const [i, x] of plan.people.entries()) {
        const d = dishes.get(x.dishId)!;
        expect(violations(d, tighten(p, input.people[i]!))).toEqual([]);
        expect(d.restaurantId).toBe(plan.restaurant!.id);
      }
      if (input.maxTotal) expect(plan.total).toBeLessThanOrEqual(input.maxTotal);
      const { cart } = await acceptParty(db, host, input, false);
      const g = (await hostGroup(db, host))!;
      expect(cart.total).toBe(plan.total);
      expect(g.members.reduce((n, m) => n + m.share, g.hostShare)).toBe(plan.total);
      for (const [i, x] of plan.people.entries()) if (i) expect(g.members.find((m) => m.name === x.name)?.share).toBe(x.price);
      expect(g.hostShare).toBe(plan.people[0]!.price);
    }
    expect(planned).toBeGreaterThan(20);
    expect(refused).toBeGreaterThan(3);
    expect(await db.select().from(order)).toHaveLength(0);
  }, 60_000);
});

describe("a party", () => {
  const people = [{ name: "You" }, { name: "Asha", diet: "jain" }, { name: "Ravi", allergens: ["peanuts"] }];
  it("says what it would cost when the budget is too small", async () => {
    const plan = await planParty(db, await testUser(db), partyInput.parse({ people, maxTotal: 50 }));
    expect(plan).toMatchObject({ possible: false, people: [], problem: expect.stringMatching(/cheapest safe order for all 3 is ₹\d+/) });
  });
  it("does not empty a cart without asking", async () => {
    const u = await testUser(db);
    await addToCart(db, u, { dishId: "D0001", quantity: 1 });
    await expect(acceptParty(db, u, partyInput.parse({ people }), false)).rejects.toMatchObject({ code: "CART_RESTAURANT_CONFLICT" });
    await expect(acceptParty(db, u, partyInput.parse({ people, maxTotal: 50 }), true)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect((await viewCart(db, u)).items).toHaveLength(1); // a failed plan leaves it alone
  });
  it("needs two to fifteen people", () => {
    expect(partyInput.safeParse({ people: people.slice(0, 1) }).success).toBe(false);
    expect(partyInput.safeParse({ people: Array.from({ length: 16 }, (_, i) => ({ name: `P${i}` })) }).success).toBe(false);
  });
});
