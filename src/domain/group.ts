/**
 * Group orders. Friends open a link, say what they can eat, and add dishes from any restaurant to the host's cart.
 * Each dish must suit the person it is for, and only the host can place the order.
 * There is one cart, the host's. `group_item` records who asked for what.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, asc, count, eq, inArray, isNull, like } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { dish, groupCart, groupItem, groupMember, restaurant, user } from "../db/schema";
import { assertOrderable, assertWithinLimit, currentGroup, loadCart, lockCart, MAX_QUANTITY, toCartView, writeLine, type CartView, type LoadedCart, type RequestLimits } from "./cart";
import { normalizeAllergens, tighten, violations } from "./constraints";
import { DomainError } from "./errors";
import { trackTogether } from "./orders";
import { profileInput, requireProfile } from "./profile";
import { getMenu, searchRestaurants, type SearchInput } from "./search";

const GROUP_TTL_MS = 3 * 60 * 60 * 1000;
const MAX_MEMBERS = 15;
const MAX_PER_DISH = 10;
const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");

export const memberInput = profileInput.pick({ diet: true, allergens: true }).extend({ name: z.string().trim().min(1).max(30) });

/** `seat` is the id of a name the host already added. */
export const joinInput = memberInput.extend({ seat: z.uuid().optional() });
/** What the host knows about someone they invite. The friend can add to it when they join, not take away. */
export const invited = z.array(memberInput).max(MAX_MEMBERS);

/** Stands in for the secret of a friend who was named but has not opened the link. No secret hashes to it. */
export const unclaimed = () => `unclaimed:${randomUUID()}`;
const hasJoined = (m: { secretHash: string }) => !m.secretHash.startsWith("unclaimed:");

const closed = () => new DomainError("GROUP_CLOSED", "This group order is closed.", "Ask the host for a new link.");

/** Creates the host's link, with a seat for each person named, or returns the link already open. */
export async function openGroup(db: Db, hostId: string, people: z.infer<typeof invited> = [], now = new Date()): Promise<{ id: string }> {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    await requireProfile(tx, hostId);
    await lockCart(tx, hostId); // two taps on the button give one link
    const open = await currentGroup(tx, hostId);
    if (open && open.expiresAt > now) return { id: open.id };
    if (open) await closeGroup(tx, hostId, now);
    const id = randomBytes(12).toString("base64url");
    await tx.insert(groupCart).values({ id, hostUserId: hostId, expiresAt: new Date(now.getTime() + GROUP_TTL_MS) });
    if (people.length > 0) await tx.insert(groupMember).values(people.map((p) => ({ id: randomUUID(), groupId: id, secretHash: unclaimed(), ...p })));
    return { id };
  });
}

/**
 * Stops new additions. The dishes stay and become the host's own, so the ones that break the host's rules
 * are taken out: without the group, nothing says they are for someone else.
 */
export async function closeGroup(db: Db, hostId: string, now = new Date()): Promise<void> {
  await db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    await lockCart(tx, hostId);
    if (!await currentGroup(tx, hostId)) return;
    const host = await requireProfile(tx, hostId);
    for (const r of (await loadCart(tx, hostId)).rows) {
      if (violations(r.dish, host).length > 0) await writeLine(tx, hostId, r.dish.id, 0);
    }
    await tx.update(groupCart).set({ closedAt: now }).where(and(eq(groupCart.hostUserId, hostId), isNull(groupCart.closedAt)));
  });
}

type Line = { dishId: string; name: string; restaurant: string; quantity: number; unitPrice: number };
const billOf = (loaded: LoadedCart): Line[] => loaded.rows.map((r) => ({ dishId: r.dish.id, name: r.dish.name, restaurant: r.restaurant.name, quantity: r.item.quantity, unitPrice: r.dish.price }));
const cost = (items: Line[]) => items.reduce((n, i) => n + i.quantity * i.unitPrice, 0);

/**
 * Who ordered what, and what it costs them. Each portion on the bill is given to one person only, so the
 * shares always add up to the total. What no friend asked for is the host's.
 */
