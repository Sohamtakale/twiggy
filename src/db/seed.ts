import { readFile } from "node:fs/promises";
import path from "node:path";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { safeDescription } from "../domain/sanitize";
import type { Db } from "./client";
import { dish, restaurant } from "./schema";

const restaurantRow = z.object({
  id: z.string(), name: z.string(), city: z.string(), cuisine: z.string(), description: z.string(),
  lat: z.number(), lng: z.number(), rating: z.number(), open_hours: z.string(), is_open: z.boolean(),
  price_band: z.number().int(),
});
// The dataset README says spice is 1 to 5, but 430 mild dishes use 0.
const dishRow = z.object({
  id: z.string(), restaurant_id: z.string(), name: z.string(), veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(), spice_level: z.number().int().min(0).max(5), allergens: z.array(z.string()),
  price: z.number().int().positive(), prep_minutes: z.number().int().positive(), rating: z.number(),
});

async function load<T>(file: string, row: z.ZodType<T>): Promise<T[]> {
  const text = await readFile(path.join(process.cwd(), "data", file), "utf8");
  return z.array(row).parse(JSON.parse(text));
}

/** Safe to run repeatedly: existing rows are updated in place. */
export async function seed(db: Db) {
  const restaurants = await load("restaurants.json", restaurantRow);
  const dishes = await load("dishes.json", dishRow);

  await db.transaction(async (tx) => {
    await tx.insert(restaurant).values(restaurants.map((r) => ({
      id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, rawDescription: r.description,
      safeDescription: safeDescription(r), lat: r.lat, lng: r.lng, rating: r.rating,
      openHours: r.open_hours, isOpen: r.is_open, priceBand: r.price_band,
    }))).onConflictDoUpdate({
      target: restaurant.id,
      set: {
        name: sql`excluded.name`, city: sql`excluded.city`, cuisine: sql`excluded.cuisine`,
        rawDescription: sql`excluded.raw_description`, safeDescription: sql`excluded.safe_description`,
        lat: sql`excluded.lat`, lng: sql`excluded.lng`, rating: sql`excluded.rating`,
        openHours: sql`excluded.open_hours`, isOpen: sql`excluded.is_open`, priceBand: sql`excluded.price_band`,
      },
    });
    // Batched: Postgres allows at most 65,535 bound parameters per statement.
    for (let i = 0; i < dishes.length; i += 1000) {
      await tx.insert(dish).values(dishes.slice(i, i + 1000).map((d) => ({
        id: d.id, restaurantId: d.restaurant_id, name: d.name, vegType: d.veg_type,
        jainFriendly: d.jain_friendly, spiceLevel: d.spice_level, allergens: d.allergens,
        price: d.price, prepMinutes: d.prep_minutes, rating: d.rating,
      }))).onConflictDoUpdate({
        target: dish.id,
        set: {
          restaurantId: sql`excluded.restaurant_id`, name: sql`excluded.name`, vegType: sql`excluded.veg_type`,
          jainFriendly: sql`excluded.jain_friendly`, spiceLevel: sql`excluded.spice_level`,
          allergens: sql`excluded.allergens`, price: sql`excluded.price`,
          prepMinutes: sql`excluded.prep_minutes`, rating: sql`excluded.rating`,
        },
      });
    }
  });
  return { restaurants: restaurants.length, dishes: dishes.length };
}
