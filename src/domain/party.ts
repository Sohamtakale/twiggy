/**
 * Plans one order that feeds a group: a single restaurant, a dish for each person that suits them, inside one
 * budget. Plain search over real dishes, so the same people always get the same plan and nothing is guessed.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { cart, cartItem, dish, groupCart, groupItem, groupMember, restaurant } from "../db/schema";
import { addToCart, loadCart, lockCart, type CartView } from "./cart";
import { DIETS, normalizeAllergens, tighten, violations } from "./constraints";
import { DomainError } from "./errors";
import { etaMinutes } from "./geo";
import { openGroup } from "./group";
import { requireProfile } from "./profile";
import { baseName } from "./search";

export const partyInput = z.object({
  people: z.array(z.object({
    name: z.string().trim().min(1).max(30),
    diet: z.enum(DIETS).default("nonveg"),
    allergens: z.array(z.string().max(40)).max(20).default([]).transform(normalizeAllergens),
  })).min(2, "Add at least two people").max(15, "A party can have up to 15 people"),
  maxTotal: z.number().int().positive().max(100_000).nullish().transform((v) => v ?? null),
});
type PartyInput = z.infer<typeof partyInput>;
export type PartyPlan = {
  possible: boolean;
  /** Why there is no plan, in words for the user. Null when there is one. */
  problem: string | null;
  restaurant: { id: string; name: string } | null;
  people: { name: string; dishId: string; dish: string; price: number; spiceLevel: number; vegType: "veg" | "egg" | "nonveg" }[];
  total: number; maxTotal: number | null; etaMinutes: number | null;
};

type Dish = typeof dish.$inferSelect;
const NOT_A_MEAL = new Set(["Gulab Jamun", "Rasmalai", "Chocolate Brownie", "Fruit Custard", "Peanut Chikki"]);
const isHost = (name: string) => /^(?:you|me|i|myself|host)$/i.test(name.trim());

/** Picks a dish each, most limited person first, always keeping enough money for the people still waiting. */
function seat(choices: Dish[][], budget: number): Dish[] | null {
  const cheapest = choices.map((c) => Math.min(...c.map((d) => d.price)));
  let reserve = cheapest.reduce((a, b) => a + b, 0);
  if (reserve > budget) return null;
  let left = budget;
  const served = new Map<string, number>();
  const picked: Dish[] = new Array(choices.length);
  for (const i of choices.map((_, n) => n).sort((a, b) => choices[a]!.length - choices[b]!.length || a - b)) {
    reserve -= cheapest[i]!;
    // Good, not too expensive, and not what everyone else is already having.
    const worth = (d: Dish) => d.rating - d.price / 400 - 0.7 * (served.get(baseName(d.name)) ?? 0);
    const best = choices[i]!.filter((d) => d.price <= left - reserve).sort((a, b) => worth(b) - worth(a) || a.id.localeCompare(b.id))[0]!;
    picked[i] = best;
    left -= best.price;
    served.set(baseName(best.name), (served.get(baseName(best.name)) ?? 0) + 1);
  }
  return picked;
}

