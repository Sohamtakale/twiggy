import { createHash } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { cart, cartItem, dish, restaurant } from "../db/schema";
import { tighten, unverifiableAllergens, violations, type Constraints, type Diet } from "./constraints";
import { DomainError } from "./errors";
import { etaMinutes } from "./geo";
import { requireProfile, type Profile } from "./profile";

export const MAX_QUANTITY = 50;

/** Limits stated for this request only. They can tighten the profile, never relax it. */
export type RequestLimits = { diet?: Diet; excludeAllergens?: string[]; maxTotal?: number };

export type CartView = {
  restaurant: { id: string; name: string } | null;
  items: { dishId: string; name: string; quantity: number; unitPrice: number; lineTotal: number }[];
  total: number;
  etaMinutes: number | null;
  budget: number | null;
  overBudget: boolean;
  warnings: string[];
};

type DishRow = typeof dish.$inferSelect;
type RestaurantRow = typeof restaurant.$inferSelect;

/** Throws unless this user may order this dish from this restaurant right now. */
export function assertOrderable(d: DishRow, r: RestaurantRow, p: Profile, c: Constraints) {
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
    throw new DomainError(allergen ? "ALLERGEN_BLOCKED" : "DIET_BLOCKED", `${found.map((v) => v.message).join(". ")}.`,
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
  return { rows, total: rows.reduce((sum, r) => sum + r.dish.price * r.item.quantity, 0) };
}

export type LoadedCart = Awaited<ReturnType<typeof loadCart>>;

/** Changes whenever anything the user agreed to changes: items, prices or address. */
export function cartHash(loaded: LoadedCart, p: Profile): string {
  const lines = loaded.rows.map((r) => [r.dish.id, r.item.quantity, r.dish.price]);
  return createHash("sha256").update(JSON.stringify([lines, p.addressLine, p.lat, p.lng])).digest("hex");
}

export function toCartView(loaded: LoadedCart, p: Profile): CartView {
  const first = loaded.rows[0];
  const unverified = unverifiableAllergens(p.allergens);
  const overBudget = p.budget !== null && loaded.total > p.budget;
  const warnings: string[] = [];
  if (overBudget) warnings.push(`Total ₹${loaded.total} is over the usual budget of ₹${p.budget}.`);
  if (first && unverified.length > 0) {
    warnings.push(`Restaurants do not label ${unverified.join(", ")}, so these dishes are not verified free of it.`);
  }
  return {
    restaurant: first ? { id: first.restaurant.id, name: first.restaurant.name } : null,
    items: loaded.rows.map((r) => ({
      dishId: r.dish.id, name: r.dish.name, quantity: r.item.quantity,
      unitPrice: r.dish.price, lineTotal: r.dish.price * r.item.quantity,
    })),
    total: loaded.total,
    etaMinutes: first ? etaMinutes(loaded.rows.map((r) => r.dish.prepMinutes), first.restaurant, p) : null,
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

    const current = await lockCart(tx, userId);
    if (current.restaurantId && current.restaurantId !== found.restaurant.id) {
      if (!input.replaceCart) {
        throw new DomainError("CART_RESTAURANT_CONFLICT", "The cart already has items from another restaurant.",
          "Ask the user whether to replace the cart, then retry with replace_cart set to true.");
      }
      await tx.delete(cartItem).where(eq(cartItem.userId, userId));
    }
    const [existing] = await tx.select().from(cartItem)
      .where(and(eq(cartItem.userId, userId), eq(cartItem.dishId, input.dishId)));
    const quantity = (existing?.quantity ?? 0) + input.quantity;
    assertQuantity(quantity, 1);
    await tx.insert(cartItem).values({ userId, dishId: input.dishId, quantity })
      .onConflictDoUpdate({ target: [cartItem.userId, cartItem.dishId], set: { quantity } });
    await tx.update(cart).set({ restaurantId: found.restaurant.id, updatedAt: new Date() }).where(eq(cart.userId, userId));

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
    const line = (await loadCart(tx, userId)).rows.find((r) => r.dish.id === input.dishId);
    if (!line) {
      throw new DomainError("NOT_IN_CART", `Dish ${input.dishId} is not in the cart.`, "Call view_cart to see what is.");
    }
    const where = and(eq(cartItem.userId, userId), eq(cartItem.dishId, input.dishId));
    if (input.quantity === 0) {
      await tx.delete(cartItem).where(where);
    } else {
      assertOrderable(line.dish, line.restaurant, p, tighten(p, { diet: input.diet, allergens: input.excludeAllergens }));
      await tx.update(cartItem).set({ quantity: input.quantity }).where(where);
    }
    const loaded = await loadCart(tx, userId);
    if (input.quantity > line.item.quantity) assertWithinLimit(loaded.total, input.maxTotal);
    await tx.update(cart)
      .set({ updatedAt: new Date(), ...(loaded.rows.length === 0 ? { restaurantId: null } : {}) })
      .where(eq(cart.userId, userId));
    return toCartView(loaded, p);
  });
}
