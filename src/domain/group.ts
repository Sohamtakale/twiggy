/**
 * Group orders. Friends open a link, say what they can eat, and add dishes to the host's cart.
 * Each dish must suit both the friend and the host, and only the host can place the order.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, count, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { dish, groupCart, groupItem, groupMember, user } from "../db/schema";
import { addToCart, loadCart, lockCart, updateCartItem } from "./cart";
import { violations } from "./constraints";
import { DomainError } from "./errors";
import { trackOrder } from "./orders";
import { profileInput, requireProfile } from "./profile";
import { getMenu } from "./search";

const GROUP_TTL_MS = 3 * 60 * 60 * 1000;
const MAX_MEMBERS = 15;
const MAX_PER_DISH = 10;
const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");

export const memberInput = profileInput.pick({ diet: true, allergens: true }).extend({ name: z.string().trim().min(1).max(30) });

const closed = () => new DomainError("GROUP_CLOSED", "This group order is closed.", "Ask the host for a new link.");

/** Creates the host's link, or returns the one already open. The cart decides the restaurant. */
export async function openGroup(db: Db, hostId: string, now = new Date()): Promise<{ id: string }> {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    await requireProfile(tx, hostId);
    await lockCart(tx, hostId); // two taps on the button give one link
    if ((await loadCart(tx, hostId)).rows.length === 0) {
      throw new DomainError("CART_EMPTY", "Add a dish first. It decides which restaurant the group orders from.", "Add a dish, then invite friends.");
    }
    const [open] = await tx.select().from(groupCart).where(and(eq(groupCart.hostUserId, hostId), isNull(groupCart.closedAt)));
    if (open && open.expiresAt > now) return { id: open.id };
    if (open) await tx.update(groupCart).set({ closedAt: now }).where(eq(groupCart.id, open.id));
    const id = randomBytes(12).toString("base64url");
    await tx.insert(groupCart).values({ id, hostUserId: hostId, expiresAt: new Date(now.getTime() + GROUP_TTL_MS) });
    return { id };
  });
}

/** Stops new additions. Dishes already in the cart stay, for the host to keep or remove. */
export async function closeGroup(db: Db, hostId: string, now = new Date()): Promise<void> {
  await db.update(groupCart).set({ closedAt: now }).where(and(eq(groupCart.hostUserId, hostId), isNull(groupCart.closedAt)));
}

type Bill = { dishId: string; quantity: number; unitPrice: number }[];

/**
 * Everyone in the group, what they asked for and what it costs. Each portion on the bill is given to one person
 * only, so the shares never add up to more than the total. The rest is the host's.
 */
async function membersOf(db: Db, groupId: string, bill: Bill) {
  const left = new Map(bill.map((b) => [b.dishId, b.quantity]));
  const price = new Map(bill.map((b) => [b.dishId, b.unitPrice]));
  const members = await db.select().from(groupMember).where(eq(groupMember.groupId, groupId));
  const items = members.length === 0 ? [] : await db.select({ item: groupItem, name: dish.name }).from(groupItem)
    .innerJoin(dish, eq(groupItem.dishId, dish.id)).where(inArray(groupItem.memberId, members.map((m) => m.id)));
  return members.map((m) => {
    const theirs = items.filter((i) => i.item.memberId === m.id).map((i) => {
      const quantity = Math.min(i.item.quantity, left.get(i.item.dishId) ?? 0);
      left.set(i.item.dishId, (left.get(i.item.dishId) ?? 0) - quantity);
      return { dishId: i.item.dishId, name: i.name, quantity };
    }).filter((i) => i.quantity > 0);
    return { row: m, name: m.name, items: theirs, share: theirs.reduce((n, i) => n + i.quantity * price.get(i.dishId)!, 0) };
  });
}
const quantities = (loaded: Awaited<ReturnType<typeof loadCart>>) => new Map(loaded.rows.map((r) => [r.dish.id, r.item.quantity]));
const billOf = (loaded: Awaited<ReturnType<typeof loadCart>>): Bill => loaded.rows.map((r) => ({ dishId: r.dish.id, quantity: r.item.quantity, unitPrice: r.dish.price }));

export async function hostGroup(db: Db, hostId: string, now = new Date()) {
  const [g] = await db.select().from(groupCart).where(and(eq(groupCart.hostUserId, hostId), isNull(groupCart.closedAt)));
  if (!g || g.expiresAt <= now) return null;
  const loaded = await loadCart(db, hostId);
  const members = await membersOf(db, g.id, billOf(loaded));
  return { id: g.id, members: members.map(({ name, items, share }) => ({ name, items, share })), hostShare: loaded.total - members.reduce((n, m) => n + m.share, 0) };
}

async function findGroup(db: Db, groupId: string) {
  const [g] = await db.select({ group: groupCart, host: user.name }).from(groupCart)
    .innerJoin(user, eq(groupCart.hostUserId, user.id)).where(eq(groupCart.id, groupId));
  if (!g) throw closed();
  return g;
}
const isOpen = (g: typeof groupCart.$inferSelect, now: Date) => g.closedAt === null && g.expiresAt > now;

