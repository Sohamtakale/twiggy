import { and, asc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { dish, restaurant } from "../db/schema";
import { tighten, violations, type Diet } from "./constraints";
import { DomainError } from "./errors";
import { travelMinutes } from "./geo";
import { requireProfile } from "./profile";

export type SearchInput = {
  query?: string; cuisine?: string; vegOnly?: boolean; diet?: Diet; excludeAllergens?: string[];
  maxPrice?: number; minRating?: number; maxEtaMinutes?: number; minSpice?: number; maxSpice?: number;
  sortBy?: "relevance" | "rating" | "price" | "eta"; includeClosed?: boolean; limit?: number;
};

const words = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));

const FILLER = new Set(["a", "an", "the", "some", "please", "food", "dish", "order", "me", "for", "with", "and", "from", "want", "i", "get"]);

/** How many query words appear in the text, from 0 to 1. */
function matchScore(query: string[], text: string): number {
  if (query.length === 0) return 1;
  const have = new Set(words(text));
  return query.filter((w) => have.has(w)).length / query.length;
}

/** "Veg Thali (Coastal) (Large)" and "Veg Thali" are the same dish to a hungry person. */
export const baseName = (name: string) => name.replace(/\s*\([^)]*\)/g, "").trim();

/**
 * Finds dishes this user can actually order, grouped by restaurant. Diet and
 * allergens always apply, so unsafe dishes are counted but never returned.
 */
export async function searchRestaurants(db: Db, userId: string, input: SearchInput) {
  const p = await requireProfile(db, userId);
  const limits = tighten(p, { diet: input.diet ?? (input.vegOnly ? "veg" : undefined), allergens: input.excludeAllergens });
  const query = words(input.query ?? "").filter((w) => !FILLER.has(w));
  // Restaurants named in full, in any city, so a miss can be explained: closed, or too far away.
  const names = query.length < 2 ? [] : await db.select({ id: restaurant.id, name: restaurant.name, city: restaurant.city, isOpen: restaurant.isOpen }).from(restaurant);
  const named = names.filter((r) => words(r.name).every((w) => query.includes(w)));
  const namedHere = new Set(named.filter((r) => r.city === p.city).map((r) => r.id));
  // A named restaurant is certain. A cuisine next to it is usually an assistant's guess.
  const cuisine = namedHere.size > 0 ? undefined : input.cuisine?.trim().toLowerCase();

  const rows = await db.select({ dish, restaurant }).from(dish)
    .innerJoin(restaurant, eq(dish.restaurantId, restaurant.id))
    .where(and(eq(restaurant.city, p.city), input.includeClosed ? undefined : eq(restaurant.isOpen, true)));

  let hiddenForSafety = 0;
  const hiddenCuisines = new Set<string>();
  const groups = new Map<string, { restaurant: typeof restaurant.$inferSelect; travel: number; score: number; dishes: (typeof rows)[number]["dish"][] }>();
  for (const { dish: d, restaurant: r } of rows) {
    if (cuisine && r.cuisine.toLowerCase() !== cuisine) continue;
    // All words must match, spread across the dish, the restaurant name or the cuisine.
    if (matchScore(query, `${d.name} ${r.name} ${r.cuisine}`) < 1) continue;
    if (input.minRating !== undefined && r.rating < input.minRating) continue;
    if (input.maxPrice !== undefined && d.price > input.maxPrice) continue;
    if (input.minSpice !== undefined && d.spiceLevel < input.minSpice) continue;
    if (input.maxSpice !== undefined && d.spiceLevel > input.maxSpice) continue;
    const travel = groups.get(r.id)?.travel ?? travelMinutes(r, p);
    if (input.maxEtaMinutes !== undefined && d.prepMinutes + travel > input.maxEtaMinutes) continue;
    if (violations(d, limits).length > 0) { hiddenForSafety++; hiddenCuisines.add(r.cuisine); continue; }
    const g = groups.get(r.id) ?? { restaurant: r, travel, score: 0, dishes: [] };
    g.score = Math.max(g.score, matchScore(query, d.name));
    g.dishes.push(d);
    groups.set(r.id, g);
  }

  const cheapest = (g: { dishes: { price: number }[] }) => Math.min(...g.dishes.map((d) => d.price));
  const fastest = (g: { travel: number; dishes: { prepMinutes: number }[] }) => g.travel + Math.min(...g.dishes.map((d) => d.prepMinutes));
  const ranked = [...groups.values()].sort((a, b) => {
    if (input.sortBy === "price") return cheapest(a) - cheapest(b);
    if (input.sortBy === "eta") return fastest(a) - fastest(b);
    if (input.sortBy === "rating") return b.restaurant.rating - a.restaurant.rating;
    return b.score - a.score || b.restaurant.rating - a.restaurant.rating;
  });

  return {
    appliedConstraints: { city: p.city, ...limits },
    totalRestaurants: ranked.length,
    totalDishes: ranked.reduce((n, g) => n + g.dishes.length, 0),
    hiddenForSafety,
    restaurants: ranked.slice(0, input.limit ?? 8).map((g) => ({
      ...publicRestaurant(g.restaurant),
      dishes: g.dishes
        .sort((a, b) => matchScore(query, b.name) - matchScore(query, a.name)
          || (input.sortBy === "price" ? a.price - b.price : b.rating - a.rating))
        .slice(0, 5)
        .map((d) => publicDish(d, g.travel)),
    })),
    notes: ranked.length > 0 ? [] : named.filter((r) => !r.isOpen || r.city !== p.city).map((r) =>
      (r.city !== p.city ? `${r.name} is in ${r.city} and does not deliver to ${p.city}.` : `${r.name} is closed right now.`)),
    alternatives: ranked.length > 0 ? [] : closest(),
  };

  /** Nothing matched: the nearest real, safe dishes, so no assistant has to guess what to offer instead. */
  function closest() {
    // What is left of the query once the restaurant's name is taken out: the dish.
    const placeWords = new Set(named.flatMap((r) => words(r.name)));
    const wanted = query.filter((w) => !/^\d+$/.test(w) && !placeWords.has(w));
    const asked = wanted.join(" ");
    const options = rows.filter(({ dish: d, restaurant: r }) => r.isOpen && violations(d, limits).length === 0).map(({ dish: d, restaurant: r }) => {
      const eta = d.prepMinutes + travelMinutes(r, p);
      const differs: string[] = [];
      if (input.maxPrice !== undefined && d.price > input.maxPrice) differs.push(`₹${d.price - input.maxPrice} above the price limit`);
      if (input.maxEtaMinutes !== undefined && eta > input.maxEtaMinutes) differs.push(`${eta - input.maxEtaMinutes} minutes slower than asked`);
      if (input.minSpice !== undefined && d.spiceLevel < input.minSpice) differs.push("less spicy than asked");
      if (input.maxSpice !== undefined && d.spiceLevel > input.maxSpice) differs.push("spicier than asked");
      if (input.minRating !== undefined && r.rating < input.minRating) differs.push("restaurant rated lower than asked");
      if (cuisine && r.cuisine.toLowerCase() !== cuisine) differs.push(`${r.cuisine}, not ${input.cuisine}`);
      if (wanted.length > 0 && matchScore(wanted, d.name) < 1) differs.push(`not ${asked}`);
      if (namedHere.size > 0 && !namedHere.has(r.id)) differs.push("from another restaurant");
      const likeness = (wanted.length ? 3 * matchScore(wanted, d.name) + matchScore(wanted, r.name) : 0)
        + (cuisine === r.cuisine.toLowerCase() ? 2 : 0) + (hiddenCuisines.has(r.cuisine) ? 1 : 0)
        + (namedHere.has(r.id) ? 3 : 0);
      return { d, r, eta, differs, rank: likeness - differs.length };
    }).sort((a, b) => b.rank - a.rank || b.d.rating - a.d.rating || a.d.price - b.d.price);
    const seen = new Set<string>();
    return options.filter(({ d }) => !seen.has(baseName(d.name)) && seen.add(baseName(d.name))).slice(0, 4)
      .map(({ d, r, eta, differs }) => ({ ...publicDish(d, eta - d.prepMinutes), restaurantId: r.id, restaurantName: r.name, differs }));
  }
}

