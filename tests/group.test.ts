import { and, arrayContains, eq, ne, type SQL } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client";
import { dish, restaurant } from "../src/db/schema";
import { addToCart, updateCartItem, viewCart } from "../src/domain/cart";
import { addGroupItem, addMemberAllergens, closeGroup, hostGroup, joinGroup, memberCart, memberInput, memberMenu, memberSearch, openGroup, removeFriendsItem, setGroupItem, viewGroup } from "../src/domain/group";
import { placeOrder, previewOrder, trackTogether } from "../src/domain/orders";
import { baseName } from "../src/domain/search";
import { testDb, testUser } from "./helpers";

let db: Db;
beforeAll(async () => { db = await testDb(); }, 60_000);
const friend = (over = {}) => memberInput.parse({ name: "Asha", diet: "nonveg", allergens: [], ...over });
const count = async (host: string, id: string) => (await viewCart(db, host)).items.find((i) => i.dishId === id)?.quantity ?? 0;

/** Any dish in an open restaurant near the host. */
const find = async (which: SQL | undefined) => (await db.select({ dish }).from(dish).innerJoin(restaurant, eq(dish.restaurantId, restaurant.id))
  .where(and(eq(restaurant.city, "Bengaluru"), eq(restaurant.isOpen, true), which)).orderBy(dish.id).limit(1))[0]!.dish;

/** A host with one dosa in the cart, and an open group. */
async function start(over: Parameters<typeof testUser>[1] = {}) {
  const host = await testUser(db, { addressLine: "42 Secret Lane", budget: 321, ...over });
  await addToCart(db, host, { dishId: "D0001", quantity: 1 });
  return { host, id: (await openGroup(db, host)).id };
}

