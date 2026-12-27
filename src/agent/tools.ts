/** Genie's connection to Twiggy: a real MCP client session, plus the limits added to every call. */
import { randomUUID } from "node:crypto";
import { createMCPClient } from "@ai-sdk/mcp";
import type { Db } from "../db/client";
import { DIETS, type Diet } from "../domain/constraints";
import type { Guest } from "../mcp/group-server";
import { serveGroupMcp, serveMcp } from "../mcp/handler";
import type { GenieEvent, Limits } from "./types";

export type ToolError = { code: string; message: string; next_step?: string; confirmation_id?: string; total?: number; max_total?: number };
export type ToolOutcome<T = any> = { ok: true; data: T } | { ok: false; error: ToolError };
type Args = Record<string, unknown>;

/**
 * Adds what the user said to the arguments, whatever the model wrote.
 * Every merge picks the stricter value, so it can never loosen a limit.
 */
export function withLimits(tool: string, args: Args, limits: Limits): Args {
  const out = { ...args };
  const min = (a: unknown, b: number | undefined) => {
    const values = [a, b].filter((v): v is number => typeof v === "number" && v > 0);
    return values.length ? Math.min(...values) : undefined;
  };
  if (["search_restaurants", "add_to_cart", "update_cart_item", "preview_order"].includes(tool)) {
    const given = Array.isArray(args.exclude_allergens) ? args.exclude_allergens.map(String) : [];
    const allergens = [...new Set([...given, ...limits.allergens])];
    if (allergens.length) out.exclude_allergens = allergens;
    const order: Diet[] = ["nonveg", "eggetarian", "veg", "jain"];
    const diets = [args.diet, limits.diet].filter((d): d is Diet => DIETS.includes(d as Diet));
    if (diets.length) out.diet = diets.sort((a, b) => order.indexOf(b) - order.indexOf(a))[0];
    if (tool === "search_restaurants") {
      out.max_price = min(args.max_price, limits.maxTotal);
      out.max_eta_minutes = min(args.max_eta_minutes, limits.maxEtaMinutes);
    } else {
      out.max_total = min(args.max_total, limits.maxTotal);
    }
  }
  if (tool === "plan_party") out.max_total = min(args.max_total, limits.maxTotal);
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

const LABELS: Record<string, (a: Args) => string> = {
  search_restaurants: (a) => `Searching${a.query ? ` for "${a.query}"` : a.cuisine ? ` ${a.cuisine}` : " dishes"}${a.max_price ? ` under ₹${a.max_price}` : ""}`,
  get_menu: () => "Reading the menu",
  add_to_cart: (a) => `Adding ${a.quantity ?? 1} to cart`,
  update_cart_item: (a) => (a.quantity === 0 ? "Removing a dish" : `Changing quantity to ${a.quantity}`),
  view_cart: () => "Checking the cart",
  preview_order: () => "Preparing the order summary",
  place_order: () => "Placing the order",
  track_order: () => "Checking the order",
  cancel_order: () => "Cancelling the order",
  plan_party: (a) => `Finding one place for ${Array.isArray(a.people) ? a.people.length : "all"} people`,
  get_preferences: () => "Loading your preferences",
};

function summarise(tool: string, d: any): string {
  if (tool === "search_restaurants") return `${d.total_dishes} dishes at ${d.total_restaurants} restaurants${d.hidden_for_safety ? `, ${d.hidden_for_safety} hidden for your safety` : ""}`;
  if (tool === "plan_party") return d.possible ? `${d.restaurant.name}, ₹${d.total} for ${d.people.length}` : d.problem;
  if (tool === "get_menu") return `${d.dishes.filter((x: any) => x.orderable).length} of ${d.dishes.length} dishes suit you`;
  if (tool === "place_order" || tool === "track_order" || tool === "cancel_order") return d.status.replaceAll("_", " ").toLowerCase();
  if (typeof d.total === "number") return `₹${d.total}`;
  return "done";
}

/** With `guest`, the tools are those of a friend in a group order, who can choose dishes but not order. */
export async function connectTools(db: Db, userId: string, emit: (e: GenieEvent) => void, guest?: Guest) {
  // The MCP protocol runs in full, but inside this process: same tools, same schemas, no network hop.
  const client = await createMCPClient({
    transport: { type: "http", url: "http://genie.internal/mcp", fetch: (url, init) => (guest ? serveGroupMcp(db, guest, new Request(url, init)) : serveMcp(db, userId, new Request(url, init))) },
  });

  async function call<T = any>(name: string, args: Args = {}, options: { quiet?: boolean } = {}): Promise<ToolOutcome<T>> {
    const id = randomUUID();
    const label = LABELS[name]?.(args) ?? name;
    const started = Date.now();
    const show = (e: { status: "running" | "ok" | "blocked"; result?: string; ms?: number }) => {
      if (!options.quiet) emit({ type: "tool", id, name, label, ...e });
    };
    show({ status: "running" });
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { type: string; text?: string }[] | undefined)?.find((c) => c.type === "text")?.text ?? "{}";
    let body: any;
    try { body = JSON.parse(text); } catch { body = { error: { code: "BAD_ARGUMENTS", message: text.slice(0, 300) } }; }
    const ms = Date.now() - started;
    if (result.isError) {
      const error: ToolError = body.error ?? { code: "INTERNAL", message: "The tool failed." };
      show({ status: "blocked", result: error.message, ms });
      return { ok: false, error };
    }
    show({ status: "ok", result: summarise(name, body), ms });
    return { ok: true, data: body };
  }

  return { call, definitions: async () => (await client.listTools()).tools, close: () => client.close() };
}

export type Tools = Awaited<ReturnType<typeof connectTools>>;
