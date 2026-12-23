import { z } from "zod";
import { DIETS } from "../domain/constraints";

const flag = z.enum(["true", "false"]).transform((v) => v === "true");
const number = z.coerce.number();

/** Query string of GET /api/restaurants. */
export const searchQuery = z.object({
  query: z.string().max(200).optional(), cuisine: z.string().max(40).optional(), diet: z.enum(DIETS).optional(),
  vegOnly: flag.optional(), includeClosed: flag.optional(),
  excludeAllergens: z.string().transform((v) => v.split(",")).optional(),
  maxPrice: number.positive().optional(), minRating: number.min(0).max(5).optional(),
  maxEtaMinutes: number.positive().optional(), minSpice: number.min(0).max(5).optional(), maxSpice: number.min(0).max(5).optional(),
  sortBy: z.enum(["relevance", "rating", "price", "eta"]).optional(), limit: number.int().min(1).max(50).optional(),
});

export const limitsBody = z.object({
  diet: z.enum(DIETS).optional(), excludeAllergens: z.array(z.string()).optional(), maxTotal: z.number().positive().optional(),
});
export const addBody = limitsBody.extend({
  dishId: z.string(), quantity: z.number().int().default(1), replaceCart: z.boolean().optional(),
});
export const updateBody = limitsBody.extend({ dishId: z.string(), quantity: z.number().int() });
export const placeBody = z.object({ confirmationId: z.string() });
export const tokenBody = z.object({ label: z.string().trim().min(1).max(60).default("MCP client") });
