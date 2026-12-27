import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gt, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { groupCart, order, orderConfirmation, orderEvent, orderItem, restaurant } from "../db/schema";
import {
  addToCart, assertAllOrderable, assertWithinLimit, byRestaurant, cartHash, emptyCart, loadCart, lockCart, toCartView, type CartView, type LoadedCart, type RequestLimits,
} from "./cart";
import { tighten, type Constraints } from "./constraints";
import { DomainError } from "./errors";
import { requireProfile, type Profile } from "./profile";
import { arrivesAt, canCancel, timeline, type OrderStatus } from "./simulator";

export const HIGH_VALUE_LIMIT = 2000;
export const CONFIRMATION_TTL_MS = 10 * 60 * 1000;

const newId = (prefix: string) => `${prefix}_${randomBytes(16).toString("base64url")}`;
const simulatorSpeed = () => Number(process.env.SIMULATOR_SPEED) || 1;

export type Preview = CartView & {
  confirmationId: string; expiresAt: Date; deliveryAddress: string; needsSecondConfirmation: boolean;
};
export type OrderView = {
  orderId: string; status: OrderStatus; restaurant: string; total: number; etaMinutes: number;
  deliveryAddress: string; placedAt: Date; arrivesAt: Date; canCancel: boolean;
  items: { dishId: string; name: string; quantity: number; unitPrice: number }[];
  timeline: { status: OrderStatus; at: Date }[];
};
/** A group order from several restaurants becomes one order for each. The first is the main one. */
export type Placed = OrderView & { alsoPlaced?: OrderView[] };

function assertCartOrderable(loaded: LoadedCart, p: Profile, c: Constraints) {
  if (loaded.rows.length === 0) {
    throw new DomainError("CART_EMPTY", "The cart is empty.", "Add a dish with add_to_cart first.");
  }
  assertAllOrderable(loaded, p, c);
}

async function issueConfirmation(tx: Db, userId: string, hash: string, total: number, stage: number, now: Date) {
  const row = { id: newId("cnf"), userId, cartHash: hash, total, stage, expiresAt: new Date(now.getTime() + CONFIRMATION_TTL_MS) };
  await tx.insert(orderConfirmation).values(row);
  return row;
}

/** Checks the whole cart again and issues the id that place_order requires. */
export async function previewOrder(db: Db, userId: string, limits: RequestLimits = {}, now = new Date()): Promise<Preview> {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const p = await requireProfile(tx, userId);
    await lockCart(tx, userId);
    const loaded = await loadCart(tx, userId);
    assertCartOrderable(loaded, p, tighten(p, { diet: limits.diet, allergens: limits.excludeAllergens }));
    assertWithinLimit(loaded.total, limits.maxTotal);
    const issued = await issueConfirmation(tx, userId, cartHash(loaded, p), loaded.total, 1, now);
    return {
      ...toCartView(loaded, p), confirmationId: issued.id, expiresAt: issued.expiresAt,
      deliveryAddress: p.addressLine, needsSecondConfirmation: loaded.total > HIGH_VALUE_LIMIT,
    };
  });
}

/**
 * The only way an order is created. The confirmation must exist, belong to this
 * user, be unexpired and unused, and match the cart exactly as it was previewed.
 * One yes covers the whole cart: all of its orders are created together, or none.
 */