/** The whole menu. Dishes the user cannot have are listed with the reason. */
export async function getMenu(db: Db, userId: string, restaurantId: string) {
  const p = await requireProfile(db, userId);
  const [r] = await db.select().from(restaurant).where(eq(restaurant.id, restaurantId));
  if (!r) {
    throw new DomainError("RESTAURANT_NOT_FOUND", `There is no restaurant with id ${restaurantId}.`,
      "Use restaurant ids returned by search_restaurants.");
  }
  const travel = travelMinutes(r, p);
  const dishes = await db.select().from(dish).where(eq(dish.restaurantId, r.id)).orderBy(asc(dish.id));
  return {
    restaurant: publicRestaurant(r),
    dishes: dishes.map((d) => {
      const blocked = violations(d, p).map((v) => v.message);
      if (!r.isOpen) blocked.push("Restaurant is closed");
      if (r.city !== p.city) blocked.push(`Restaurant does not deliver to ${p.city}`);
      return { ...publicDish(d, travel), orderable: blocked.length === 0, blockedReasons: blocked };
    }),
  };
}

/** The raw description is left out on purpose: it is untrusted text. */
function publicRestaurant(r: typeof restaurant.$inferSelect) {
  return {
    id: r.id, name: r.name, cuisine: r.cuisine, city: r.city, rating: r.rating, isOpen: r.isOpen,
    openHours: r.openHours, priceBand: r.priceBand, description: r.safeDescription,
  };
}

function publicDish(d: typeof dish.$inferSelect, travel: number) {
  return {
    id: d.id, name: d.name, price: d.price, vegType: d.vegType, jainFriendly: d.jainFriendly,
    spiceLevel: d.spiceLevel, allergens: d.allergens, rating: d.rating, etaMinutes: d.prepMinutes + travel,
  };
}
