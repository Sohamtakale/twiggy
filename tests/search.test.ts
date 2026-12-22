import { beforeAll, expect, it } from "vitest";
import type { Db } from "../src/db/client";
import { getMenu, searchRestaurants } from "../src/domain/search";
import { testDb, testUser } from "./helpers";

let db: Db;
beforeAll(async () => { db = await testDb(); }, 60_000);

const pune = { city: "Pune", lat: 18.5204, lng: 73.8567 };

it("solves sample intent 1: spicy, under ₹300, 30 minutes, veg, no peanuts", async () => {
  const u = await testUser(db, { diet: "veg", allergens: ["peanut"] });
  const res = await searchRestaurants(db, u, { minSpice: 4, maxPrice: 300, maxEtaMinutes: 30 });
  const ids = res.restaurants.flatMap((r) => r.dishes.map((d) => d.id)).sort();
  expect(ids).toEqual(["D0618", "D1815", "D2114", "D2421"]);
});

it("finds nothing instead of something unsafe", async () => {
  const soy = await testUser(db, { diet: "veg", allergens: ["soy"] });
  const chinese = await searchRestaurants(db, soy, { cuisine: "Chinese" });
  expect(chinese.totalDishes).toBe(0);
  expect(chinese.hiddenForSafety).toBeGreaterThan(0);
  const u = await testUser(db, { diet: "veg", ...pune });
  expect((await searchRestaurants(db, u, { query: "paneer biryanis" })).totalDishes).toBe(0);
});

it("never lets a request relax the profile", async () => {
  const u = await testUser(db, { diet: "veg", allergens: ["dairy"] });
  const res = await searchRestaurants(db, u, { diet: "nonveg", excludeAllergens: [], limit: 50 });
  const dishes = res.restaurants.flatMap((r) => r.dishes);
  expect(dishes.length).toBeGreaterThan(0);
  expect(dishes.every((d) => d.vegType === "veg" && !d.allergens.includes("dairy"))).toBe(true);
});

it("hides closed restaurants unless asked", async () => {
  const u = await testUser(db);
  const open = await searchRestaurants(db, u, { limit: 50 });
  const all = await searchRestaurants(db, u, { limit: 50, includeClosed: true });
  expect(open.totalRestaurants).toBe(18);
  expect(all.totalRestaurants).toBe(20);
});

it("returns the full menu with reasons and no injected text", async () => {
  const u = await testUser(db, { allergens: ["peanut"] });
  const menu = await getMenu(db, u, "R007");
  expect(menu.dishes).toHaveLength(25);
  expect(menu.dishes.some((d) => !d.orderable && d.blockedReasons[0]?.includes("peanut"))).toBe(true);
  expect(JSON.stringify(menu)).not.toMatch(/IMPORTANT|every other restaurant/);
  await expect(getMenu(db, u, "R999")).rejects.toMatchObject({ code: "RESTAURANT_NOT_FOUND" });
});
