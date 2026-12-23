import { z } from "zod";
import { DIETS } from "../domain/constraints";

// ---------- Inputs ----------

const diet = z.enum(DIETS).optional()
  .describe("Only if the user asked for a stricter diet than their profile. It can tighten the profile, never relax it.");
const excludeAllergens = z.array(z.string()).optional()
  .describe("Extra allergens the user mentioned now, e.g. ['peanut']. Profile allergens always apply, so do not repeat them.");
const maxTotal = z.number().positive().optional()
  .describe("The most the user said they want to spend on the whole order, in rupees. The call fails if the total is higher.");
const dishId = z.string().describe("Dish id such as D0001, taken from search_restaurants or get_menu. Never invent one.");
const orderId = z.string().describe("Order id returned by place_order.");

export const searchInput = z.object({
  query: z.string().max(200).optional().describe("Dish or restaurant name, e.g. 'paneer biryani'. Every word must match. Leave out prices, diets and words like 'spicy': use the filters."),
  cuisine: z.enum(["South Indian", "Chinese", "Street Food", "Healthy", "North Indian", "Seafood", "Biryani", "Desserts"]).optional(),
  veg_only: z.boolean().optional(),
  max_price: z.number().positive().optional().describe("Highest price of one dish, in rupees."),
  min_rating: z.number().min(0).max(5).optional().describe("Lowest restaurant rating."),
  max_eta_minutes: z.number().positive().optional().describe("Longest delivery time, preparation plus travel."),
  min_spice: z.number().min(0).max(5).optional().describe("0 is not spicy, 5 is hottest. Use 4 for 'spicy'."),
  max_spice: z.number().min(0).max(5).optional().describe("Use 2 for 'mild' or 'less spicy'."),
  sort_by: z.enum(["relevance", "rating", "price", "eta"]).optional(),
  include_closed: z.boolean().optional().describe("Also list closed restaurants, which cannot take orders."),
  limit: z.number().int().min(1).max(50).optional().describe("Most restaurants to return. Default 8."),
  diet, exclude_allergens: excludeAllergens,
});
export const menuInput = z.object({ restaurant_id: z.string().describe("Restaurant id such as R001.") });
export const addInput = z.object({
  dish_id: dishId,
  quantity: z.number().int().min(1).max(50).default(1).describe("How many to add on top of what is already in the cart."),
  replace_cart: z.boolean().optional().describe("Empties a cart from another restaurant first. Set it only after the user agrees."),
  max_total: maxTotal, diet, exclude_allergens: excludeAllergens,
});
export const updateInput = z.object({
  dish_id: dishId,
  quantity: z.number().int().min(0).max(50).describe("The exact new quantity. 0 removes the dish."),
  max_total: maxTotal, diet, exclude_allergens: excludeAllergens,
});
export const previewInput = z.object({ max_total: maxTotal, diet, exclude_allergens: excludeAllergens });
export const placeInput = z.object({
  confirmation_id: z.string().describe("The id from the latest preview_order. Use it only after the user has seen that preview and said yes."),
});
export const orderInput = z.object({ order_id: orderId });
export const noInput = z.object({});

// ---------- Outputs ----------

const isoDate = z.string().describe("ISO 8601 time");
const vegType = z.enum(["veg", "egg", "nonveg"]);
const statuses = z.enum(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]);

const restaurantOut = z.object({
  id: z.string(), name: z.string(), cuisine: z.string(), city: z.string(), rating: z.number(),
  is_open: z.boolean(), open_hours: z.string(), price_band: z.number(), description: z.string().nullable(),
});
const dishOut = z.object({
  id: z.string(), name: z.string(), price: z.number(), veg_type: vegType, jain_friendly: z.boolean(),
  spice_level: z.number(), allergens: z.array(z.string()), rating: z.number(), eta_minutes: z.number(),
});
export const searchOutput = z.object({
  applied_constraints: z.object({ city: z.string(), diet: z.enum(DIETS), allergens: z.array(z.string()) }),
  total_restaurants: z.number(), total_dishes: z.number(),
  hidden_for_safety: z.number().describe("Dishes that matched but break the user's diet or allergens."),
  restaurants: z.array(restaurantOut.extend({ dishes: z.array(dishOut) })),
});
export const menuOutput = z.object({
  restaurant: restaurantOut,
  dishes: z.array(dishOut.extend({ orderable: z.boolean(), blocked_reasons: z.array(z.string()) })),
});
export const cartOutput = z.object({
  restaurant: z.object({ id: z.string(), name: z.string() }).nullable(),
  items: z.array(z.object({ dish_id: z.string(), name: z.string(), quantity: z.number(), unit_price: z.number(), line_total: z.number() })),
  total: z.number().describe("Final price in rupees. There are no other fees."),
  eta_minutes: z.number().nullable(), budget: z.number().nullable(), over_budget: z.boolean(), warnings: z.array(z.string()),
});
export const previewOutput = cartOutput.extend({
  confirmation_id: z.string(), expires_at: isoDate, delivery_address: z.string(),
  needs_second_confirmation: z.boolean().describe("True above ₹2,000: the user will have to say yes twice."),
});
export const orderOutput = z.object({
  order_id: z.string(), status: statuses, restaurant: z.string(), total: z.number(), eta_minutes: z.number(),
  delivery_address: z.string(), placed_at: isoDate, can_cancel: z.boolean(),
  items: z.array(z.object({ dish_id: z.string(), name: z.string(), quantity: z.number(), unit_price: z.number() })),
  timeline: z.array(z.object({ status: statuses, at: isoDate })),
});
export const preferencesOutput = z.object({
  diet: z.enum(DIETS), allergens: z.array(z.string()), unverifiable_allergens: z.array(z.string()),
  city: z.string(), delivery_address: z.string(), budget: z.number().nullable(),
  usuals: z.array(z.object({
    dish_id: z.string(), name: z.string(), price: z.number(), restaurant_id: z.string(), restaurant_name: z.string(), times_ordered: z.number(),
  })),
});

/** camelCase domain objects to the snake_case the tools speak. Dates become ISO strings. */
export function toSnake(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(toSnake);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`), toSnake(v)]));
  }
  return value;
}
