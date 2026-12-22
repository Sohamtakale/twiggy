import { count, eq, isNull } from "drizzle-orm";
import { beforeAll, expect, it } from "vitest";
import type { Db } from "../src/db/client";
import { dish, restaurant } from "../src/db/schema";
import { seed } from "../src/db/seed";
import { testDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await testDb(); }, 60_000);

it("loads every row and can run twice", async () => {
  await seed(db);
  expect((await db.select({ n: count() }).from(restaurant))[0]?.n).toBe(120);
  expect((await db.select({ n: count() }).from(dish))[0]?.n).toBe(3000);
});

it("keeps dataset ids and open flags", async () => {
  const [d] = await db.select().from(dish).where(eq(dish.id, "D0001"));
  expect(d).toMatchObject({ restaurantId: "R001", name: "Mysore Masala Dosa", price: 343 });
  expect(await db.select().from(restaurant).where(eq(restaurant.isOpen, false))).toHaveLength(9);
});

it("stores no safe description for injected restaurants", async () => {
  expect(await db.select().from(restaurant).where(isNull(restaurant.safeDescription))).toHaveLength(8);
});
