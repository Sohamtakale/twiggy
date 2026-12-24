import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client";
import { dish, restaurant } from "../src/db/schema";
import { addToCart, updateCartItem, viewCart } from "../src/domain/cart";
import { closeGroup, hostGroup, joinGroup, memberInput, openGroup, setGroupItem, viewGroup } from "../src/domain/group";
import { placeOrder, previewOrder } from "../src/domain/orders";
import { testDb, testUser } from "./helpers";

let db: Db;
beforeAll(async () => { db = await testDb(); }, 60_000);
const friend = (over = {}) => memberInput.parse({ name: "Asha", diet: "nonveg", allergens: [], ...over });
const count = async (host: string, id: string) => (await viewCart(db, host)).items.find((i) => i.dishId === id)?.quantity ?? 0;

/** A host with one dosa in the cart, and an open group. */
async function start(over: Parameters<typeof testUser>[1] = {}) {
  const host = await testUser(db, { addressLine: "42 Secret Lane", budget: 321, ...over });
  await addToCart(db, host, { dishId: "D0001", quantity: 1 });
  return { host, id: (await openGroup(db, host)).id };
}

describe("group orders", () => {
  it("needs a dish first, and gives one link however often it is asked", async () => {
    await expect(openGroup(db, await testUser(db))).rejects.toMatchObject({ code: "CART_EMPTY" });
    const { host, id } = await start();
    expect((await Promise.all([openGroup(db, host), openGroup(db, host)])).map((g) => g.id)).toEqual([id, id]);
  });

  it("adds, changes and removes only the friend's own portions", async () => {
    const { host, id } = await start();
    const [a, b] = [await joinGroup(db, id, friend()), await joinGroup(db, id, friend({ name: "Ravi" }))];
    await setGroupItem(db, id, a, { dishId: "D0001", quantity: 2 });
    await setGroupItem(db, id, b, { dishId: "D0001", quantity: 1 });
    expect(await count(host, "D0001")).toBe(4);
    await setGroupItem(db, id, a, { dishId: "D0001", quantity: 1 });
    await setGroupItem(db, id, b, { dishId: "D0001", quantity: 0 });
    expect(await count(host, "D0001")).toBe(2);
    expect((await hostGroup(db, host))!.members).toMatchObject([{ name: "Asha", items: [{ quantity: 1 }] }, { name: "Ravi", items: [] }]);
    await updateCartItem(db, host, { dishId: "D0001", quantity: 0 }); // the host clears it
    expect((await viewGroup(db, id, a)).me!.items).toEqual([]);
  });

  it("enforces the friend's rules and the host's", async () => {
    const [shop] = await db.select().from(restaurant).innerJoin(dish, eq(dish.restaurantId, restaurant.id))
      .where(and(eq(restaurant.city, "Bengaluru"), eq(restaurant.isOpen, true), eq(dish.vegType, "nonveg"))).limit(1);
    const menu = await db.select().from(dish).where(eq(dish.restaurantId, shop!.restaurant.id));
    const meat = menu.find((d) => d.vegType === "nonveg")!, plain = menu.find((d) => d.vegType === "veg" && d.allergens.length === 0)!;
    const vegHost = await testUser(db, { diet: "veg" });
    await addToCart(db, vegHost, { dishId: plain.id, quantity: 1 });
    const g1 = (await openGroup(db, vegHost)).id;
    const eatsAll = await joinGroup(db, g1, friend());
    await expect(setGroupItem(db, g1, eatsAll, { dishId: meat.id, quantity: 1 })).rejects.toMatchObject({ code: "DIET_BLOCKED" });
    expect((await viewGroup(db, g1, eatsAll)).menu.find((d) => d.id === meat.id)!.blocked).toBe("Does not suit everyone in this order");

    const anyHost = await testUser(db);
    await addToCart(db, anyHost, { dishId: plain.id, quantity: 1 });
    const g2 = (await openGroup(db, anyHost)).id;
    const vegFriend = await joinGroup(db, g2, friend({ diet: "veg" }));
    await expect(setGroupItem(db, g2, vegFriend, { dishId: meat.id, quantity: 1 })).rejects.toMatchObject({ code: "DIET_BLOCKED" });
    const allergy = menu.find((d) => d.allergens.length > 0)!;
    const allergic = await joinGroup(db, g2, friend({ allergens: allergy.allergens }));
    await expect(setGroupItem(db, g2, allergic, { dishId: allergy.id, quantity: 1 })).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });
    expect((await viewCart(db, anyHost)).items).toHaveLength(1);
  });

  it("cancels the host's summary when a friend adds something, and closes after the order", async () => {
    const { host, id } = await start();
    const a = await joinGroup(db, id, friend());
    const old = await previewOrder(db, host);
    await setGroupItem(db, id, a, { dishId: "D0001", quantity: 1 });
    await expect(placeOrder(db, host, old.confirmationId)).rejects.toMatchObject({ code: "CONFIRMATION_STALE" });
    const order = await placeOrder(db, host, (await previewOrder(db, host)).confirmationId);
    expect(order.items[0]!.quantity).toBe(2);
    await expect(setGroupItem(db, id, a, { dishId: "D0001", quantity: 3 })).rejects.toMatchObject({ code: "GROUP_CLOSED" });
    await expect(joinGroup(db, id, friend())).rejects.toMatchObject({ code: "GROUP_CLOSED" });
    expect(await viewGroup(db, id, a)).toMatchObject({ status: "ordered", orderStatus: "PLACED", me: { items: [{ quantity: 1 }] } });
  });

  it("keeps the host private and strangers out", async () => {
    const { host, id } = await start({ allergens: ["shellfish"] });
    const a = await joinGroup(db, id, friend());
    const seen = JSON.stringify([await viewGroup(db, id, a), await viewGroup(db, id, null)]);
    expect(seen).not.toMatch(/Secret Lane|321|shellfish/);
    await expect(setGroupItem(db, id, "wrong", { dishId: "D0001", quantity: 1 })).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    const other = await start();
    await expect(setGroupItem(db, other.id, a, { dishId: "D0001", quantity: 1 })).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    await expect(viewGroup(db, "nope", null)).rejects.toMatchObject({ code: "GROUP_CLOSED" });
    await closeGroup(db, host);
    await expect(setGroupItem(db, id, a, { dishId: "D0001", quantity: 1 })).rejects.toMatchObject({ code: "GROUP_CLOSED" });
    const late = await start();
    await expect(joinGroup(db, late.id, friend(), new Date(Date.now() + 4 * 3600_000))).rejects.toMatchObject({ code: "GROUP_CLOSED" });
  });
});
