import { z } from "zod";
import { DIETS } from "../domain/constraints";
import { invited } from "../domain/group";

const flag = z.enum(["true", "false"]).transform((v) => v === "true");
const number = z.coerce.number();

/** Query string of GET /api/restaurants. A misspelled filter is an error, because ignoring it would show dishes over the limit. */
export const searchQuery = z.strictObject({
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
export const groupItemBody = z.object({ dishId: z.string().max(12), quantity: z.number().int() });
export const groupBody = z.object({ people: invited.default([]) });
export const friendsItemBody = z.object({ memberId: z.uuid(), dishId: z.string().max(12) });
export const againBody = z.object({ replaceCart: z.boolean().default(false) });
export const placeBody = z.object({ confirmationId: z.string() });
export const tokenBody = z.object({ label: z.string().trim().min(1).max(60).default("MCP client") });
const messageInput = z.object({ kind: z.literal("message"), text: z.string().trim().min(1).max(500) });
const addInput = z.object({ kind: z.literal("add"), dishId: z.string().max(12) });
/** A friend in a group order can talk and pick dishes. There is no way to send a confirmation. */
export const groupChatBody = z.object({ input: z.discriminatedUnion("kind", [messageInput, addInput]) });
export const chatBody = z.object({
  threadId: z.uuid().optional(),
  input: z.discriminatedUnion("kind", [
    messageInput, addInput,
    z.object({ kind: z.literal("confirm"), confirmationId: z.string().max(60) }),
    z.object({ kind: z.literal("checkout") }),
  ]),
});