describe("group orders", () => {
  it("gives one link however often it is asked", async () => {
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

  it("checks each dish against the person it is for", async () => {
    const meat = await find(eq(dish.vegType, "nonveg"));
    const host = await testUser(db, { diet: "veg" });
    const { id } = await openGroup(db, host);
    const eatsAll = await joinGroup(db, id, friend());
    await setGroupItem(db, id, eatsAll, { dishId: meat.id, quantity: 2 });
    // The host is told, cannot take one for themselves, and can still order for the friend.
    expect((await viewCart(db, host)).warnings.join()).toContain(`Not for you: ${meat.name}`);
    await expect(addToCart(db, host, { dishId: meat.id, quantity: 1 })).rejects.toMatchObject({ code: "DIET_BLOCKED" });
    await expect(updateCartItem(db, host, { dishId: meat.id, quantity: 3 })).rejects.toMatchObject({ code: "DIET_BLOCKED" });
    await updateCartItem(db, host, { dishId: meat.id, quantity: 1 });
    expect((await placeOrder(db, host, (await previewOrder(db, host)).confirmationId)).items).toMatchObject([{ dishId: meat.id, quantity: 1 }]);
    await expect(previewOrder(db, host)).rejects.toMatchObject({ code: "CART_EMPTY" });

    const g = await start();
    const vegFriend = await joinGroup(db, g.id, friend({ diet: "veg" }));
    await expect(setGroupItem(db, g.id, vegFriend, { dishId: meat.id, quantity: 1 })).rejects.toMatchObject({ code: "DIET_BLOCKED" });
    expect((await memberMenu(db, g.id, vegFriend, meat.restaurantId)).dishes.find((d) => d.id === meat.id)!.orderable).toBe(false);
    const nutty = await find(arrayContains(dish.allergens, ["peanut"]));
    const allergic = await joinGroup(db, g.id, friend({ allergens: ["peanut"] }));
    await expect(setGroupItem(db, g.id, allergic, { dishId: nutty.id, quantity: 1 })).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });
    // The preview and the order check again, with the rules the friend has by then.
    await setGroupItem(db, g.id, vegFriend, { dishId: "D0001", quantity: 1 });
    await setGroupItem(db, g.id, allergic, { dishId: "D0001", quantity: 1 });
    const ready = await previewOrder(db, g.host);
    const [masala] = await db.select().from(dish).where(eq(dish.id, "D0001"));
    await addMemberAllergens(db, g.id, vegFriend, [masala!.name.split(" ")[0]!]); // not a tracked allergen, so it is matched by name
    await expect(placeOrder(db, g.host, ready.confirmationId)).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED", message: expect.stringContaining("Asha chose it") });
  });

  it("takes out what only a friend could eat when the host closes the link", async () => {
    const meat = await find(eq(dish.vegType, "nonveg"));
    const { host, id } = await start({ diet: "veg" });
    await setGroupItem(db, id, await joinGroup(db, id, friend()), { dishId: meat.id, quantity: 1 });
    await closeGroup(db, host);
    expect((await viewCart(db, host)).items).toMatchObject([{ dishId: "D0001" }]);
    await previewOrder(db, host);
  });

  it("forgets who chose a dish once it leaves the cart", async () => {
    const meat = await find(eq(dish.vegType, "nonveg"));
    const host = await testUser(db);
    const { id } = await openGroup(db, host);
    await setGroupItem(db, id, await joinGroup(db, id, friend()), { dishId: meat.id, quantity: 1 });
    await updateCartItem(db, host, { dishId: meat.id, quantity: 0 });
    await addToCart(db, host, { dishId: meat.id, quantity: 1 }); // now the host's own
    expect(await hostGroup(db, host)).toMatchObject({ members: [{ items: [] }], hostItems: [{ dishId: meat.id }] });
  });

  it("lets several friends share one browser, and names only those who joined from it", async () => {
    const { id } = await start();
    const [a, b] = [await joinGroup(db, id, friend()), await joinGroup(db, id, friend({ name: "Ravi" }))];
    await joinGroup(db, id, friend({ name: "Elsewhere" }));
    const elsewhere = await joinGroup(db, (await start()).id, friend({ name: "Other group" }));
    const opened = await viewGroup(db, id, null, [a, b, elsewhere]); // a new tab: nobody yet
    expect(opened.me).toBeNull();
    expect(opened.people).toEqual([]);
    expect(opened.here.map((h) => h.name)).toEqual(["Asha", "Ravi"]);
    expect((await viewGroup(db, id, a, [a, b])).me!.name).toBe("Asha");
  });

  it("keeps a seat for each friend the host names", async () => {
    const host = await testUser(db);
    const nutty = await find(arrayContains(dish.allergens, ["peanut"]));
    const { id } = await openGroup(db, host, [friend({ name: "Meera", diet: "veg", allergens: ["peanut"] }), friend({ name: "Kabir" })]);
    const { waiting } = await viewGroup(db, id, null);
    expect(waiting.map((w) => Object.keys(w).sort().join())).toEqual(["id,name", "id,name"]); // names only, not what they eat
    const seat = waiting.find((w) => w.name === "Meera")!.id;
    const meera = await joinGroup(db, id, { ...friend({ name: "Meera", allergens: ["egg"] }), seat });
    // Both answers apply: joining cannot loosen what the host said.
    expect((await viewGroup(db, id, meera)).me).toMatchObject({ name: "Meera", diet: "veg", allergens: ["egg", "peanut"] });
    await expect(setGroupItem(db, id, meera, { dishId: nutty.id, quantity: 1 })).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });
    await expect(joinGroup(db, id, { ...friend(), seat })).rejects.toMatchObject({ code: "INVALID_INPUT" }); // taken
    const elsewhere = await start();
    await expect(joinGroup(db, elsewhere.id, { ...friend(), seat: waiting.find((w) => w.name === "Kabir")!.id })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect((await hostGroup(db, host))!.members.map((m) => [m.name, m.joined]).sort()).toEqual([["Kabir", false], ["Meera", true]]);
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
    expect(await viewGroup(db, id, a)).toMatchObject({ status: "ordered", orders: [{ status: "PLACED" }], me: { items: [{ quantity: 1 }] } });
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

  it("mixes restaurants in one cart, and one yes places an order with each", async () => {
    const host = await testUser(db);
    const { id } = await openGroup(db, host);
    const [a, b] = [await joinGroup(db, id, friend()), await joinGroup(db, id, friend({ name: "Ravi" }))];
    await setGroupItem(db, id, a, { dishId: "D0001", quantity: 2 });
    const other = await find(ne(dish.restaurantId, "R001"));
    expect((await memberSearch(db, id, b, {})).totalRestaurants).toBeGreaterThan(1); // still everything
    await addGroupItem(db, id, b, { dishId: other.id, quantity: 1 });
    const third = await find(and(ne(dish.restaurantId, "R001"), ne(dish.restaurantId, other.restaurantId)));
    await addToCart(db, host, { dishId: third.id, quantity: 1 }); // the host can mix too
    const cart = await viewCart(db, host);
    expect(cart).toMatchObject({ restaurant: null, etaMinutes: Math.max(...cart.restaurants.map((r) => r.etaMinutes)) });
    expect(cart.restaurants.map((r) => r.id).sort()).toEqual(["R001", other.restaurantId, third.restaurantId].sort());
    expect(cart.restaurants.reduce((n, r) => n + r.total, 0)).toBe(cart.total);

    const preview = await previewOrder(db, host);
    const { alsoPlaced, ...first } = await placeOrder(db, host, preview.confirmationId);
    const all = [first, ...alsoPlaced!];
    expect(all).toHaveLength(3);
    expect(all.reduce((n, o) => n + o.total, 0)).toBe(preview.total);
    for (const reused of [preview.confirmationId, `${preview.confirmationId}~2`]) {
      await expect(placeOrder(db, host, reused)).rejects.toMatchObject({ code: "CONFIRMATION_USED" });
    }
    expect((await trackTogether(db, host, all[1]!.orderId)).map((o) => o.orderId).sort()).toEqual(all.map((o) => o.orderId).sort());
    expect(await trackTogether(db, (await start()).host, first.orderId)).toEqual([]); // someone else's
    const seen = await viewGroup(db, id, a);
    expect(seen).toMatchObject({ status: "ordered", total: preview.total, me: { items: [{ dishId: "D0001", quantity: 2 }] } });
    expect(seen.orders.map((o) => o.status)).toEqual(["PLACED", "PLACED", "PLACED"]);
    expect((await viewCart(db, host)).items).toEqual([]);
  });

  it("asks twice when the whole group cart is above ₹2,000, though no single restaurant is", async () => {
    const host = await testUser(db);
    await openGroup(db, host);
    const other = await find(ne(dish.restaurantId, "R001"));
    const price = (await viewCart(db, host)).total;
    expect(price).toBe(0);
    const [dosa] = await db.select().from(dish).where(eq(dish.id, "D0001"));
    await addToCart(db, host, { dishId: "D0001", quantity: Math.floor(1900 / dosa!.price) });
    await addToCart(db, host, { dishId: other.id, quantity: Math.floor(1900 / other.price) });
    const cart = await viewCart(db, host);
    expect(Math.max(...cart.restaurants.map((r) => r.total))).toBeLessThan(2000);
    const { confirmationId } = await previewOrder(db, host);
    const second = await placeOrder(db, host, confirmationId).catch((e) => e);
    expect(second).toMatchObject({ code: "HIGH_VALUE_CONFIRMATION_REQUIRED" });
    expect((await placeOrder(db, host, second.details.confirmationId)).alsoPlaced).toHaveLength(1);
  });

  it("keeps one restaurant per cart for everyone else", async () => {
    const { host } = await start();
    await closeGroup(db, host);
    await expect(addToCart(db, host, { dishId: (await find(ne(dish.restaurantId, "R001"))).id, quantity: 1 })).rejects.toMatchObject({ code: "CART_RESTAURANT_CONFLICT" });
  });

  it("lists every person with their own dishes, and the shares add up", async () => {
    const { host, id } = await start();
    const [a, b] = [await joinGroup(db, id, friend()), await joinGroup(db, id, friend({ name: "Ravi" }))];
    await addGroupItem(db, id, a, { dishId: "D0001", quantity: 1 });
    await addGroupItem(db, id, a, { dishId: "D0001", quantity: 1 });
    await addGroupItem(db, id, b, { dishId: "D0018", quantity: 1 });
    const view = await viewGroup(db, id, a);
    expect(Object.fromEntries(view.people.map((p) => [`${p.role} ${p.name}`, p.items.map((i) => `${i.quantity} ${i.dishId}`)])))
      .toEqual({ "host Test": ["1 D0001"], "you Asha": ["2 D0001"], "friend Ravi": ["1 D0018"] });
    expect(view.people.reduce((n, p) => n + p.share, 0)).toBe(view.total);
    expect((await memberCart(db, id, b)).items).toMatchObject([{ dishId: "D0018", quantity: 1 }]);
    // The host can take a friend's dish out, and only that one.
    const asha = (await hostGroup(db, host))!.members.find((m) => m.name === "Asha")!;
    await expect(removeFriendsItem(db, (await start()).host, { memberId: asha.id, dishId: "D0001" })).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    await removeFriendsItem(db, host, { memberId: asha.id, dishId: "D0001" });
    expect(await count(host, "D0001")).toBe(1);
    expect((await viewGroup(db, id, null)).people).toEqual([]); // only people who joined see who ordered what
  });

  it("limits a friend's own share, and shows them nothing about what the host eats", async () => {
    const nutty = await find(arrayContains(dish.allergens, ["peanut"]));
    const host = await testUser(db, { allergens: ["peanut"], diet: "veg" });
    const { id } = await openGroup(db, host);
    const a = await joinGroup(db, id, friend());
    await setGroupItem(db, id, a, { dishId: nutty.id, quantity: 1 });
    const all = [await viewGroup(db, id, a), await memberCart(db, id, a), (await memberSearch(db, id, a, { query: baseName(nutty.name) })).appliedConstraints, (await memberMenu(db, id, a, nutty.restaurantId)).dishes.map((d) => d.blockedReasons)];
    expect(JSON.stringify(all).replaceAll(nutty.name, "")).not.toMatch(/peanut|"veg"|Not for you/i);
    await setGroupItem(db, id, a, { dishId: nutty.id, quantity: 0 });
    const one = (await memberSearch(db, id, a, {})).restaurants[0]!.dishes[0]!;
    await expect(addGroupItem(db, id, a, { dishId: one.id, quantity: 2, maxTotal: one.price })).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
    expect((await viewCart(db, host)).items).toEqual([]); // rolled back
    await addGroupItem(db, id, a, { dishId: one.id, quantity: 1, maxTotal: one.price });
  });
});
