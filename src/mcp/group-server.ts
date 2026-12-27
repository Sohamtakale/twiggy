import { McpServer } from "@modelcontextprotocol/server";
import type { Db } from "../db/client";
import { addGroupItem, memberCart, memberMenu, memberSearch, setGroupItem } from "../domain/group";
import { EDIT, limits, READ, run } from "./server";
import * as s from "./schemas";

/** A friend in a group order. The secret comes from their cookie. The host's id is only for logs and usage. */
export type Guest = { groupId: string; secret: string; hostId: string };

/**
 * The tools behind a friend's Genie. They reach only that friend's own dishes in the group cart.
 * There is no preview_order, place_order or cancel_order here, so no message can make it check out.
 */
export function createGroupServer(db: Db, { groupId, secret, hostId }: Guest): McpServer {
  const server = new McpServer({ name: "twiggy-group", version: "1.0.0" });
  const call = (tool: string, args: object, action: () => Promise<object>) => run(db, hostId, tool, args, action);
  const cart = () => memberCart(db, groupId, secret);

  server.registerTool("search_restaurants", {
    title: "Search dishes",
    description: "Find dishes this person can add to the group order. Their diet and allergens are applied automatically. If nothing matches, alternatives lists the closest real dishes: offer one of those.",
    inputSchema: s.searchInput, outputSchema: s.searchOutput, annotations: READ,
  }, (a) => call("search_restaurants", a, () => memberSearch(db, groupId, secret, {
    query: a.query, cuisine: a.cuisine, vegOnly: a.veg_only, diet: a.diet, excludeAllergens: a.exclude_allergens,
    maxPrice: a.max_price, minRating: a.min_rating, maxEtaMinutes: a.max_eta_minutes, minSpice: a.min_spice,
    maxSpice: a.max_spice, sortBy: a.sort_by, includeClosed: a.include_closed, limit: a.limit,
  })));

  server.registerTool("get_menu", {
    title: "Get a menu",
    description: "List every dish at one restaurant. Dishes with orderable=false cannot be added; blocked_reasons says why.",
    inputSchema: s.menuInput, outputSchema: s.menuOutput, annotations: READ,
  }, (a) => call("get_menu", a, () => memberMenu(db, groupId, secret, a.restaurant_id)));

  server.registerTool("add_to_cart", {
    title: "Add to the group cart",
    description: "Add a dish for this person to the group cart. It can come from any restaurant, whatever the others chose. This does not place an order.",
    inputSchema: s.addInput.omit({ replace_cart: true }), outputSchema: s.cartOutput, annotations: EDIT,
  }, (a) => call("add_to_cart", a, async () => { await addGroupItem(db, groupId, secret, { dishId: a.dish_id, quantity: a.quantity, ...limits(a) }); return cart(); }));

  server.registerTool("update_cart_item", {
    title: "Change a quantity",
    description: "Set the exact quantity of one of this person's own dishes, or remove it with 0. Use this for 'make it two' and for the old dish in a swap.",
    inputSchema: s.updateInput, outputSchema: s.cartOutput, annotations: { ...EDIT, idempotentHint: true },
  }, (a) => call("update_cart_item", a, async () => { await setGroupItem(db, groupId, secret, { dishId: a.dish_id, quantity: a.quantity, ...limits(a) }); return cart(); }));

  server.registerTool("view_cart", {
    title: "View this person's dishes",
    description: "Show this person's own dishes in the group cart, and their share of the bill.",
    inputSchema: s.noInput, outputSchema: s.cartOutput, annotations: READ,
  }, (a) => call("view_cart", a, cart));

  return server;
}
