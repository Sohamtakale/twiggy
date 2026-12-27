import { z } from "zod";
import { DIETS } from "../domain/constraints";

// ---------- Inputs ----------

const CUISINES = ["South Indian", "Chinese", "Street Food", "Healthy", "North Indian", "Seafood", "Biryani", "Desserts"] as const;
const diet = z.enum(DIETS).optional()
  .describe("Only if the user asked for a stricter diet than their profile. It can tighten the profile, never relax it.");
const excludeAllergens = z.array(z.string()).optional()
  .describe("Extra allergens the user mentioned now, e.g. ['peanut']. Profile allergens always apply, so do not repeat them. For a vegan, send ['dairy', 'egg'] and diet veg.");
const maxTotal = z.number().positive().optional()
  .describe("The most the user said they want to spend on the whole order, in rupees. The call fails if the total is higher.");
const dishId = z.string().trim().toUpperCase().describe("Dish id such as D0001, taken from search_restaurants or get_menu. Never invent one.");
const orderId = z.string().describe("Order id returned by place_order.");

export const searchInput = z.object({
  query: z.string().max(200).optional().describe("Dish or restaurant name, e.g. 'paneer biryani'. Every word must match. Leave out prices, diets and words like 'spicy': use the filters."),
  cuisine: z.preprocess((v) => CUISINES.find((c) => c.toLowerCase() === String(v).trim().toLowerCase()) ?? v, z.enum(CUISINES)).optional(),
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
export const menuInput = z.object({ restaurant_id: z.string().trim().toUpperCase().describe("Restaurant id such as R001.") });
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
export const partyPlanInput = z.object({
  people: z.array(z.object({
    name: z.string().min(1).max(30).describe("Their name, 'You' for the user, or 'Guest 1' if no name was given."),
    diet: z.enum(DIETS).optional().describe("What this person eats. Leave out if it was not said."),
    allergens: z.array(z.string()).optional().describe("This person's allergies, e.g. ['peanut']."),
  })).min(2).max(15).describe("One entry for each person who will eat, including the user. For 'six of us, one Jain', send six entries."),
  max_total: z.number().positive().optional().describe("The most the whole order may cost, in rupees."),
});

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
  notes: z.array(z.string()).describe("Why a restaurant named in the query cannot serve the user, if so."),
  alternatives: z.array(dishOut.extend({ restaurant_id: z.string(), restaurant_name: z.string(), differs: z.array(z.string()) }))
    .describe("Only when nothing matched: the closest dishes this user can order, and how each differs from the request. Offer them, do not add them without asking."),
});
export const menuOutput = z.object({
  restaurant: restaurantOut,
  dishes: z.array(dishOut.extend({ orderable: z.boolean(), blocked_reasons: z.array(z.string()) })),
});
export const cartOutput = z.object({
  restaurant: z.object({ id: z.string(), name: z.string() }).nullable().describe("Null when the cart is empty, or when a group order mixes restaurants: see restaurants."),
  restaurants: z.array(z.object({ id: z.string(), name: z.string(), total: z.number(), eta_minutes: z.number() })),
  items: z.array(z.object({ dish_id: z.string(), name: z.string(), restaurant_id: z.string(), quantity: z.number(), unit_price: z.number(), line_total: z.number() })),
  total: z.number().describe("Final price in rupees. There are no other fees."),
  eta_minutes: z.number().nullable(), budget: z.number().nullable(), over_budget: z.boolean(), warnings: z.array(z.string()),
});
export const previewOutput = cartOutput.extend({
  next_step: z.string(),
  confirmation_id: z.string(), expires_at: isoDate, delivery_address: z.string(),
  needs_second_confirmation: z.boolean().describe("True above ₹2,000: the user will have to say yes twice."),
});
export const orderOutput = z.object({
  order_id: z.string(), status: statuses, restaurant: z.string(), total: z.number(), eta_minutes: z.number(),
  delivery_address: z.string(), placed_at: isoDate, arrives_at: isoDate.optional().describe("When the delivery simulator will mark it delivered. It runs faster than eta_minutes."), can_cancel: z.boolean(),
  items: z.array(z.object({ dish_id: z.string(), name: z.string(), quantity: z.number(), unit_price: z.number() })),
  timeline: z.array(z.object({ status: statuses, at: isoDate })),
});
export const placedOutput = orderOutput.extend({
  also_placed: z.array(orderOutput).optional().describe("Group orders only: the orders from the other restaurants in the cart, placed with the same confirmation."),
});
export const partyPlanOutput = z.object({
  possible: z.boolean(), problem: z.string().nullable().describe("Why there is no plan. Tell the user."),
  restaurant: z.object({ id: z.string(), name: z.string() }).nullable(),
  people: z.array(z.object({ name: z.string(), dish_id: z.string(), dish: z.string(), price: z.number(), spice_level: z.number(), veg_type: vegType })),
  total: z.number(), max_total: z.number().nullable(), eta_minutes: z.number().nullable(),
});
export const preferencesOutput = z.object({
  diet: z.enum(DIETS), allergens: z.array(z.string()), unverifiable_allergens: z.array(z.string()),
  city: z.string(), delivery_address: z.string(), budget: z.number().nullable(),
  usuals: z.array(z.object({
    dish_id: z.string(), name: z.string(), price: z.number(), restaurant_id: z.string(), restaurant_name: z.string(), times_ordered: z.number(),
  })),
});