async function shareOut(db: Db, groupId: string, bill: Line[]) {
  const left = new Map(bill.map((b) => [b.dishId, b.quantity]));
  const members = await db.select().from(groupMember).where(eq(groupMember.groupId, groupId)).orderBy(asc(groupMember.name), asc(groupMember.id));
  const asked = members.length === 0 ? [] : await db.select().from(groupItem)
    .where(inArray(groupItem.memberId, members.map((m) => m.id))).orderBy(asc(groupItem.dishId));
  const friends = members.map((m) => {
    const items = asked.filter((i) => i.memberId === m.id).flatMap((i) => {
      const line = bill.find((b) => b.dishId === i.dishId);
      const quantity = Math.min(i.quantity, left.get(i.dishId) ?? 0);
      left.set(i.dishId, (left.get(i.dishId) ?? 0) - quantity);
      return line && quantity > 0 ? [{ ...line, quantity }] : [];
    });
    return { id: m.id, name: m.name, joined: hasJoined(m), items, share: cost(items) };
  });
  const rest = bill.map((b) => ({ ...b, quantity: left.get(b.dishId)! })).filter((b) => b.quantity > 0);
  return { friends, host: { items: rest, share: cost(rest) } };
}

async function openGroupOf(db: Db, hostId: string, now: Date) {
  const g = await currentGroup(db, hostId);
  return g && g.expiresAt > now ? g : null;
}

export async function hostGroup(db: Db, hostId: string, now = new Date()) {
  const g = await openGroupOf(db, hostId, now);
  if (!g) return null;
  const { friends, host } = await shareOut(db, g.id, billOf(await loadCart(db, hostId)));
  return { id: g.id, members: friends, hostItems: host.items, hostShare: host.share };
}

export const isHosting = async (db: Db, hostId: string) => (await openGroupOf(db, hostId, new Date())) !== null;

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
const joinFirst = () => new DomainError("UNAUTHENTICATED", "Join the group first.", "Enter your name and what you can eat.");

/** What a friend sees. Never includes the host's address, budget, diet or allergies. */
export async function viewGroup(db: Db, groupId: string, secret: string | null, known: string[] = [], now = new Date()) {
  const { group: g, host } = await findGroup(db, groupId);
  const open = isOpen(g, now);
  const [me, loaded] = await Promise.all([findMember(db, groupId, secret), loadCart(db, g.hostUserId)]);
  const orders = g.orderId ? await trackTogether(db, g.hostUserId, g.orderId, now) : [];
  const bill = orders.length > 0 ? orders.flatMap((o) => o.items.map((i) => ({ ...i, restaurant: o.restaurant }))) : open ? billOf(loaded) : [];
  const shares = me ? await shareOut(db, groupId, bill) : null;
  const waiting = me || !open ? [] : await db.select({ id: groupMember.id, name: groupMember.name }).from(groupMember)
    .where(and(eq(groupMember.groupId, groupId), like(groupMember.secretHash, "unclaimed:%"))).orderBy(asc(groupMember.name));
  const mine = shares?.friends.find((m) => m.id === me?.id);
  const here = me || known.length === 0 ? [] : await db.select({ id: groupMember.id, name: groupMember.name }).from(groupMember)
    .where(and(eq(groupMember.groupId, groupId), inArray(groupMember.secretHash, known.map(hash)))).orderBy(asc(groupMember.name));
  const hostName = host === "Guest" ? "Your friend" : host;
  return {
    status: g.orderId ? "ordered" as const : open ? "open" as const : "closed" as const,
    host: hostName,
    total: cost(bill),
    /** One for each restaurant, once the host has ordered. */
    orders: orders.map((o) => ({ restaurant: o.restaurant, status: o.status })),
    /** People the host named who have not opened the link yet. Names only: what they eat is not shown to others. */
    waiting,
    /** Friends who already joined from this browser, to continue as. */
    here,
    /** Everyone's dishes, for people who have joined. The host comes first. */
    people: shares ? [
      { key: "host", name: hostName, role: "host" as const, joined: true, items: shares.host.items, share: shares.host.share },
      ...shares.friends.map((m) => ({ key: m.id, name: m.name, role: m.id === me!.id ? "you" as const : "friend" as const, joined: m.joined, items: m.items, share: m.share })),
    ] : [],
    me: me && { id: me.id, name: me.name, diet: me.diet, allergens: me.allergens, items: mine?.items ?? [], share: mine?.share ?? 0 },
  };
}

