import type { z } from "zod";
import type { Diet } from "../domain/constraints";
import type { Lang } from "./phrases";
import type { cartOutput, orderOutput, partyPlanOutput, placedOutput, previewOutput, searchOutput } from "../mcp/schemas";

export type Cart = z.infer<typeof cartOutput>;
export type Preview = z.infer<typeof previewOutput>;
export type OrderInfo = z.infer<typeof orderOutput>;
export type PlacedInfo = z.infer<typeof placedOutput>;
export type PartyInfo = z.infer<typeof partyPlanOutput>;
export type SearchResult = z.infer<typeof searchOutput>;

export type DishCard = {
  id: string; name: string; price: number; spice: number; eta: number; rating: number;
  vegType: "veg" | "egg" | "nonveg"; restaurant: string;
};

/** Limits the user stated in this conversation. Once an order is placed, only the allergens stay. */
export type Limits = { maxTotal?: number; allergens: string[]; diet?: Diet; maxEtaMinutes?: number };

export type ThreadState = {
  turn: number;
  limits: Limits;
  /** Dishes last shown, so "the second one" can be understood. */
  shown: DishCard[];
  /** Dishes offered as a question in the last reply, best first, and how many the user wanted. */
  offered?: { ids: string[]; quantity: number };
  /** Waiting for a yes. `turn` is when the user was shown it: only the very next message can accept it. */
  pending: { confirmationId: string; total: number; turn: number; secondStep: boolean } | null;
  activeOrderId: string | null;
  /** The other orders placed with the same yes, when a group ordered from several restaurants. */
  alsoActive?: string[];
  justAsked: boolean;
  /** An edit offered in the last reply, which a plain yes accepts. */
  offer?: string;
  /** The language the user last wrote in. */
  lang: Lang;
};

export const newState = (): ThreadState => ({
  turn: 0, limits: { allergens: [] }, shown: [], pending: null, activeOrderId: null, justAsked: false, lang: "en",
});

export type ToolEvent = { type: "tool"; id: string; name: string; label: string; status: "running" | "ok" | "blocked"; result?: string; ms?: number };

/** What the browser receives while a turn runs. */
export type GenieEvent =
  | { type: "text"; delta: string }
  | ToolEvent
  | { type: "options"; dishes: DishCard[] }
  | { type: "suggestions"; items: string[] }
  /** A plan for a group, with who it was made for. Using it sends the people again, never the dishes. */
  | { type: "party"; plan: PartyInfo; ask: { people: { name: string; diet: string; allergens: string[] }[]; maxTotal: number | null } }
  | { type: "cart"; cart: Cart }
  | { type: "preview"; preview: Preview; secondStep: boolean }
  | { type: "order"; order: OrderInfo }
  | { type: "done"; decision: string; models: string[]; llmCalls: number; inputTokens: number; outputTokens: number; ms: number };

export type TurnInput =
  | { kind: "message"; text: string }
  | { kind: "confirm"; confirmationId: string }
  | { kind: "add"; dishId: string }
  | { kind: "checkout" };
