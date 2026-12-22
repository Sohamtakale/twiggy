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

/**
 * Finds dishes this user can actually order, grouped by restaurant. Diet and
 * allergens always apply, so unsafe dishes are counted but never returned.
 */
export async function searchRestaurants(db: Db, userId: string, input: SearchInput) {
  const p = await requireProfile(db, userId);
  const limits = tighten(p, { diet: input.diet ?? (input.vegOnly ? "veg" : undefined), allergens: input.excludeAllergens });
  const query = words(input.query ?? "").filter((w) => !FILLER.has(w));
  const cuisine = input.cuisine?.trim().toLowerCase();

  const rows = await db.select({ dish, restaurant }).from(dish)
    .innerJoin(restaurant, eq(dish.restaurantId, restaurant.id))
    .where(and(eq(restaurant.city, p.city), input.includeClosed ? undefined : eq(restaurant.isOpen, true)));

  let hiddenForSafety = 0;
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
    if (violations(d, limits).length > 0) { hiddenForSafety++; continue; }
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
  };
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