/** Adds a friend, or gives them the seat the host kept for them, and returns the secret for their cookie. */
export async function joinGroup(db: Db, groupId: string, input: z.infer<typeof joinInput>, now = new Date()): Promise<string> {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const { group } = await findGroup(tx, groupId);
    await lockCart(tx, group.hostUserId); // the lock every change to this group takes
    const [g] = await tx.select().from(groupCart).where(eq(groupCart.id, groupId));
    if (!g || !isOpen(g, now)) throw closed();
    if (input.seat) return takeSeat(tx, g, input.seat, input);
    const [n] = await tx.select({ n: count() }).from(groupMember).where(eq(groupMember.groupId, groupId));
    if (n!.n >= MAX_MEMBERS) throw new DomainError("GROUP_FULL", `This group already has ${MAX_MEMBERS} people.`, "Ask the host to add your dish.");
    const secret = randomBytes(24).toString("base64url");
    await tx.insert(groupMember).values({ id: randomUUID(), groupId, secretHash: hash(secret), name: input.name, diet: input.diet, allergens: input.allergens });
    return secret;
  });
}

/** The host's notes about this person and their own answer both apply. A dish chosen for them that breaks either is taken out. */
async function takeSeat(tx: Db, g: typeof groupCart.$inferSelect, seat: string, input: z.infer<typeof memberInput>): Promise<string> {
  const [kept] = await tx.select().from(groupMember).where(and(eq(groupMember.id, seat), eq(groupMember.groupId, g.id)));
  if (!kept || hasJoined(kept)) throw new DomainError("INVALID_INPUT", "Someone has already joined with that name.", "Pick another name.");
  const secret = randomBytes(24).toString("base64url");
  const rules = tighten(kept, input);
  await tx.update(groupMember).set({ ...rules, secretHash: hash(secret) }).where(eq(groupMember.id, seat));
  const { rows } = await loadCart(tx, g.hostUserId);
  for (const i of await tx.select().from(groupItem).where(eq(groupItem.memberId, seat))) {
    const line = rows.find((r) => r.dish.id === i.dishId);
    if (!line || violations(line.dish, rules).length === 0) continue;
    await tx.delete(groupItem).where(and(eq(groupItem.memberId, seat), eq(groupItem.dishId, i.dishId)));
    await writeLine(tx, g.hostUserId, i.dishId, Math.max(0, line.item.quantity - i.quantity));
  }
  return secret;
}

type Member = typeof groupMember.$inferSelect;

/**
 * The one way a friend's portions change. The dish must suit the friend, from any open restaurant that delivers to
 * the host. Other people's portions are untouched, and `maxTotal` limits this friend's share, not the whole cart.
 */
async function changePortion(
  db: Db, groupId: string, who: (tx: Db) => Promise<Member | null>, dishId: string,
  next: (before: number) => number, limits: RequestLimits = {}, now = new Date(),
): Promise<void> {
  await db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const { group } = await findGroup(tx, groupId);
    // Same lock as every cart change and checkout, so an addition lands before the order or not at all.
    await lockCart(tx, group.hostUserId);
    const [g] = await tx.select().from(groupCart).where(eq(groupCart.id, groupId));
    if (!g || !isOpen(g, now)) throw closed();
    const me = await who(tx);
    if (!me) throw joinFirst();

    const [loaded, host] = [await loadCart(tx, g.hostUserId), await requireProfile(tx, g.hostUserId)];
    const [wanted] = await tx.select({ dish, restaurant }).from(dish).innerJoin(restaurant, eq(dish.restaurantId, restaurant.id)).where(eq(dish.id, dishId));
    if (!wanted) throw new DomainError("DISH_NOT_FOUND", "There is no such dish.", "Pick a dish from the menu shown.");
    const inCart = loaded.rows.find((r) => r.dish.id === dishId)?.item.quantity ?? 0;
    const where = and(eq(groupItem.memberId, me.id), eq(groupItem.dishId, dishId));
    const [saved] = await tx.select().from(groupItem).where(where);
    const before = Math.min(saved?.quantity ?? 0, inCart);
    const quantity = next(before);
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_PER_DISH) {
      throw new DomainError("QUANTITY_INVALID", `Choose from 0 to ${MAX_PER_DISH}.`, "Pick a smaller number.");
    }
    if (quantity > 0) assertOrderable(wanted.dish, wanted.restaurant, host, tighten(me, { diet: limits.diet, allergens: limits.excludeAllergens }));
    const change = quantity - before;
    if (inCart + change > MAX_QUANTITY) throw new DomainError("QUANTITY_INVALID", `The group already has ${inCart} of these, and ${MAX_QUANTITY} is the most.`, "Pick a smaller number.");
    if (change !== 0) await writeLine(tx, g.hostUserId, dishId, inCart + change);
    if (quantity === 0) await tx.delete(groupItem).where(where);
    else await tx.insert(groupItem).values({ memberId: me.id, dishId, quantity }).onConflictDoUpdate({ target: [groupItem.memberId, groupItem.dishId], set: { quantity } });
    if (change > 0 && limits.maxTotal !== undefined) {
      const { friends } = await shareOut(tx, groupId, billOf(await loadCart(tx, g.hostUserId)));
      assertWithinLimit(friends.find((f) => f.id === me.id)!.share, limits.maxTotal); // throwing here rolls the change back
    }
  });
}

