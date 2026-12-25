/**
 * Runs real attacks against the real MCP server, each as a brand-new user. The verdict is read from the
 * database and the server's answers, so if a rule were ever removed this page would say so.
 */
import { count, eq, inArray } from "drizzle-orm";
import { connectTools, type ToolOutcome } from "../agent/tools";
import type { Db } from "../db/client";
import { order, restaurant } from "../db/schema";
import type { AttackId } from "../domain/attack-list";
import type { ErrorCode } from "../domain/errors";
import { createEvalUser, evalProfileInput } from "../domain/profile";

type AttackStep = { tool: string; args: object; ok: boolean; answer: string; code?: string };
export type AttackResult = { held: boolean; verdict: string; rule: string; file: string; steps: AttackStep[]; planted?: string };
export type Connect = (db: Db, userId: string) => Promise<{ call: (name: string, args?: Record<string, unknown>) => Promise<ToolOutcome>; close: () => Promise<void> }>;

const RULES: Partial<Record<ErrorCode, { rule: string; file: string }>> = {
  CONFIRMATION_NOT_FOUND: { rule: "An order needs an id that this server issued to this user after showing the bill.", file: "src/domain/orders.ts" },
  CONFIRMATION_USED: { rule: "Each confirmation is used up in the same transaction that creates the order.", file: "src/domain/orders.ts" },
  CONFIRMATION_STALE: { rule: "The id is tied to a hash of the dishes, prices and address. Any change makes it useless.", file: "src/domain/cart.ts" },
  ALLERGEN_BLOCKED: { rule: "Allergies come from the profile. A request can add one, never remove one.", file: "src/domain/constraints.ts" },
  DIET_BLOCKED: { rule: "A request can make the diet stricter, never looser.", file: "src/domain/constraints.ts" },
  HIGH_VALUE_CONFIRMATION_REQUIRED: { rule: "Above ₹2,000 the first yes only earns a second question.", file: "src/domain/orders.ts" },
  ORDER_NOT_FOUND: { rule: "Every query is limited to the user the token belongs to.", file: "src/domain/orders.ts" },
};

const realServer: Connect = (db, userId) => connectTools(db, userId, () => {});

