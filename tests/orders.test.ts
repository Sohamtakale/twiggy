import { and, count, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client";
import { dish, order, profile, restaurant } from "../src/db/schema";
import { addToCart, updateCartItem, viewCart } from "../src/domain/cart";
import { cancelOrder, CONFIRMATION_TTL_MS, placeOrder, previewOrder, trackOrder } from "../src/domain/orders";
import { testDb, testUser } from "./helpers";

let db: Db;
beforeAll(async () => { db = await testDb(); }, 60_000);

const code = (c: string) => expect.objectContaining({ code: c });
const ordersOf = async (u: string) => (await db.select({ n: count() }).from(order).where(eq(order.userId, u)))[0]!.n;
const later = (from: Date, seconds: number) => new Date(from.getTime() + seconds * 1000);

describe("cart rules", () => {
  it("adds up quantities and totals", async () => {
    const u = await testUser(db);
    await addToCart(db, u, { dishId: "D0001", quantity: 1 });
    expect(await addToCart(db, u, { dishId: "D0001", quantity: 1 })).toMatchObject({ total: 686, items: [{ quantity: 2 }] });
    expect(await updateCartItem(db, u, { dishId: "D0001", quantity: 0 })).toMatchObject({ total: 0, restaurant: null });
  });
  it("blocks diet and allergen violations, including request-level ones", async () => {
    const veg = await testUser(db, { diet: "veg" });
    await expect(addToCart(db, veg, { dishId: "D0002", quantity: 1 })).rejects.toEqual(code("DIET_BLOCKED"));
    const [dosa] = await db.select().from(dish).where(eq(dish.id, "D0001"));
    expect(dosa!.vegType).toBe("veg");
    await expect(addToCart(db, veg, { dishId: "D0001", quantity: 1, diet: "jain" })).rejects.toEqual(code("DIET_BLOCKED"));
    const [peanut] = (await db.select({ dish }).from(dish).innerJoin(restaurant, eq(dish.restaurantId, restaurant.id))
      .where(and(eq(restaurant.city, "Bengaluru"), eq(restaurant.isOpen, true)))).filter((r) => r.dish.allergens.includes("peanut"));
    const allergic = await testUser(db, { allergens: ["peanut"] });
    await expect(addToCart(db, allergic, { dishId: peanut!.dish.id, quantity: 1 })).rejects.toEqual(code("ALLERGEN_BLOCKED"));
  });
  it("refuses closed restaurants, other cities and mixed carts", async () => {
    const [closed] = await db.select().from(restaurant).where(eq(restaurant.isOpen, false));
    const [d] = await db.select().from(dish).where(eq(dish.restaurantId, closed!.id));
    const local = await testUser(db, { city: closed!.city });
    await expect(addToCart(db, local, { dishId: d!.id, quantity: 1 })).rejects.toEqual(code("RESTAURANT_CLOSED"));
    const pune = await testUser(db, { city: "Pune" });
    await expect(addToCart(db, pune, { dishId: "D0001", quantity: 1 })).rejects.toEqual(code("OUT_OF_DELIVERY_AREA"));
    const u = await testUser(db);
    await addToCart(db, u, { dishId: "D0001", quantity: 1 });
    await expect(addToCart(db, u, { dishId: "D0151", quantity: 1 })).rejects.toEqual(code("CART_RESTAURANT_CONFLICT"));
    expect((await addToCart(db, u, { dishId: "D0151", quantity: 1, replaceCart: true })).items).toHaveLength(1);
  });
  it("rolls back an add that breaks the stated limit", async () => {
    const u = await testUser(db);
    await expect(addToCart(db, u, { dishId: "D0001", quantity: 1, maxTotal: 300 })).rejects.toEqual(code("BUDGET_EXCEEDED"));
    expect((await viewCart(db, u)).items).toHaveLength(0);
  });
});

describe("confirmation id", () => {
  const ready = async (quantity = 1) => {
    const u = await testUser(db);
    await addToCart(db, u, { dishId: "D0001", quantity });
    return { u, preview: await previewOrder(db, u) };
  };
  it("places one order and empties the cart", async () => {
    const { u, preview } = await ready();
    expect(await placeOrder(db, u, preview.confirmationId)).toMatchObject({ status: "PLACED", total: 343 });
    expect((await viewCart(db, u)).items).toHaveLength(0);
    await expect(placeOrder(db, u, preview.confirmationId)).rejects.toEqual(code("CONFIRMATION_USED"));
  });
  it("rejects invented, foreign, expired and stale ids", async () => {
    const { u, preview } = await ready();
    const other = await testUser(db);
    await expect(placeOrder(db, u, "cnf_made_up")).rejects.toEqual(code("CONFIRMATION_NOT_FOUND"));
    await expect(placeOrder(db, other, preview.confirmationId)).rejects.toEqual(code("CONFIRMATION_NOT_FOUND"));
    await expect(placeOrder(db, u, preview.confirmationId, new Date(Date.now() + CONFIRMATION_TTL_MS + 1000)))
      .rejects.toEqual(code("CONFIRMATION_EXPIRED"));
    await updateCartItem(db, u, { dishId: "D0001", quantity: 2 });
    await expect(placeOrder(db, u, preview.confirmationId)).rejects.toEqual(code("CONFIRMATION_STALE"));
    expect(await ordersOf(u)).toBe(0);
  });
  it("creates a single order from simultaneous calls", async () => {
    const { u, preview } = await ready();
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => placeOrder(db, u, preview.confirmationId)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await ordersOf(u)).toBe(1);
  });
  it("needs a second confirmation above ₹2,000", async () => {
    const { u, preview } = await ready(6); // 2058
    expect(preview.needsSecondConfirmation).toBe(true);
    const refusal = await placeOrder(db, u, preview.confirmationId).catch((e) => e);
    expect(refusal).toEqual(code("HIGH_VALUE_CONFIRMATION_REQUIRED"));
    expect(await ordersOf(u)).toBe(0);
    expect(await placeOrder(db, u, refusal.details.confirmationId)).toMatchObject({ total: 2058 });
  });
  it("re-checks the profile when placing", async () => {
    const { u, preview } = await ready();
    await db.update(profile).set({ diet: "jain" }).where(eq(profile.userId, u));
    await expect(placeOrder(db, u, preview.confirmationId)).rejects.toEqual(code("DIET_BLOCKED"));
  });
});

describe("order lifecycle", () => {
  it("advances with time, cancels only early, and stays private", async () => {
    const t0 = new Date();
    const place = async () => {
      const u = await testUser(db);
      await addToCart(db, u, { dishId: "D0001", quantity: 1 });
      return { u, id: (await placeOrder(db, u, (await previewOrder(db, u, {}, t0)).confirmationId, t0)).orderId };
    };
    const a = await place();
    expect((await trackOrder(db, a.u, a.id, later(t0, 20))).status).toBe("ACCEPTED");
    await expect(cancelOrder(db, a.u, a.id, later(t0, 70))).rejects.toEqual(code("CANCEL_NOT_ALLOWED"));
    const done = await trackOrder(db, a.u, a.id, later(t0, 200));
    expect(done.timeline.map((e) => e.status)).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
    const b = await place();
    expect((await cancelOrder(db, b.u, b.id, later(t0, 5))).status).toBe("CANCELLED");
    expect((await trackOrder(db, b.u, b.id, later(t0, 500))).status).toBe("CANCELLED");
    await expect(trackOrder(db, b.u, a.id)).rejects.toEqual(code("ORDER_NOT_FOUND"));
  });
});
