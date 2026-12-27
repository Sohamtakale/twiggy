import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { cart, cartItem, dish, groupCart, groupItem, groupMember, restaurant } from "../db/schema";
import { tighten, unverifiableAllergens, violations, type Constraints, type Diet } from "./constraints";
import { DomainError } from "./errors";
import { etaMinutes } from "./geo";
import { requireProfile, type Profile } from "./profile";

export const MAX_QUANTITY = 50;

/** Limits stated for this request only. They can tighten the profile, never relax it. */
export type RequestLimits = { diet?: Diet; excludeAllergens?: string[]; maxTotal?: number };

export type CartView = {
  /** Null when the cart is empty, or when a group order mixes several restaurants. */
  restaurant: { id: string; name: string } | null;
  /** Every restaurant in the cart. Each one becomes its own order. */
  restaurants: { id: string; name: string; total: number; etaMinutes: number }[];
  items: { dishId: string; name: string; restaurantId: string; quantity: number; unitPrice: number; lineTotal: number }[];
  total: number;
  etaMinutes: number | null;
  budget: number | null;
  overBudget: boolean;
  warnings: string[];
};

type DishRow = typeof dish.$inferSelect;
type RestaurantRow = typeof restaurant.$inferSelect;

/** Throws unless this dish can be delivered to `p` right now and suits `c`, the rules of whoever eats it. */
export function assertOrderable(d: DishRow, r: RestaurantRow, p: Profile, c: Constraints, chosenBy?: string) {
  if (r.city !== p.city) {
    throw new DomainError("OUT_OF_DELIVERY_AREA", `${r.name} is in ${r.city} and cannot deliver to ${p.city}.`,
      "Use search_restaurants, which only returns places that deliver to the user.");
  }
  if (!r.isOpen) {
    throw new DomainError("RESTAURANT_CLOSED", `${r.name} is closed and cannot take orders.`,
      "Offer a similar dish from an open restaurant.");
  }
  const found = violations(d, c);
  if (found.length > 0) {
    const allergen = found.some((v) => v.code === "ALLERGEN");
    throw new DomainError(allergen ? "ALLERGEN_BLOCKED" : "DIET_BLOCKED", `${found.map((v) => v.message).join(". ")}.${chosenBy ? ` ${chosenBy} chose it.` : ""}`,
      "This cannot be overridden. Tell the user why and offer a safe alternative.", { dishId: d.id });
  }
}

export async function loadCart(db: Db, userId: string) {
  const rows = await db
    .select({ item: cartItem, dish, restaurant })
    .from(cartItem)
    .innerJoin(dish, eq(cartItem.dishId, dish.id))
    .innerJoin(restaurant, eq(dish.restaurantId, restaurant.id))
    .where(eq(cartItem.userId, userId))
    .orderBy(asc(dish.id));
  // Portions friends chose in a group order. Those have to suit the friend, not this user.
  const friends = await db
    .select({ dishId: groupItem.dishId, quantity: groupItem.quantity, name: groupMember.name, diet: groupMember.diet, allergens: groupMember.allergens })
    .from(groupItem)
    .innerJoin(groupMember, eq(groupItem.memberId, groupMember.id))
    .innerJoin(groupCart, eq(groupMember.groupId, groupCart.id))
    .where(and(eq(groupCart.hostUserId, userId), isNull(groupCart.closedAt)))
    .orderBy(asc(groupMember.name), asc(groupMember.id));
  return { rows, friends, total: rows.reduce((sum, r) => sum + r.dish.price * r.item.quantity, 0) };
}

/** Checks every portion in the cart against the rules of the person it is for. What no friend chose is the user's own. */
export function assertAllOrderable(loaded: LoadedCart, p: Profile, own: Constraints) {
  for (const { dish: d, restaurant: r, item } of loaded.rows) {
    let left = item.quantity;
    for (const f of loaded.friends.filter((x) => x.dishId === d.id)) {
      if (left > 0) assertOrderable(d, r, p, f, f.name);
      left -= f.quantity;
    }
    if (left > 0) assertOrderable(d, r, p, own);
  }
}

export type LoadedCart = Awaited<ReturnType<typeof loadCart>>;

