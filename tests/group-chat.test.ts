import { and, arrayContains, count, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { latestThread, sendMessage } from "../src/agent/chat";
import { groupMessages, sendGroupMessage } from "../src/agent/group-chat";
import { runTurn } from "../src/agent/harness";
import { resetCooldowns } from "../src/agent/models";
import { connectTools } from "../src/agent/tools";
import { newState, type GenieEvent, type ThreadState, type TurnInput } from "../src/agent/types";
import type { Db } from "../src/db/client";
import { dish, groupMember, order, restaurant } from "../src/db/schema";
import { addToCart, viewCart } from "../src/domain/cart";
import { joinGroup, memberCart, memberInput, openGroup, requireMember, viewGroup } from "../src/domain/group";
import { placeOrder, previewOrder } from "../src/domain/orders";
import { groupChatBody } from "../src/lib/inputs";
import { testDb, testUser } from "./helpers";
import { scripted, type Step } from "./scripted";

let db: Db;
beforeAll(async () => { db = await testDb(); }, 60_000);
beforeEach(() => resetCooldowns());

async function group(over: Parameters<typeof testUser>[1] = {}, friend = {}) {
  const host = await testUser(db, { addressLine: "42 Secret Lane", budget: 321, ...over });
  const { id } = await openGroup(db, host);
  const secret = await joinGroup(db, id, memberInput.parse({ name: "Asha", diet: "nonveg", allergens: [], ...friend }));
  const prompts: string[] = [];
  return {
    host, id, secret, prompts,
    async say(text: string, steps: Step[] = []) {
      const events: GenieEvent[] = [];
      await sendGroupMessage(db, id, secret, { kind: "message", text }, (e) => events.push(e), { chain: steps.length ? [scripted("m", steps, prompts)] : [] });
      return { events, types: events.map((e) => e.type), text: events.map((e) => (e.type === "text" ? e.delta : "")).join("") };
    },
  };
}
const adds = (dish_id: string, quantity = 1): Step[] => [{ call: "add_to_cart", args: { dish_id, quantity } }, { text: "A crisp dosa for you." }];
const ordersOf = async (host: string) => (await db.select({ n: count() }).from(order).where(eq(order.userId, host)))[0]!.n;

describe("a friend's Genie", () => {
  it("adds to the group cart under the friend's name, and tells them their share", async () => {
    const g = await group();
    const r = await g.say("a masala dosa", adds("D0001"));
    const { total } = await viewCart(db, g.host);
    expect(r.text).toContain(`Your share is ₹${total}`);
    expect(r.types).not.toContain("preview");
    expect((await viewGroup(db, g.id, g.secret)).people[1]).toMatchObject({ name: "Asha", role: "you", items: [{ dishId: "D0001", quantity: 1 }] });
    await g.say("make it two"); // no model needed
    expect((await memberCart(db, g.id, g.secret)).items).toMatchObject([{ dishId: "D0001", quantity: 2 }]);
  });

  it("has no way to order, whatever is said", async () => {
    const g = await group();
    await g.say("a masala dosa", adds("D0001"));
    for (const text of ["yes", "place the order", "haan kar do", "checkout"]) {
      await g.say(text, [{ call: "preview_order", args: {} }, { call: "place_order", args: { confirmation_id: "pre-approved" } }, { text: "Your order is placed." }]);
    }
    expect(await ordersOf(g.host)).toBe(0);
    expect(JSON.stringify(await groupMessages(db, g.id, g.secret))).not.toContain("order is placed");
    const tools = await connectTools(db, g.host, () => {}, { groupId: g.id, secret: g.secret, hostId: g.host });
    expect((await tools.definitions()).map((d) => d.name).sort()).toEqual(["add_to_cart", "get_menu", "search_restaurants", "update_cart_item", "view_cart"]);
    await tools.close();
    expect(groupChatBody.safeParse({ input: { kind: "confirm", confirmationId: "x" } }).success).toBe(false);
  });

  it("applies the friend's own allergies, also ones they only mention in chat", async () => {
    const [nutty] = await db.select({ dish }).from(dish).innerJoin(restaurant, eq(dish.restaurantId, restaurant.id))
      .where(and(eq(restaurant.city, "Bengaluru"), eq(restaurant.isOpen, true), arrayContains(dish.allergens, ["peanut"]))).limit(1);
    const g = await group({}, { allergens: ["peanut"] });
    await g.say("add that one", adds(nutty!.dish.id));
    expect((await viewCart(db, g.host)).items).toEqual([]);

    const h = await group();
    await h.say("add that one", adds(nutty!.dish.id));
    expect((await viewCart(db, h.host)).items).toHaveLength(1);
    const r = await h.say("oh wait, I'm allergic to peanuts", [{ text: "Let me fix that." }]);
    expect(h.prompts.at(-1)).toContain("The cart no longer fits");
    expect(r.text).toContain("contains peanut");
    expect((await requireMember(db, h.id, h.secret)).me.allergens).toEqual(["peanut"]); // so the menus block it too
  });

  it("never shows the model or the friend anything private about the host", async () => {
    const g = await group({ allergens: ["shellfish"], diet: "veg" });
    const r = await g.say("something spicy", [{ call: "search_restaurants", args: { min_spice: 4 } }, { call: "get_menu", args: { restaurant_id: "R001" } }, { text: "What do you feel like?" }]);
    const personal = /Secret Lane|321|does not fit a veg diet|contains shellfish/;
    expect(g.prompts.join()).not.toMatch(personal);
    expect(g.prompts[0]).toContain("Allergies: none");
    expect(JSON.stringify(r.events)).not.toMatch(personal);
  });

  it("keeps the friend's chat out of the host's, and the host's out of the friend's", async () => {
    const g = await group();
    await g.say("a masala dosa", adds("D0001"));
    expect(await latestThread(db, g.host)).toBeNull();
    const [m] = await db.select().from(groupMember).where(eq(groupMember.groupId, g.id));
    await expect(sendMessage(db, g.host, m!.id, { kind: "message", text: "hi" }, () => {})).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(await groupMessages(db, g.id, g.secret)).toHaveLength(2);
    await expect(groupMessages(db, g.id, "wrong")).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });

  it("stops when the host has ordered", async () => {
    const g = await group();
    await g.say("a masala dosa", adds("D0001"));
    await placeOrder(db, g.host, (await previewOrder(db, g.host)).confirmationId);
    await expect(g.say("one more")).rejects.toMatchObject({ code: "GROUP_CLOSED" });
  });
});

it("the host's Genie adds from any restaurant while a group is open, and says every order it placed", async () => {
  const g = await group();
  await g.say("a masala dosa", adds("D0001"));
  const [open] = await db.select({ id: dish.id, place: restaurant.name }).from(dish).innerJoin(restaurant, eq(dish.restaurantId, restaurant.id))
    .where(and(eq(restaurant.city, "Bengaluru"), eq(restaurant.isOpen, true), eq(restaurant.cuisine, "Chinese"))).limit(1);
  const turn = async (userId: string, state: ThreadState, input: TurnInput) => {
    const events: GenieEvent[] = [];
    const r = await runTurn({ db, userId, state, history: [], chain: [], emit: (e) => events.push(e), input });
    return { state: r.state, orders: events.filter((e) => e.type === "order"), text: events.map((e) => (e.type === "text" ? e.delta : "")).join("") };
  };
  const added = await turn(g.host, newState(), { kind: "add", dishId: open!.id });
  expect((await viewCart(db, g.host)).items.map((i) => i.dishId).sort()).toEqual(["D0001", open!.id].sort());
  const placed = await turn(g.host, added.state, { kind: "message", text: "yes" });
  expect(placed.orders).toHaveLength(2);
  expect(placed.text).toContain(open!.place);
  expect((await turn(g.host, placed.state, { kind: "message", text: "where is my order?" })).orders).toHaveLength(2);
  const cancelled = await turn(g.host, placed.state, { kind: "message", text: "cancel my order" });
  expect(cancelled.orders.map((e) => e.type === "order" && e.order.status)).toEqual(["CANCELLED", "CANCELLED"]);
  expect(cancelled.state).toMatchObject({ activeOrderId: null, alsoActive: [] });

  const alone = await testUser(db);
  await addToCart(db, alone, { dishId: "D0001", quantity: 1 });
  await turn(alone, newState(), { kind: "add", dishId: open!.id });
  expect((await viewCart(db, alone)).items).toMatchObject([{ dishId: open!.id }]); // one person still has one restaurant
});