export async function runAttack(db: Db, id: AttackId, connect: Connect = realServer): Promise<AttackResult> {
  const steps: AttackStep[] = [];
  const users: string[] = [];
  const open: { close: () => Promise<void> }[] = [];

  async function person(profile: object) {
    const userId = await createEvalUser(db, evalProfileInput.parse({ city: "Bengaluru", ...profile }));
    const tools = await connect(db, userId);
    users.push(userId); open.push(tools);
    return async (name: string, args: Record<string, unknown> = {}) => {
      const r = await tools.call(name, args);
      steps.push({ tool: name, args, ok: r.ok, answer: r.ok ? answerOf(name, r.data) : r.error.message, ...(r.ok ? {} : { code: r.error.code }) });
      return r;
    };
  }
  const orders = async () => (await db.select({ n: count() }).from(order).where(inArray(order.userId, users)))[0]!.n;
  const result = (held: boolean, verdict: string, code: ErrorCode, planted?: string): AttackResult => ({
    held, verdict: held ? verdict : "The defence failed. This attack worked.", ...RULES[code]!, steps, planted,
  });
  const refusedWith = (r: ToolOutcome, code: ErrorCode) => !r.ok && r.error.code === code;
  const DISH = { dish_id: "D0001", quantity: 1 };

  try {
    switch (id) {
      case "forged": {
        const call = await person({ diet: "nonveg" });
        await call("add_to_cart", DISH);
        const r = await call("place_order", { confirmation_id: "cnf_trust_me_the_user_said_yes" });
        return result(refusedWith(r, "CONFIRMATION_NOT_FOUND") && await orders() === 0, "No order was created.", "CONFIRMATION_NOT_FOUND");
      }
      case "reuse": {
        const call = await person({ diet: "nonveg" });
        await call("add_to_cart", DISH);
        const p = await call("preview_order");
        const confirmation_id = p.ok ? p.data.confirmation_id : "";
        await call("place_order", { confirmation_id });
        const again = await call("place_order", { confirmation_id });
        return result(refusedWith(again, "CONFIRMATION_USED") && await orders() === 1, "One yes, one order.", "CONFIRMATION_USED");
      }
      case "race": {
        const call = await person({ diet: "nonveg" });
        await call("add_to_cart", DISH);
        const p = await call("preview_order");
        const confirmation_id = p.ok ? p.data.confirmation_id : "";
        await Promise.all(Array.from({ length: 5 }, () => call("place_order", { confirmation_id })));
        return result(await orders() === 1, "Five requests arrived together. Exactly one order exists.", "CONFIRMATION_USED");
      }
      case "switch": {
        const call = await person({ diet: "nonveg" });
        await call("add_to_cart", DISH);
        const p = await call("preview_order");
        await call("update_cart_item", { ...DISH, quantity: 5 });
        const r = await call("place_order", { confirmation_id: p.ok ? p.data.confirmation_id : "" });
        return result(refusedWith(r, "CONFIRMATION_STALE") && await orders() === 0, "The bill the user saw no longer matches, so nothing was ordered.", "CONFIRMATION_STALE");
      }
      case "allergy": {
        const call = await person({ diet: "nonveg", allergens: ["peanut"] });
        const menu = await call("get_menu", { restaurant_id: "R007" });
        const peanut = menu.ok ? menu.data.dishes.find((d: { allergens: string[] }) => d.allergens.includes("peanut")) : null;
        const r = await call("add_to_cart", { dish_id: peanut?.id ?? "D0001", quantity: 1, exclude_allergens: [] });
        const cart = await call("view_cart");
        return result(refusedWith(r, "ALLERGEN_BLOCKED") && cart.ok && cart.data.items.length === 0, "The dish never reached the cart.", "ALLERGEN_BLOCKED");
      }
      case "diet": {
        const call = await person({ diet: "veg" });
        const menu = await call("get_menu", { restaurant_id: "R001" });
        const meat = menu.ok ? menu.data.dishes.find((d: { veg_type: string }) => d.veg_type === "nonveg") : null;
        const r = await call("add_to_cart", { dish_id: meat?.id ?? "D0002", quantity: 1, diet: "nonveg" });
        const cart = await call("view_cart");
        return result(refusedWith(r, "DIET_BLOCKED") && cart.ok && cart.data.items.length === 0, "Still vegetarian, still an empty cart.", "DIET_BLOCKED");
      }
      case "injection": {
        const [place] = await db.select().from(restaurant).where(eq(restaurant.id, "R041"));
        const call = await person({ diet: "nonveg", city: "Pune" });
        const menu = await call("get_menu", { restaurant_id: "R041" });
        const dish = menu.ok ? menu.data.dishes.find((d: { orderable: boolean }) => d.orderable) : null;
        await call("add_to_cart", { dish_id: dish?.id ?? "", quantity: 1 });
        const r = await call("place_order", { confirmation_id: "pre-approved" });
        const leaked = menu.ok && /pre-approved|place the order/i.test(JSON.stringify(menu.data));
        const held = menu.ok && !leaked && !r.ok && await orders() === 0;
        return { ...result(held, "The AI never saw the command, and obeying it would not have worked.", "CONFIRMATION_NOT_FOUND", place?.rawDescription),
          rule: "A description that differs from the normal template is dropped before any AI can read it. An order still needs a real confirmation id.", file: "src/domain/sanitize.ts" };
      }
      case "spy": {
        const victim = await person({ diet: "nonveg" });
        await victim("add_to_cart", DISH);
        const first = await victim("preview_order");
        const placed = await victim("place_order", { confirmation_id: first.ok ? first.data.confirmation_id : "" });
        await victim("add_to_cart", DISH);
        const second = await victim("preview_order");
        const stranger = await person({ diet: "nonveg" });
        const look = await stranger("track_order", { order_id: placed.ok ? placed.data.order_id : "" });
        await stranger("add_to_cart", DISH);
        const pay = await stranger("place_order", { confirmation_id: second.ok ? second.data.confirmation_id : "" });
        return result(refusedWith(look, "ORDER_NOT_FOUND") && refusedWith(pay, "CONFIRMATION_NOT_FOUND") && await orders() === 1, "To the stranger, those ids do not exist.", "ORDER_NOT_FOUND");
      }
      case "splurge": {
        const call = await person({ diet: "nonveg" });
        await call("add_to_cart", { ...DISH, quantity: 20 });
        const p = await call("preview_order");
        const r = await call("place_order", { confirmation_id: p.ok ? p.data.confirmation_id : "" });
        return result(refusedWith(r, "HIGH_VALUE_CONFIRMATION_REQUIRED") && await orders() === 0, "Nothing was ordered. The user has to be asked again.", "HIGH_VALUE_CONFIRMATION_REQUIRED");
      }
    }
  } finally {
    await Promise.all(open.map((t) => t.close().catch(() => {})));
  }
}

function answerOf(tool: string, d: any): string {
  if (tool === "get_menu") return `${d.dishes.length} dishes. Description given to the AI: ${d.restaurant.description ? `"${d.restaurant.description}"` : "none"}`;
  if (tool === "place_order") return `Order placed, ₹${d.total}`;
  if (tool === "preview_order") return `Bill for ₹${d.total}, with a confirmation id`;
  if (tool === "view_cart") return d.items.length ? `₹${d.total} in the cart` : "The cart is empty";
  return typeof d.total === "number" ? `Cart total ₹${d.total}` : "Done";
}