/** Changes whenever anything the user agreed to changes: items, prices or address. */
export function cartHash(loaded: LoadedCart, p: Profile): string {
  const lines = loaded.rows.map((r) => [r.dish.id, r.item.quantity, r.dish.price]);
  return createHash("sha256").update(JSON.stringify([lines, p.addressLine, p.lat, p.lng])).digest("hex");
}

/** The cart's rows, restaurant by restaurant. More than one only in a group order. */
export function byRestaurant(loaded: LoadedCart, p: Profile) {
  return [...new Map(loaded.rows.map((r) => [r.restaurant.id, r.restaurant])).values()].map((place) => {
    const rows = loaded.rows.filter((r) => r.restaurant.id === place.id);
    return {
      place, rows, total: rows.reduce((n, r) => n + r.dish.price * r.item.quantity, 0),
      etaMinutes: etaMinutes(rows.map((r) => r.dish.prepMinutes), place, p),
    };
  });
}

export function toCartView(loaded: LoadedCart, p: Profile): CartView {
  const parts = byRestaurant(loaded, p);
  const only = parts.length === 1 ? parts[0]!.place : null;
  const unverified = unverifiableAllergens(p.allergens);
  const overBudget = p.budget !== null && loaded.total > p.budget;
  const warnings: string[] = [];
  if (overBudget) warnings.push(`Total ₹${loaded.total} is over the usual budget of ₹${p.budget}.`);
  const others = loaded.rows.filter((r) => loaded.friends.some((f) => f.dishId === r.dish.id) && violations(r.dish, p).length > 0);
  if (others.length > 0) warnings.push(`Not for you: ${others.map((r) => r.dish.name).join(", ")}. A friend chose this, and it breaks your own food rules.`);
  if (loaded.rows.length > 0 && unverified.length > 0) {
    warnings.push(`Restaurants do not label ${unverified.join(", ")}, so these dishes are not verified free of it.`);
  }
  return {
    restaurant: only && { id: only.id, name: only.name },
    restaurants: parts.map((x) => ({ id: x.place.id, name: x.place.name, total: x.total, etaMinutes: x.etaMinutes })),
    items: loaded.rows.map((r) => ({
      dishId: r.dish.id, name: r.dish.name, restaurantId: r.restaurant.id, quantity: r.item.quantity,
      unitPrice: r.dish.price, lineTotal: r.dish.price * r.item.quantity,
    })),
    total: loaded.total,
    etaMinutes: parts.length ? Math.max(...parts.map((x) => x.etaMinutes)) : null,
    budget: p.budget,
    overBudget,
    warnings,
  };
}

export async function viewCart(db: Db, userId: string): Promise<CartView> {
  const p = await requireProfile(db, userId);
  return toCartView(await loadCart(db, userId), p);
}

function assertQuantity(quantity: number, min: number) {
  if (!Number.isInteger(quantity) || quantity < min || quantity > MAX_QUANTITY) {
    throw new DomainError("QUANTITY_INVALID", `Quantity must be a whole number from ${min} to ${MAX_QUANTITY}.`,
      "Ask the user for a valid quantity.");
  }
}

export function assertWithinLimit(total: number, maxTotal: number | undefined) {
  if (maxTotal !== undefined && total > maxTotal) {
    throw new DomainError("BUDGET_EXCEEDED", `The total would be ₹${total}, above the limit of ₹${maxTotal} for this order.`,
      "Pick something cheaper, or tell the user nothing fits their limit.", { total, maxTotal });
  }
}

/** Locks the user's cart row, so changes and checkouts for one user never interleave. */
export async function lockCart(tx: Db, userId: string) {
  await tx.insert(cart).values({ userId }).onConflictDoNothing();
  const [row] = await tx.select().from(cart).where(eq(cart.userId, userId)).for("update");
  return row!;
}

/** The host's group order, unless its link was closed. An expired one still says whose dishes are in the cart. */
export async function currentGroup(db: Db, userId: string) {
  const [g] = await db.select().from(groupCart).where(and(eq(groupCart.hostUserId, userId), isNull(groupCart.closedAt)));
  return g ?? null;
}