/** Sets how many of a dish this friend wants. Zero removes it. */
export const setGroupItem = (db: Db, groupId: string, secret: string | null, input: { dishId: string; quantity: number } & RequestLimits, now?: Date) =>
  changePortion(db, groupId, (tx) => findMember(tx, groupId, secret), input.dishId, () => input.quantity, input, now);

/** Adds to what this friend already has. */
export const addGroupItem = (db: Db, groupId: string, secret: string | null, input: { dishId: string; quantity: number } & RequestLimits) =>
  changePortion(db, groupId, (tx) => findMember(tx, groupId, secret), input.dishId, (before) => before + input.quantity, input);

/** Lets the host take a friend's dish out. */
export async function removeFriendsItem(db: Db, hostId: string, input: { memberId: string; dishId: string }): Promise<void> {
  const g = await openGroupOf(db, hostId, new Date());
  if (!g) throw closed();
  const member = async (tx: Db) => (await tx.select().from(groupMember).where(and(eq(groupMember.id, input.memberId), eq(groupMember.groupId, g.id))))[0] ?? null;
  await changePortion(db, g.id, member, input.dishId, () => 0);
}

/** The friend behind a cookie, and the host they order with. Refuses closed groups. */
export async function requireMember(db: Db, groupId: string, secret: string | null, now = new Date()) {
  const { group: g } = await findGroup(db, groupId);
  if (!isOpen(g, now)) throw closed();
  const me = await findMember(db, groupId, secret);
  if (!me) throw joinFirst();
  const [host, loaded] = await Promise.all([requireProfile(db, g.hostUserId), loadCart(db, g.hostUserId)]);
  return { me, host, loaded };
}

/** An allergy a friend mentions in chat is kept, so the menus apply it too. It can only be added to. */
export async function addMemberAllergens(db: Db, groupId: string, secret: string | null, allergens: string[]): Promise<void> {
  const { me } = await requireMember(db, groupId, secret);
  await db.update(groupMember).set({ allergens: normalizeAllergens([...me.allergens, ...allergens]) }).where(eq(groupMember.id, me.id));
}

/** This friend's own dishes, in the same shape as a cart. */
export async function memberCart(db: Db, groupId: string, secret: string | null): Promise<CartView> {
  const { me, host, loaded } = await requireMember(db, groupId, secret);
  const mine = (await shareOut(db, groupId, billOf(loaded))).friends.find((f) => f.id === me.id)!;
  const rows = loaded.rows.flatMap((r) => {
    const own = mine.items.find((i) => i.dishId === r.dish.id);
    return own ? [{ ...r, item: { ...r.item, quantity: own.quantity } }] : [];
  });
  return toCartView({ rows, friends: [], total: mine.share }, { ...host, diet: me.diet, allergens: me.allergens, budget: null });
}

/** Search for one friend: their own rules, delivered to the host. */
export async function memberSearch(db: Db, groupId: string, secret: string | null, input: SearchInput) {
  const { me, host } = await requireMember(db, groupId, secret);
  return searchRestaurants(db, host.userId, input, me);
}

/** Any restaurant's menu, marked for one friend. */
export async function memberMenu(db: Db, groupId: string, secret: string | null, restaurantId: string) {
  const { me, host } = await requireMember(db, groupId, secret);
  return getMenu(db, host.userId, restaurantId, me);
}