export async function planParty(db: Db, userId: string, input: PartyInput): Promise<PartyPlan> {
  const p = await requireProfile(db, userId);
  const none = (problem: string): PartyPlan => ({ possible: false, problem, restaurant: null, people: [], total: 0, maxTotal: input.maxTotal, etaMinutes: null });
  const rows = await db.select({ dish, restaurant }).from(dish).innerJoin(restaurant, eq(dish.restaurantId, restaurant.id))
    .where(and(eq(restaurant.city, p.city), eq(restaurant.isOpen, true)));
  const places = new Map<string, typeof rows>();
  for (const r of rows) if (!NOT_A_MEAL.has(baseName(r.dish.name))) places.set(r.restaurant.id, [...(places.get(r.restaurant.id) ?? []), r]);

  // The user's own rules apply to every dish, because every dish goes through their cart.
  const rules = input.people.map((x) => tighten(p, { diet: x.diet, allergens: x.allergens }));
  const servedSomewhere = new Set<number>();
  let least = Infinity;
  let best: { place: typeof restaurant.$inferSelect; dishes: Dish[]; score: number } | null = null;
  for (const menu of places.values()) {
    const choices = rules.map((c) => menu.map((r) => r.dish).filter((d) => violations(d, c).length === 0));
    choices.forEach((c, i) => { if (c.length) servedSomewhere.add(i); });
    if (choices.some((c) => c.length === 0)) continue;
    least = Math.min(least, choices.reduce((n, c) => n + Math.min(...c.map((d) => d.price)), 0));
    const dishes = seat(choices, input.maxTotal ?? Infinity);
    if (!dishes) continue;
    const place = menu[0]!.restaurant;
    const variety = new Set(dishes.map((d) => baseName(d.name))).size / dishes.length;
    const score = dishes.reduce((n, d) => n + d.rating, 0) / dishes.length + variety + place.rating / 2;
    if (!best || score > best.score) best = { place, dishes, score };
  }

  if (!best) {
    const stuck = input.people.filter((_, i) => !servedSomewhere.has(i)).map((x) => x.name);
    if (stuck.length) return none(`No open restaurant in ${p.city} has a meal that is safe for ${stuck.join(" and ")}.`);
    if (least < Infinity) return none(`The cheapest safe order for all ${input.people.length} is ₹${least}, which is above ₹${input.maxTotal}.`);
    return none(`Everyone can eat somewhere in ${p.city}, but no single restaurant suits all of you.`);
  }
  return {
    possible: true, problem: null, restaurant: { id: best.place.id, name: best.place.name },
    people: best.dishes.map((d, i) => ({ name: input.people[i]!.name, dishId: d.id, dish: d.name, price: d.price, spiceLevel: d.spiceLevel, vegType: d.vegType })),
    total: best.dishes.reduce((n, d) => n + d.price, 0), maxTotal: input.maxTotal,
    etaMinutes: etaMinutes(best.dishes.map((d) => d.prepMinutes), best.place, p),
  };
}

/**
 * Makes the plan again and puts it in the cart, dish by dish, through the normal checks. The caller sends people,
 * never dishes or prices. It also opens a group, so the bill shows each share and friends can still join by link.
 */
export async function acceptParty(db: Db, userId: string, input: PartyInput, replaceCart: boolean): Promise<{ plan: PartyPlan; cart: CartView }> {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    await lockCart(tx, userId);
    if ((await loadCart(tx, userId)).rows.length > 0) {
      if (!replaceCart) throw new DomainError("CART_RESTAURANT_CONFLICT", "The cart already has dishes in it.", "Ask the user whether to replace the cart, then retry with replaceCart true.");
      await tx.delete(cartItem).where(eq(cartItem.userId, userId));
      await tx.update(cart).set({ restaurantId: null }).where(eq(cart.userId, userId));
    }
    const plan = await planParty(tx, userId, input);
    if (!plan.possible) throw new DomainError("INVALID_INPUT", plan.problem!, "Raise the budget or change who is coming.");
    let view: CartView;
    for (const [i, x] of plan.people.entries()) {
      view = await addToCart(tx, userId, { dishId: x.dishId, quantity: 1, diet: input.people[i]!.diet, excludeAllergens: input.people[i]!.allergens });
    }
    await tx.update(groupCart).set({ closedAt: new Date() }).where(and(eq(groupCart.hostUserId, userId), isNull(groupCart.closedAt)));
    const { id: groupId } = await openGroup(tx, userId);
    for (const [i, x] of plan.people.entries()) {
      if (isHost(x.name)) continue; // the host pays what is left
      const memberId = randomUUID();
      // Nobody holds this secret, so only the host can change these dishes.
      await tx.insert(groupMember).values({ id: memberId, groupId, secretHash: randomBytes(32).toString("hex"), name: x.name, diet: input.people[i]!.diet, allergens: input.people[i]!.allergens });
      await tx.insert(groupItem).values({ memberId, dishId: x.dishId, quantity: 1 });
    }
    return { plan, cart: view! };
  });
}