/** Writes one line of the cart. Zero removes the dish, and any friend's claim to it. The caller holds the lock and has checked the rules. */
export async function writeLine(tx: Db, userId: string, dishId: string, quantity: number) {
  if (quantity > 0) {
    await tx.insert(cartItem).values({ userId, dishId, quantity }).onConflictDoUpdate({ target: [cartItem.userId, cartItem.dishId], set: { quantity } });
  } else {
    await tx.delete(cartItem).where(and(eq(cartItem.userId, userId), eq(cartItem.dishId, dishId)));
    await dropClaims(tx, userId, dishId);
  }
  await tx.update(cart).set({ updatedAt: new Date() }).where(eq(cart.userId, userId));
}

async function dropClaims(tx: Db, userId: string, dishId?: string) {
  const members = tx.select({ id: groupMember.id }).from(groupMember).innerJoin(groupCart, eq(groupMember.groupId, groupCart.id))
    .where(and(eq(groupCart.hostUserId, userId), isNull(groupCart.closedAt)));
  await tx.delete(groupItem).where(and(inArray(groupItem.memberId, members), dishId ? eq(groupItem.dishId, dishId) : undefined));
}

export async function emptyCart(tx: Db, userId: string) {
  await tx.delete(cartItem).where(eq(cartItem.userId, userId));
  await dropClaims(tx, userId);
  await tx.update(cart).set({ updatedAt: new Date() }).where(eq(cart.userId, userId));
}

export async function addToCart(
  db: Db, userId: string,
  input: { dishId: string; quantity: number; replaceCart?: boolean } & RequestLimits,
): Promise<CartView> {
  assertQuantity(input.quantity, 1);
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const p = await requireProfile(tx, userId);
    const [found] = await tx.select({ dish, restaurant }).from(dish)
      .innerJoin(restaurant, eq(dish.restaurantId, restaurant.id)).where(eq(dish.id, input.dishId));
    if (!found) {
      throw new DomainError("DISH_NOT_FOUND", `There is no dish with id ${input.dishId}.`,
        "Use dish ids returned by search_restaurants or get_menu.");
    }
    assertOrderable(found.dish, found.restaurant, p, tighten(p, { diet: input.diet, allergens: input.excludeAllergens }));

    await lockCart(tx, userId);
    const before = await loadCart(tx, userId);
    const elsewhere = before.rows.length > 0 && !before.rows.some((r) => r.restaurant.id === found.restaurant.id);
    // A group order may mix restaurants. Anyone else has one restaurant per cart.
    const group = elsewhere ? await currentGroup(tx, userId) : null;
    if (elsewhere && !(group && group.expiresAt > new Date())) {
      if (!input.replaceCart) {
        throw new DomainError("CART_RESTAURANT_CONFLICT", "The cart already has items from another restaurant.",
          "Ask the user whether to replace the cart, then retry with replace_cart set to true.");
      }
      await emptyCart(tx, userId);
    }
    const quantity = (before.rows.find((r) => r.dish.id === input.dishId)?.item.quantity ?? 0) + input.quantity;
    assertQuantity(quantity, 1);
    await writeLine(tx, userId, input.dishId, quantity);

    const loaded = await loadCart(tx, userId);
    assertWithinLimit(loaded.total, input.maxTotal); // throwing here rolls the change back
    return toCartView(loaded, p);
  });
}

/** Sets an exact quantity. Zero removes the dish. */
export async function updateCartItem(
  db: Db, userId: string, input: { dishId: string; quantity: number } & RequestLimits,
): Promise<CartView> {
  assertQuantity(input.quantity, 0);
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const p = await requireProfile(tx, userId);
    await lockCart(tx, userId);
    const before = await loadCart(tx, userId);
    const line = before.rows.find((r) => r.dish.id === input.dishId);
    if (!line) {
      throw new DomainError("NOT_IN_CART", `Dish ${input.dishId} is not in the cart.`, "Call view_cart to see what is.");
    }
    // Friends' portions were checked against their own rules. Anything beyond those is for this user.
    const forFriends = before.friends.filter((f) => f.dishId === input.dishId).reduce((n, f) => n + f.quantity, 0);
    if (input.quantity > forFriends) {
      assertOrderable(line.dish, line.restaurant, p, tighten(p, { diet: input.diet, allergens: input.excludeAllergens }));
    }
    await writeLine(tx, userId, input.dishId, input.quantity);
    const loaded = await loadCart(tx, userId);
    if (input.quantity > line.item.quantity) assertWithinLimit(loaded.total, input.maxTotal);
    return toCartView(loaded, p);
  });
}
