import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client";
import { profile, restaurant } from "../src/db/schema";
import { addToCart, updateCartItem, viewCart } from "../src/domain/cart";
import { hostGroup, joinGroup, memberInput, openGroup, setGroupItem, viewGroup } from "../src/domain/group";
import { placeOrder, previewOrder, reorder, trackOrder } from "../src/domain/orders";
import { testDb, testUser } from "./helpers";

let db: Db;
beforeAll(async () => { db = await testDb(); }, 60_000);
const ordered = async (u: string, lines: [string, number][]) => {
  for (const [dishId, quantity] of lines) await addToCart(db, u, { dishId, quantity });
  return placeOrder(db, u, (await previewOrder(db, u)).confirmationId);
};

describe("ordering again", () => {
  it("refills the cart and orders nothing", async () => {
    const u = await testUser(db);
    const o = await ordered(u, [["D0001", 2]]);
    const r = await reorder(db, u, o.orderId, false);
    expect(r).toMatchObject({ skipped: [], cart: { total: 686, items: [{ dishId: "D0001", quantity: 2 }] } });
  });
  it("asks before replacing a cart, and never touches it otherwise", async () => {
    const u = await testUser(db);
    const o = await ordered(u, [["D0001", 1]]);
    await addToCart(db, u, { dishId: "D0018", quantity: 1 });
    await expect(reorder(db, u, o.orderId, false)).rejects.toMatchObject({ code: "CART_RESTAURANT_CONFLICT" });
    expect((await viewCart(db, u)).items.map((i) => i.dishId)).toEqual(["D0018"]);
    expect((await reorder(db, u, o.orderId, true)).cart.items.map((i) => i.dishId)).toEqual(["D0001"]);
  });
  it("applies today's rules, and keeps the cart when nothing is left", async () => {
    const u = await testUser(db);
    const o = await ordered(u, [["D0001", 1]]);
    await db.update(profile).set({ diet: "jain" }).where(eq(profile.userId, u));
    await expect(reorder(db, u, o.orderId, true)).rejects.toMatchObject({ code: "DIET_BLOCKED" });
    const other = await testUser(db);
    await expect(reorder(db, other, o.orderId, true)).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });
  });
  it("names what a closed restaurant can no longer send", async () => {
    const u = await testUser(db);
    const o = await ordered(u, [["D0001", 1]]);
    await db.update(restaurant).set({ isOpen: false }).where(eq(restaurant.id, "R001"));
    await expect(reorder(db, u, o.orderId, true)).rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });
    await db.update(restaurant).set({ isOpen: true }).where(eq(restaurant.id, "R001"));
  });
  it("says when the simulator will arrive", async () => {
    const u = await testUser(db);
    const o = await ordered(u, [["D0001", 1]]);
    expect(o.arrivesAt.getTime() - o.placedAt.getTime()).toBe(180_000);
    expect((await trackOrder(db, u, o.orderId, o.arrivesAt)).status).toBe("DELIVERED");
  });
});

describe("who pays what", () => {
  const friend = (name: string) => memberInput.parse({ name, diet: "nonveg", allergens: [] });
  const sums = (g: Awaited<ReturnType<typeof hostGroup>>) => g!.members.reduce((n, m) => n + m.share, g!.hostShare);
  it("always adds up to the bill, even after the host removes portions", async () => {
    const host = await testUser(db);
    await addToCart(db, host, { dishId: "D0001", quantity: 1 });
    const { id } = await openGroup(db, host);
    const [a, b] = [await joinGroup(db, id, friend("Asha")), await joinGroup(db, id, friend("Ravi"))];
    await setGroupItem(db, id, a, { dishId: "D0001", quantity: 2 });
    await setGroupItem(db, id, b, { dishId: "D0001", quantity: 1 });
    await setGroupItem(db, id, b, { dishId: "D0018", quantity: 1 });
    const full = await hostGroup(db, host);
    expect(full!.members.map((m) => m.share).sort((x, y) => x - y)).toEqual([686, 686]);
    expect([full!.hostShare, sums(full)]).toEqual([343, (await viewCart(db, host)).total]);
    await updateCartItem(db, host, { dishId: "D0001", quantity: 1 });
    const less = await hostGroup(db, host);
    expect(less!.hostShare).toBeGreaterThanOrEqual(0);
    expect(sums(less)).toBe((await viewCart(db, host)).total);
    await placeOrder(db, host, (await previewOrder(db, host)).confirmationId);
    const after = await Promise.all([a, b].map((s) => viewGroup(db, id, s)));
    expect(after.reduce((n, v) => n + v.me!.share, 0)).toBe(less!.members.reduce((n, m) => n + m.share, 0));
  });
});
