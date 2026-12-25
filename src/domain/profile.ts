import { randomUUID } from "node:crypto";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { dish, order, orderItem, profile, restaurant, user } from "../db/schema";
import { DIETS, normalizeAllergens, unverifiableAllergens, VEGAN, violations } from "./constraints";
import { DomainError } from "./errors";
import { CITIES, DELIVERY_KM, distanceKm, parseCity } from "./geo";

export type Profile = typeof profile.$inferSelect;

export async function findProfile(db: Db, userId: string): Promise<Profile | null> {
  const [row] = await db.select().from(profile).where(eq(profile.userId, userId));
  return row ?? null;
}

export async function requireProfile(db: Db, userId: string): Promise<Profile> {
  const row = await findProfile(db, userId);
  if (!row) {
    throw new DomainError("PROFILE_MISSING", "This account has no delivery profile yet.",
      "Ask the user to finish their profile in the Twiggy web app.");
  }
  return row;
}

const DIET_ALIASES: Record<string, (typeof DIETS)[number]> = {
  vegetarian: "veg", "pure veg": "veg", "non-veg": "nonveg", non_veg: "nonveg", "non veg": "nonveg",
  "non-vegetarian": "nonveg", egg: "eggetarian",
};
const diet = z.string().transform((v) => { const k = v.trim().toLowerCase(); return DIET_ALIASES[k] ?? k; }).pipe(z.enum(DIETS));
const allergens = z.array(z.string().max(40)).max(20).transform(normalizeAllergens);
const city = z.string().transform((v, ctx) => {
  const found = parseCity(v);
  if (!found) ctx.addIssue({ code: "custom", message: `Twiggy delivers in ${Object.keys(CITIES).join(", ")}` });
  return found ?? z.NEVER;
});
const budget = z.preprocess(
  (v) => (typeof v !== "string" ? v : v.trim() === "" ? null : Number(v.replace(/[₹,\s]/g, ""))),
  z.number().min(1).max(100_000).nullish(),
).transform((v) => (v == null ? null : Math.floor(v)));

/** Test scripts send lists as text, null for "none", or "vegan". All of them have one clear meaning. */
function tidyProfile(body: unknown): unknown {
  if (typeof body !== "object" || body === null) return body;
  const b = { ...body } as Record<string, unknown>;
  if (typeof b.allergens === "string") b.allergens = b.allergens.split(/[,;]/);
  b.allergens ??= [];
  if (typeof b.diet === "string" && b.diet.trim().toLowerCase() === "vegan" && Array.isArray(b.allergens)) {
    b.diet = VEGAN.diet;
    b.allergens = [...b.allergens, ...VEGAN.allergens];
  }
  return b;
}

/** Body of POST /api/eval/token. */
export const evalProfileInput = z.preprocess(tidyProfile, z.object({
  diet: diet.default("nonveg"), allergens, city: city.default("Bengaluru"), budget,
}));

export const profileInput = z.object({
  diet, allergens, city, budget,
  addressLine: z.string().trim().min(5).max(200),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

/** Saves the profile. Without coordinates, delivery is timed from the city centre. */
export async function saveProfile(db: Db, userId: string, input: z.infer<typeof profileInput>): Promise<Profile> {
  const centre = CITIES[input.city];
  const point = input.lat !== undefined && input.lng !== undefined ? { lat: input.lat, lng: input.lng } : centre;
  if (distanceKm(point, centre) > DELIVERY_KM) {
    throw new DomainError("INVALID_INPUT", `That location is not in ${input.city}.`, "Pick the city you are in, or clear the location.");
  }
  const values = { diet: input.diet, allergens: input.allergens, city: input.city, budget: input.budget, addressLine: input.addressLine, ...point };
  const [row] = await db.insert(profile).values({ userId, ...values })
    .onConflictDoUpdate({ target: profile.userId, set: { ...values, updatedAt: new Date() } }).returning();
  return row!;
}

/** A fresh, isolated user for automated tests. It has no password, so nobody can log in as it. */
export async function createEvalUser(db: Db, input: z.infer<typeof evalProfileInput>): Promise<string> {
  const id = `eval_${randomUUID()}`;
  await db.transaction(async (tx) => {
    await tx.insert(user).values({ id, name: "Eval user", email: `${id}@eval.invalid` });
    await tx.insert(profile).values({ userId: id, ...input, addressLine: `City centre, ${input.city}`, ...CITIES[input.city], isEval: true });
  });
  return id;
}

export type Preferences = Awaited<ReturnType<typeof getPreferences>>;

/** Profile plus the dishes ordered most, leaving out anything no longer allowed or available. */
export async function getPreferences(db: Db, userId: string) {
  const p = await requireProfile(db, userId);
  const times = sql<number>`count(distinct ${order.id})::int`;
  const rows = await db.select({ dish, restaurant, times }).from(orderItem)
    .innerJoin(order, eq(orderItem.orderId, order.id))
    .innerJoin(dish, eq(orderItem.dishId, dish.id))
    .innerJoin(restaurant, eq(dish.restaurantId, restaurant.id))
    .where(and(eq(order.userId, userId), ne(order.status, "CANCELLED")))
    .groupBy(dish.id, restaurant.id).orderBy(desc(times), desc(sql`max(${order.placedAt})`)).limit(20);
  return {
    diet: p.diet, allergens: p.allergens, unverifiableAllergens: unverifiableAllergens(p.allergens),
    city: p.city, deliveryAddress: p.addressLine, budget: p.budget,
    usuals: rows
      .filter((r) => r.restaurant.isOpen && r.restaurant.city === p.city && violations(r.dish, p).length === 0)
      .slice(0, 5)
      .map((r) => ({
        dishId: r.dish.id, name: r.dish.name, price: r.dish.price,
        restaurantId: r.restaurant.id, restaurantName: r.restaurant.name, timesOrdered: r.times,
      })),
  };
}
