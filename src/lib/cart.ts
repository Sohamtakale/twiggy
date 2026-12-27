import type { Cart } from "../agent/types";

/** The cart's dishes under the restaurant each comes from. Bills in chats saved before group orders could mix them have only one. */
export function byPlace(cart: Pick<Cart, "items" | "restaurant" | "restaurants">) {
  const places = cart.restaurants?.length ? cart.restaurants : cart.restaurant ? [{ ...cart.restaurant, total: 0, eta_minutes: 0 }] : [];
  return places.map((p) => ({ ...p, items: places.length === 1 ? cart.items : cart.items.filter((i) => i.restaurant_id === p.id) }));
}

/** "Dosa Junction 7, Curry Point 12 and Wok Box 3" */
export const listOf = (names: string[], and = "and") =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} ${and} ${names.at(-1)}`;