async function findMember(db: Db, groupId: string, secret: string | null) {
  if (!secret) return null;
  const [m] = await db.select().from(groupMember).where(and(eq(groupMember.groupId, groupId), eq(groupMember.secretHash, hash(secret))));
  return m ?? null;
}

/** What a friend sees. Never includes the host's address, budget, diet or allergies. */
export async function viewGroup(db: Db, groupId: string, secret: string | null, now = new Date()) {
  const { group: g, host } = await findGroup(db, groupId);
  const open = isOpen(g, now);
  const [me, loaded] = await Promise.all([findMember(db, groupId, secret), loadCart(db, g.hostUserId)]);
  const place = open ? loaded.rows[0]?.restaurant : undefined;
  const placed = g.orderId ? await trackOrder(db, g.hostUserId, g.orderId, now) : null;
  const members = await membersOf(db, groupId, placed?.items ?? billOf(loaded));
  const mine = members.find((m) => m.row.id === me?.id);
  const menu = me && place ? (await getMenu(db, g.hostUserId, place.id)).dishes.map((d) => {
    const own = violations(d, me).map((v) => v.message);
    return {
      id: d.id, name: d.name, price: d.price, vegType: d.vegType, spiceLevel: d.spiceLevel, rating: d.rating,
      // The host's own reason stays private.
      blocked: own[0] ?? (d.orderable ? null : "Does not suit everyone in this order"),
    };
  }) : [];
  return {
    status: g.orderId ? "ordered" as const : open ? "open" as const : "closed" as const,
    host: host === "Guest" ? "Your friend" : host,
    restaurant: place?.name ?? placed?.restaurant ?? null,
    total: open ? loaded.total : placed?.total ?? 0,
    orderStatus: placed?.status ?? null,
    members: members.map((m) => ({ name: m.name, items: m.items.map(({ name, quantity }) => ({ name, quantity })) })),
    me: me && { name: me.name, diet: me.diet, allergens: me.allergens, items: mine?.items ?? [], share: mine?.share ?? 0 },
    menu,
  };
}

/** Adds a friend and returns the secret for their cookie. */
export async function joinGroup(db: Db, groupId: string, input: z.infer<typeof memberInput>, now = new Date()): Promise<string> {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const [g] = await tx.select().from(groupCart).where(eq(groupCart.id, groupId)).for("update");
    if (!g || !isOpen(g, now)) throw closed();
    const [n] = await tx.select({ n: count() }).from(groupMember).where(eq(groupMember.groupId, groupId));
    if (n!.n >= MAX_MEMBERS) throw new DomainError("GROUP_FULL", `This group already has ${MAX_MEMBERS} people.`, "Ask the host to add your dish.");
    const secret = randomBytes(24).toString("base64url");
    await tx.insert(groupMember).values({ id: randomUUID(), groupId, secretHash: hash(secret), ...input });
    return secret;
  });
}

/** Sets how many of a dish this friend wants. Zero removes it. Other people's portions are untouched. */
export async function setGroupItem(db: Db, groupId: string, secret: string | null, input: { dishId: string; quantity: number }, now = new Date()): Promise<void> {
  if (!Number.isInteger(input.quantity) || input.quantity < 0 || input.quantity > MAX_PER_DISH) {
    throw new DomainError("QUANTITY_INVALID", `Choose from 0 to ${MAX_PER_DISH}.`, "Pick a smaller number.");
  }
  await db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const { group } = await findGroup(tx, groupId);
    // Same lock as every cart change and checkout, so an addition lands before the order or not at all.
    await lockCart(tx, group.hostUserId);
    const [g] = await tx.select().from(groupCart).where(eq(groupCart.id, groupId));
    if (!g || !isOpen(g, now)) throw closed();
    const me = await findMember(tx, groupId, secret);
    if (!me) throw new DomainError("UNAUTHENTICATED", "Join the group first.", "Enter your name and what you can eat.");

    const loaded = await loadCart(tx, g.hostUserId);
    const place = loaded.rows[0]?.restaurant;
    const [wanted] = await tx.select().from(dish).where(eq(dish.id, input.dishId));
    if (!place || wanted?.restaurantId !== place.id) {
      throw new DomainError("DISH_NOT_FOUND", "That dish is not from this group's restaurant.", "Pick a dish from the menu shown.");
    }
    const inCart = quantities(loaded).get(input.dishId) ?? 0;
    const where = and(eq(groupItem.memberId, me.id), eq(groupItem.dishId, input.dishId));
    const [before] = await tx.select().from(groupItem).where(where);
    const change = input.quantity - Math.min(before?.quantity ?? 0, inCart);
    if (change > 0) await addToCart(tx, g.hostUserId, { dishId: input.dishId, quantity: change, diet: me.diet, excludeAllergens: me.allergens });
    if (change < 0) await updateCartItem(tx, g.hostUserId, { dishId: input.dishId, quantity: inCart + change });
    if (input.quantity === 0) await tx.delete(groupItem).where(where);
    else await tx.insert(groupItem).values({ memberId: me.id, ...input }).onConflictDoUpdate({ target: [groupItem.memberId, groupItem.dishId], set: { quantity: input.quantity } });
  });
}