export async function placeOrder(db: Db, userId: string, confirmationId: string, now = new Date()): Promise<Placed> {
  const result = await db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const p = await requireProfile(tx, userId);
    await lockCart(tx, userId); // two simultaneous calls run one after the other
    const [conf] = await tx.select().from(orderConfirmation)
      .where(and(eq(orderConfirmation.id, confirmationId), eq(orderConfirmation.userId, userId)));
    const again = "Call preview_order, show the user the result, and wait for their yes.";
    if (!conf) throw new DomainError("CONFIRMATION_NOT_FOUND", "That confirmation id is not valid.", again);
    if (conf.consumedAt) {
      throw new DomainError("CONFIRMATION_USED", "That confirmation id was already used.",
        "Do not retry. Check the existing order with track_order.");
    }
    if (conf.expiresAt <= now) throw new DomainError("CONFIRMATION_EXPIRED", "That confirmation id has expired.", again);

    const loaded = await loadCart(tx, userId);
    if (cartHash(loaded, p) !== conf.cartHash) {
      throw new DomainError("CONFIRMATION_STALE", "The cart, a price or the address changed after the preview.", again);
    }
    assertCartOrderable(loaded, p, p); // the profile or restaurant may have changed since

    const consumed = await tx.update(orderConfirmation).set({ consumedAt: now })
      .where(and(eq(orderConfirmation.id, conf.id), isNull(orderConfirmation.consumedAt), gt(orderConfirmation.expiresAt, now)))
      .returning({ id: orderConfirmation.id });
    if (consumed.length !== 1) throw new DomainError("CONFIRMATION_USED", "That confirmation id was already used.", again);

    if (loaded.total > HIGH_VALUE_LIMIT && conf.stage === 1) {
      // Returned, not thrown, so the transaction commits the new confirmation.
      return { secondStep: await issueConfirmation(tx, userId, conf.cartHash, loaded.total, 2, now) };
    }

    const orderIds: string[] = [];
    for (const [i, part] of byRestaurant(loaded, p).entries()) {
      const orderId = newId("ord");
      // An order needs a confirmation of its own, so the others get numbered copies that are already used up.
      const confirmationId = i === 0 ? conf.id : `${conf.id}~${i + 1}`;
      if (i > 0) await tx.insert(orderConfirmation).values({ ...conf, id: confirmationId, total: part.total, consumedAt: now });
      await tx.insert(order).values({
        id: orderId, userId, restaurantId: part.place.id, confirmationId,
        total: part.total, etaMinutes: part.etaMinutes, addressLine: p.addressLine, placedAt: now,
      });
      await tx.insert(orderItem).values(part.rows.map((r) => ({
        orderId, dishId: r.dish.id, name: r.dish.name, unitPrice: r.dish.price, quantity: r.item.quantity,
      })));
      await tx.insert(orderEvent).values({ orderId, status: "PLACED", at: now });
      orderIds.push(orderId);
    }
    // Closed first, so who chose what is kept for the friends' page.
    await tx.update(groupCart).set({ closedAt: now, orderId: orderIds[0]! }).where(and(eq(groupCart.hostUserId, userId), isNull(groupCart.closedAt)));
    await emptyCart(tx, userId);
    return { orderIds };
  });

  if (result.secondStep) {
    throw new DomainError("HIGH_VALUE_CONFIRMATION_REQUIRED",
      `No order was placed. ₹${result.secondStep.total} is above ₹${HIGH_VALUE_LIMIT}, so the user must confirm a second time.`,
      "Ask the user again, stating the total. Only after a new yes, call place_order with the new confirmation_id.",
      { confirmationId: result.secondStep.id, total: result.secondStep.total, expiresAt: result.secondStep.expiresAt.toISOString() });
  }
  const [first, ...others] = await Promise.all(result.orderIds.map((id) => trackOrder(db, userId, id, now)));
  return others.length > 0 ? { ...first!, alsoPlaced: others } : first!;
}

/** An order and the others placed with the same yes, in the order they were made. */
export async function trackTogether(db: Db, userId: string, orderId: string, now = new Date()): Promise<OrderView[]> {
  const [main] = await db.select({ confirmationId: order.confirmationId }).from(order).where(and(eq(order.id, orderId), eq(order.userId, userId)));
  const base = main?.confirmationId.split("~")[0] ?? "";
  const rows = await db.select({ id: order.id }).from(order)
    .where(and(eq(order.userId, userId), sql`split_part(${order.confirmationId}, '~', 1) = ${base}`))
    .orderBy(asc(order.restaurantId));
  return Promise.all(rows.map((r) => trackOrder(db, userId, r.id, now)));
}

/** Advances the simulator to `now` under a row lock and returns the status. */
async function advance(tx: Db, userId: string, orderId: string, now: Date) {
  const [row] = await tx.select().from(order).where(and(eq(order.id, orderId), eq(order.userId, userId))).for("update");
  if (!row) {
    throw new DomainError("ORDER_NOT_FOUND", "This user has no order with that id.", "Check the order id from place_order.");
  }
  if (row.status === "CANCELLED" || row.status === "DELIVERED") return row;
  const reached = timeline(row.placedAt, now, simulatorSpeed());
  const status = reached.at(-1)!.status;
  if (status !== row.status) {
    await tx.insert(orderEvent).values(reached.map((e) => ({ orderId, status: e.status, at: e.at }))).onConflictDoNothing();
    await tx.update(order).set({ status }).where(eq(order.id, orderId));
  }
  return { ...row, status };
}

