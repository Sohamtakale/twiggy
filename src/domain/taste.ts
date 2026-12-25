import { and, desc, eq, asc, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { dish, restaurant } from "../db/schema";
import { splitName, type MenuDish } from "../lib/dishes";
import type { DishFacts } from "./constraints";

export type SampleMenu = { id: string; name: string; cuisine: string; city: string; rating: number; openHours: string; dishes: (MenuDish & { jainFriendly: boolean })[] };
type Tally = DishFacts & { city: string; count: number };
export type Taste = { menus: SampleMenu[]; tally: Tally[] };

const CUISINES = ["North Indian", "South Indian", "Street Food", "Chinese"];
const PER_CITY = 2;

/** What the profile page needs to show, live, what a diet or an allergy leaves on the table in each city. */
export async function tasteData(db: Db): Promise<Taste> {
  const open = await db.select({ id: restaurant.id, name: restaurant.name, cuisine: restaurant.cuisine, city: restaurant.city, rating: restaurant.rating, openHours: restaurant.openHours })
    .from(restaurant).where(eq(restaurant.isOpen, true)).orderBy(desc(restaurant.rating), asc(restaurant.id));
  const picked: typeof open = [];
  for (const r of open) {
    const here = picked.filter((p) => p.city === r.city);
    if (CUISINES.includes(r.cuisine) && here.length < PER_CITY && !here.some((p) => p.cuisine === r.cuisine)) picked.push(r);
  }
  const [rows, all] = await Promise.all([
    db.select().from(dish).where(inArray(dish.restaurantId, picked.map((p) => p.id))).orderBy(asc(dish.id)),
    db.select({ city: restaurant.city, name: dish.name, vegType: dish.vegType, jainFriendly: dish.jainFriendly, allergens: dish.allergens })
      .from(dish).innerJoin(restaurant, and(eq(dish.restaurantId, restaurant.id), eq(restaurant.isOpen, true))),
  ]);
  // Identical dishes are counted together, so the page receives a short list and not the whole dataset.
  const tally = new Map<string, Tally>();
  for (const d of all) {
    const name = splitName(d.name).base;
    const key = [d.city, name, d.vegType, d.jainFriendly, ...d.allergens].join("|");
    const same = tally.get(key);
    if (same) same.count++; else tally.set(key, { ...d, name, count: 1 });
  }
  return {
    tally: [...tally.values()],
    menus: picked.map((p) => ({ ...p, dishes: rows.filter((d) => d.restaurantId === p.id).map((d) => ({
      id: d.id, name: d.name, price: d.price, vegType: d.vegType, jainFriendly: d.jainFriendly, spiceLevel: d.spiceLevel, allergens: d.allergens, rating: d.rating, etaMinutes: null, blocked: null,
    })) })),
  };
}