async function readOrder(tx: Db, row: typeof order.$inferSelect): Promise<OrderView> {
  const [place] = await tx.select({ name: restaurant.name }).from(restaurant).where(eq(restaurant.id, row.restaurantId));
  const items = await tx.select().from(orderItem).where(eq(orderItem.orderId, row.id)).orderBy(asc(orderItem.dishId));
  const events = await tx.select().from(orderEvent).where(eq(orderEvent.orderId, row.id)).orderBy(asc(orderEvent.at));
  return {
    orderId: row.id, status: row.status, restaurant: place!.name, total: row.total, etaMinutes: row.etaMinutes,
    deliveryAddress: row.addressLine, placedAt: row.placedAt, arrivesAt: arrivesAt(row.placedAt, simulatorSpeed()), canCancel: canCancel(row.status),
    items: items.map((i) => ({ dishId: i.dishId, name: i.name, quantity: i.quantity, unitPrice: i.unitPrice })),
    timeline: events.map((e) => ({ status: e.status, at: e.at })),
  };
}

export async function trackOrder(db: Db, userId: string, orderId: string, now = new Date()): Promise<OrderView> {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    return readOrder(tx, await advance(tx, userId, orderId, now));
  });
}

export async function cancelOrder(db: Db, userId: string, orderId: string, now = new Date()): Promise<OrderView> {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const row = await advance(tx, userId, orderId, now);
    if (!canCancel(row.status)) {
      throw new DomainError("CANCEL_NOT_ALLOWED", row.status === "CANCELLED" ? "This order is already cancelled." : `This order is ${row.status.replaceAll("_", " ").toLowerCase()} and can no longer be cancelled.`,
        "Tell the user. Orders can be cancelled only before the kitchen starts preparing them.");
    }
    await tx.insert(orderEvent).values({ orderId, status: "CANCELLED", at: now });
    await tx.update(order).set({ status: "CANCELLED" }).where(eq(order.id, orderId));
    return readOrder(tx, { ...row, status: "CANCELLED" });
  });
}

/**
 * Puts a past order back in the cart, through the same checks as any other dish. What can no longer be
 * ordered is left out and named. Nothing changes if nothing can be ordered.
 */
export async function reorder(db: Db, userId: string, orderId: string, replaceCart: boolean): Promise<{ cart: CartView; skipped: string[] }> {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const [row] = await tx.select({ id: order.id }).from(order).where(and(eq(order.id, orderId), eq(order.userId, userId)));
    if (!row) throw new DomainError("ORDER_NOT_FOUND", "This user has no order with that id.", "Check the order id.");
    await lockCart(tx, userId);
    if ((await loadCart(tx, userId)).rows.length > 0) {
      if (!replaceCart) throw new DomainError("CART_RESTAURANT_CONFLICT", "The cart already has dishes in it.", "Ask the user whether to replace the cart, then retry with replaceCart true.");
      await emptyCart(tx, userId);
    }
    const skipped: string[] = [];
    let result: CartView | null = null;
    let refusal: DomainError | null = null;
    for (const i of await tx.select().from(orderItem).where(eq(orderItem.orderId, orderId)).orderBy(asc(orderItem.dishId))) {
      try {
        result = await addToCart(tx, userId, { dishId: i.dishId, quantity: i.quantity });
      } catch (e) {
        if (!(e instanceof DomainError)) throw e;
        refusal = e;
        skipped.push(i.name);
      }
    }
    if (!result) throw refusal!;
    return { cart: result, skipped };
  });
}

export async function listOrders(db: Db, userId: string, limit = 20) {
  return db.select({ orderId: order.id, restaurant: restaurant.name, total: order.total, placedAt: order.placedAt })
    .from(order).innerJoin(restaurant, eq(order.restaurantId, restaurant.id))
    .where(eq(order.userId, userId)).orderBy(desc(order.placedAt)).limit(limit);
}
