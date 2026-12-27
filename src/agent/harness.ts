/** Runs one chat turn: decide, act through MCP tools, preview, and wait for the user. */
import { isStepCount, jsonSchema, streamText, tool, type ToolSet } from "ai";
import type { Db } from "../db/client";
import { unverifiableAllergens } from "../domain/constraints";
import { isHosting, requireMember } from "../domain/group";
import { getPreferences, type Preferences } from "../domain/profile";
import { baseName } from "../domain/search";
import { listOf } from "../lib/cart";
import type { Guest } from "../mcp/group-server";
import { basicReply } from "./basic";
import { claimIn, isGrounded, refusals, SentenceGate } from "./grounding";
import { AllModelsUnavailable, defaultChain, FailoverModel, type Candidate, type UsageRecord } from "./models";
import { phrases } from "./phrases";
import { decide } from "./policy";
import { compactCart, compactSearch, contextBlock, GUEST_PROMPT, HOST_PROMPT, SYSTEM_PROMPT } from "./prompt";
import { connectTools, withLimits, type ToolOutcome, type Tools } from "./tools";
import type { Cart, DishCard, GenieEvent, OrderInfo, PartyInfo, PlacedInfo, Preview, SearchResult, ThreadState, TurnInput } from "./types";
import { findLanguage, isBrowsing, isOnlyLooking, isPureYes, normalize, understand } from "./understand";

/** The only tools a model may call. Previewing and placing orders are done by this file alone. */
const MODEL_TOOLS = ["search_restaurants", "get_menu", "add_to_cart", "update_cart_item", "cancel_order", "plan_party"];
const MAX_STEPS = 6;

export type Turn = {
  db: Db; userId: string; input: TurnInput; state: ThreadState;
  history: { role: "user" | "assistant"; text: string }[];
  emit: (e: GenieEvent) => void;
  chain?: Candidate[]; signal?: AbortSignal;
  /** Describes the time and weather in a city, for suggestions. */
  moment?: (city: string) => Promise<string>;
  /** Set when a friend in a group order is talking. `userId` is then the host, for logs only. */
  guest?: Guest;
};
/** The tools for this turn, and whose cart they change. */
type Session = Tools & { guest: boolean; /** A group order is open: the cart may mix restaurants and is never emptied to make room. */ grouped: boolean };
export type TurnResult = { state: ThreadState; usage: UsageRecord[] };

const toCard = (d: SearchResult["alternatives"][number] | SearchResult["restaurants"][number]["dishes"][number], restaurant: string): DishCard =>
  ({ id: d.id, name: d.name, price: d.price, spice: d.spice_level, eta: d.eta_minutes, rating: d.rating, vegType: d.veg_type, restaurant });
const toCards = (r: SearchResult): DishCard[] =>
  [...r.restaurants.flatMap((x) => x.dishes.map((d) => toCard(d, x.name))), ...r.alternatives.map((d) => toCard(d, d.restaurant_name))];

/** Dishes a reply names. Those with their restaurant or price come first, then in the order they are named. */
function namedIn(text: string, dishes: DishCard[]): DishCard[] {
  const lower = text.toLowerCase();
  const at = (d: DishCard) => lower.indexOf(baseName(d.name).toLowerCase());
  const vague = (d: DishCard) => Number(!lower.includes(d.restaurant.toLowerCase()) && !lower.includes(`₹${d.price}`));
  return dishes.filter((d) => at(d) >= 0).sort((a, b) => vague(a) - vague(b) || at(a) - at(b));
}

export async function runTurn(t: Turn): Promise<TurnResult> {
  const started = Date.now();
  const usage: UsageRecord[] = [];
  const state: ThreadState = structuredClone({ ...t.state, turn: t.state.turn + 1 });
  let said = "";
  const emit = (e: GenieEvent) => { if (e.type === "text") said += e.delta; t.emit(e); };
  const say = (text: string) => emit({ type: "text", delta: `${said ? "\n\n" : ""}${text}` });

  const tools: Session = {
    ...await connectTools(t.db, t.userId, emit, t.guest), guest: t.guest !== undefined, grouped: t.guest !== undefined || await isHosting(t.db, t.userId),
  };
  let decision = "act";
  try {
    const [prefs, cartNow] = await Promise.all([
      t.guest ? guestPreferences(t.db, t.guest) : getPreferences(t.db, t.userId),
      tools.call<Cart>("view_cart", {}, { quiet: true }),
    ]);
    if (!cartNow.ok) throw new Error(cartNow.error.message);
    decision = await handle({ ...t, emit }, state, tools, prefs, cartNow.data, say, usage);
  } finally {
    await tools.close().catch(() => {});
  }
  const ok = usage.filter((u) => u.ok);
  t.emit({
    type: "done", decision, models: [...new Set(ok.map((u) => u.model))], llmCalls: ok.length, ms: Date.now() - started,
    inputTokens: ok.reduce((n, u) => n + u.inputTokens, 0), outputTokens: ok.reduce((n, u) => n + u.outputTokens, 0),
  });
  return { state, usage };
}

/** A friend has no account: only what they said when they joined, and the city the host orders in. */
async function guestPreferences(db: Db, guest: Guest): Promise<Preferences> {
  const { me, host } = await requireMember(db, guest.groupId, guest.secret);
  return { diet: me.diet, allergens: me.allergens, unverifiableAllergens: unverifiableAllergens(me.allergens), city: host.city, deliveryAddress: "", budget: null, usuals: [] };
}

async function handle(turn: Turn, state: ThreadState, tools: Session, prefs: Preferences, cart: Cart, say: (s: string) => void, usage: UsageRecord[]): Promise<string> {
  // A yes to "shall I raise the limit?" means the edit that was offered.
  const offer = state.offer;
  state.offer = undefined;
  const t = offer && turn.input.kind === "message" && isPureYes(turn.input.text) ? { ...turn, input: { kind: "message" as const, text: offer } } : turn;
  const { input, emit } = t;
  state.lang = (t === turn && input.kind === "message" && findLanguage(input.text)) || state.lang || "en";
  const p = phrases[state.lang];

  // ----- Buttons -----
  if (input.kind === "confirm") {
    if (state.pending?.confirmationId === input.confirmationId) return place(state, tools, emit, say);
    say(p.stale);
    return preview(state, tools, emit, say, cart);
  }
  if (input.kind === "checkout") return preview(state, tools, emit, say, cart);
  if (input.kind === "add") {
    // One tap on a card. Replacing another restaurant's cart needs an explicit request.
    const r = await tools.call<Cart>("add_to_cart", withLimits("add_to_cart", { dish_id: input.dishId, quantity: 1, replace_cart: cart.items.length <= 1 && !tools.grouped }, state.limits));
    if (!r.ok) { say(r.error.message); return "add"; }
    await preview(state, tools, emit, say, r.data);
    return "add";
  }

  const { offered } = state;
  state.offered = undefined;

  // ----- Messages: read hard limits first, then decide -----
  const facts = understand(input.text);
  const limitsBefore = JSON.stringify(state.limits);
  if (facts.dropBudget) delete state.limits.maxTotal;
  if (facts.maxTotal) state.limits.maxTotal = facts.maxTotal;
  if (facts.maxEtaMinutes) state.limits.maxEtaMinutes = facts.maxEtaMinutes;
  if (facts.diet) state.limits.diet = facts.diet;
  state.limits.allergens = [...new Set([...state.limits.allergens, ...facts.allergens])];

  // A new limit also applies to what is already in the cart, so the old summary no longer counts.
  let cartProblem: string | null = null;
  if (cart.items.length > 0 && JSON.stringify(state.limits) !== limitsBefore) {
    state.pending = null;
    // A friend cannot preview, so their dishes are checked one by one, by asking for the quantity they already have.
    const checks = tools.guest ? cart.items.map((i) => ["update_cart_item", { dish_id: i.dish_id, quantity: i.quantity }] as const) : [["preview_order", {}] as const];
    for (const [name, args] of checks) {
      const check = await tools.call(name, withLimits(name, args, state.limits), { quiet: true });
      if (!check.ok) { cartProblem = check.error.message; break; }
    }
  }

  const d = decide(input.text, {
    cart: cart.items.map((i) => ({ dishId: i.dish_id, name: i.name })),
    hasPendingPreview: state.pending?.turn === state.turn - 1,
    activeOrderId: state.activeOrderId,
    justAsked: state.justAsked, offered: offered?.ids, lang: state.lang,
  });
  state.justAsked = false;

  switch (d.kind) {
    case "place": return place(state, tools, emit, say);
    case "preview": return preview(state, tools, emit, say, cart);
    case "discard_preview":
      state.pending = null;
      say(p.discarded);
      return d.kind;
    case "track": {
      for (const id of [d.orderId, ...(state.alsoActive ?? [])]) {
        const r = await tools.call<OrderInfo>("track_order", { order_id: id });
        if (r.ok) { emit({ type: "order", order: r.data }); say(p.status(r.data.restaurant, r.data.status.replaceAll("_", " ").toLowerCase())); } else say(r.error.message);
      }
      return d.kind;
    }
    case "cancel": {
      for (const r of await cancelAll(state, tools, emit)) say(r.ok ? p.cancelled(r.data.restaurant) : r.error.message);
      return d.kind;
    }
    case "add_offered": {
      const dish = state.shown.find((c) => c.id === d.dishId)!;
      const r = await tools.call<Cart>("add_to_cart", withLimits("add_to_cart", { dish_id: d.dishId, quantity: facts.quantity ?? offered!.quantity, replace_cart: cart.items.length <= 1 && !tools.grouped }, state.limits));
      if (!r.ok) { say(r.error.message); return d.kind; }
      say(p.picked(dish.name, dish.price, dish.restaurant));
      await preview(state, tools, emit, say, r.data);
      return d.kind;
    }
    case "set_quantity": {
      const r = await tools.call<Cart>("update_cart_item", withLimits("update_cart_item", { dish_id: d.dishId, quantity: d.quantity }, state.limits));
      if (!r.ok) {
        const { total, max_total: max } = r.error;
        if (r.error.code !== "BUDGET_EXCEEDED" || !total || !max) { say(r.error.message); return d.kind; }
        say(p.overLimit(total, max));
        emit({ type: "suggestions", items: [p.raiseLimit(d.quantity, total)] });
        state.offer = p.raiseLimit(d.quantity, total);
        return d.kind;
      }
      await preview(state, tools, emit, say, r.data);
      return d.kind;
    }
    case "ask":
      say(d.question);
      emit({ type: "suggestions", items: d.suggestions });
      state.justAsked = true;
      return d.kind;
    case "act":
      return act(t, input.text, state, tools, prefs, cart, cartProblem, say, usage);
  }
}

const cartKey = (c: Cart) => JSON.stringify(c.items.map((i) => [i.dish_id, i.quantity]));

async function act(t: Turn, text: string, state: ThreadState, tools: Session, prefs: Preferences, before: Cart, cartProblem: string | null, say: (s: string) => void, usage: UsageRecord[]): Promise<string> {
  let cart = before;
  let found: DishCard[] = [];
  let nothingMatched = false;
  let planned = false;
  let missed = false; // some search or add in this turn failed, so the user should choose what to do
  let said = "";
  const p = phrases[state.lang];
  // Every price the user could have been told truthfully in this turn.
  const known = new Set<number>([2000, prefs.budget ?? 0, state.limits.maxTotal ?? 0, ...prefs.usuals.map((u) => u.price), ...state.shown.map((d) => d.price), ...(text.match(/\d+/g) ?? []).map(Number)]);
  const learn = (c: Cart) => { known.add(c.total); for (const i of c.items) known.add(i.unit_price).add(i.line_total); };
  learn(before);
  let cancelled = false;
  const claimedFalsely: string[] = [];
  const asked = understand(text).quantity;
  const gate = new SentenceGate((sentence) => {
    if (/^\s*total\b/i.test(sentence) && cartKey(cart) !== cartKey(before)) return false; // the summary will state it
    const claim = claimIn(sentence);
    // Only this file places orders, so a model saying it did is always wrong.
    const isTrue = !claim || (claim === "changed" ? cartKey(cart) !== cartKey(before) : claim === "cancelled" ? cancelled : false);
    if (!isTrue) claimedFalsely.push(sentence);
    const ok = isTrue && isGrounded(sentence, known, [...cart.items.map((i) => i.quantity), ...(asked ? [asked] : [])]);
    if (!ok) console.warn("Genie dropped an untrue sentence:", sentence.trim());
    return ok;
  });
  const release = (chunk: string) => {
    const clean = chunk.replace(/\s*\[?\bD\d{4}\b\]?|\*\*/g, ""); // no ids or markdown
    if (clean) { said += clean; t.emit({ type: "text", delta: clean }); }
  };
  const looking = isOnlyLooking(text);
  const mayReplace = () => !tools.grouped && (cart.items.length <= 1 || /\b(replace|new order|start over|instead|clear|naya)\b/.test(normalize(text)));

  const execute = async (name: string, raw: Record<string, unknown>): Promise<string> => {
    if (name === "cancel_order") { // models mistype long ids, so theirs is not used
      const refusal = (await cancelAll(state, tools, t.emit)).find((r) => !r.ok);
      if (refusal && !refusal.ok) { missed = true; return `Refused (${refusal.error.code}): ${refusal.error.message}`; }
      cancelled = true;
      return "Cancelled.";
    }
    const args = withLimits(name, raw, state.limits);
    if (name === "add_to_cart" && args.replace_cart && !mayReplace()) delete args.replace_cart;
    if (looking && name === "add_to_cart") return "Not added. The user only asked to see dishes. Name two or three good ones and let them choose.";
    const r: ToolOutcome = await tools.call(name, args);
    if (!r.ok) missed = true;
    if (!r.ok) return `Refused (${r.error.code}): ${r.error.message} ${r.error.next_step ?? ""}`;
    switch (name) {
      case "search_restaurants":
        nothingMatched = r.data.total_dishes === 0;
        missed ||= nothingMatched || r.data.notes.length > 0;
        found = toCards(r.data);
        for (const d of found) known.add(d.price);
        return compactSearch(r.data);
      case "add_to_cart":
      case "update_cart_item":
        cart = r.data;
        learn(cart);
        t.emit({ type: "cart", cart });
        return compactCart(cart);
      case "plan_party": {
        const plan = r.data as PartyInfo;
        if (!plan.possible) { missed = true; for (const n of plan.problem?.match(/\d+/g) ?? []) known.add(Number(n)); return `No plan. ${plan.problem}`; }
        planned = true;
        known.add(plan.total);
        for (const x of plan.people) known.add(x.price);
        const people = (args.people as { name: string; diet?: string; allergens?: string[] }[]).map((x) => ({ name: x.name, diet: x.diet ?? "nonveg", allergens: x.allergens ?? [] }));
        t.emit({ type: "party", plan, ask: { people, maxTotal: plan.max_total } });
        return `Plan shown to the user: ${plan.restaurant?.name}, ₹${plan.total}, ${plan.eta_minutes} min. ${plan.people.map((x) => `${x.name}: ${x.dish} ₹${x.price}`).join("; ")}. The user taps a button to use it.`;
      }
      case "get_menu": {
        const okay = r.data.dishes.filter((d: any) => d.orderable);
        for (const d of r.data.dishes) known.add(d.price);
        const blocked = [...new Set(r.data.dishes.flatMap((d: any) => d.blocked_reasons))].slice(0, 6);
        return `${r.data.restaurant.name}: ${okay.map((d: any) => `${d.id} ${d.name} ₹${d.price} spice ${d.spice_level} ${d.rating}★`).join("; ") || "nothing this user can order"}.${blocked.length ? ` Not allowed: ${blocked.join("; ")}.` : ""}`;
      }
      default: return JSON.stringify(r.data);
    }
  };

  const defs = (await tools.definitions()).filter((d) => MODEL_TOOLS.includes(d.name) && (d.name !== "cancel_order" || state.activeOrderId));
  const toolSet: ToolSet = Object.fromEntries(defs.map((d) => [d.name, tool({
    description: d.description, inputSchema: jsonSchema<Record<string, unknown>>(d.inputSchema as never), execute: (args) => execute(d.name, args),
  })]));

  const chain = t.chain ?? defaultChain();
  const moment = await t.moment?.(prefs.city);
  let failure: unknown;
  try {
    const result = streamText({
      model: new FailoverModel(chain, (u) => usage.push(u)),
      instructions: `${SYSTEM_PROMPT}${tools.guest ? GUEST_PROMPT : tools.grouped ? HOST_PROMPT : ""}\n\n${contextBlock(prefs, before, state, text, moment)}${cartProblem ? `\nThe cart no longer fits what the user just said: ${cartProblem} Fix the cart now: remove that dish (quantity 0) or replace it with a suitable one.` : ""}`,
      messages: [...t.history.slice(-6).map((m) => ({ role: m.role, content: m.text })), { role: "user" as const, content: text }],
      tools: toolSet, stopWhen: isStepCount(MAX_STEPS), maxRetries: 0, temperature: 0.2, maxOutputTokens: 800, abortSignal: t.signal,
      onError: () => {}, // handled below, from the stream
    });
    for await (const part of result.fullStream) {
      if (part.type === "text-delta") release(gate.push(part.text));
      else if (part.type === "text-end") release(gate.flush());
      else if (part.type === "error") failure = part.error;
    }
    release(gate.flush());
  } catch (error) {
    failure = error;
  }
  if (t.signal?.aborted) return "stopped";

  if (failure && !said && cartKey(cart) === cartKey(before)) {
    if (!(failure instanceof AllModelsUnavailable)) console.error("Genie model error", failure);
    // Every model is down or out of quota: keep working with rules alone.
    const cards = await basicReply(text, state, tools, say);
    if (cards.length) { state.shown = cards; t.emit({ type: "options", dishes: cards }); }
    return "basic";
  }

  // What the reply turned down must never be added for the user below, whatever else it says.
  const refused = refusals(`${said} ${gate.dropped.join(" ")}`);
  const turnedDown = new Set(namedIn(refused.join(" "), [...found, ...state.shown]).map((d) => d.id));

  // The model said it added a dish but never did. If it named exactly one it was shown, do it now:
  // the limits still apply, and nothing is ordered without the user's yes.
  if (claimedFalsely.length && cartKey(cart) === cartKey(before)) {
    const pick = namedIn(claimedFalsely.join(" "), [...found, ...state.shown]).find((d) => !turnedDown.has(d.id));
    if (pick && claimIn(claimedFalsely[0]!) === "changed") {
      await execute("add_to_cart", { dish_id: pick.id, quantity: asked ?? 1, replace_cart: true });
      if (cartKey(cart) !== cartKey(before)) say(p.added(pick.name, pick.price, pick.restaurant));
    }
  }

  // The user asked for food and good matches exist, but the model only listed them, or asked which one. Take its first choice, or the best match;
  // the summary still waits for a yes. A question or "show me" gets the list.
  if (cartKey(cart) === cartKey(before) && before.items.length === 0 && !missed && !planned && !cartProblem && refused.length === 0 && !isBrowsing(text)) {
    const pick = namedIn(said, found)[0] ?? (/\b(?:which|what would you|kaun\w*)\b.*\?/i.test(said) ? found[0] : undefined);
    if (pick) await execute("add_to_cart", { dish_id: pick.id, quantity: asked ?? 1 });
    if (pick && cartKey(cart) !== cartKey(before)) say(p.picked(pick.name, pick.price, pick.restaurant));
  }

  if (cartKey(cart) !== cartKey(before)) {
    state.shown = found.slice(0, 5);
    if (cart.items.length > 0) await preview(state, tools, t.emit, say, cart);
    else state.pending = null;
    return "act";
  }

  if (cartProblem) say(cartProblem);
  if (planned) { if (!said) say(p.partyReady); return "act"; } // the plan has its own card and button

  // Nothing changed: show the dishes the reply mentions, or the best matches.
  const mentioned = namedIn(said, found);
  const cards = varied(mentioned.length ? mentioned : nothingMatched || gate.dropped.length || !said ? found : []).slice(0, 5);
  if (cards.length) { state.shown = cards; t.emit({ type: "options", dishes: cards }); }
  if (gate.dropped.length && cards.length && !looking) {
    say(p.closest(cards.slice(0, 2).map((c) => `${c.name} (₹${c.price}, ${c.restaurant})`).join(` ${p.or} `)));
    state.justAsked = true;
    state.offered = { ids: cards.map((c) => c.id), quantity: asked ?? 1 };
    return "act";
  }
  if (!said) say(cards.length ? p.found : p.confused);
  state.justAsked = said.trimEnd().endsWith("?");
  if (state.justAsked && cards.length) state.offered = { ids: cards.map((c) => c.id), quantity: asked ?? 1 };
  return "act";
}

/** Different dishes first, then other sizes of the same ones. */
export function varied<D extends { name: string }>(dishes: D[]): D[] {
  const seen = new Set<string>();
  const first = dishes.filter((d) => !seen.has(baseName(d.name)) && seen.add(baseName(d.name)));
  return [...first, ...dishes.filter((d) => !first.includes(d))];
}

/** Shows the summary and asks. The only place a confirmation id is created. */
async function preview(state: ThreadState, tools: Session, emit: Turn["emit"], say: (s: string) => void, cart: Cart): Promise<string> {
  const words = phrases[state.lang];
  state.pending = null;
  if (cart.items.length === 0) { say(words.emptyCart); return "preview"; }
  if (tools.guest) { emit({ type: "cart", cart }); say(words.inGroup(cart.total)); return "group"; } // the host has the only checkout
  const r = await tools.call<Preview>("preview_order", withLimits("preview_order", {}, state.limits));
  if (!r.ok) { say(r.error.message); emit({ type: "cart", cart }); return "preview"; }
  const p = r.data;
  state.pending = { confirmationId: p.confirmation_id, total: p.total, turn: state.turn, secondStep: false };
  emit({ type: "cart", cart: p });
  emit({ type: "preview", preview: p, secondStep: false });
  const notes = [p.over_budget && words.overBudget(p.budget!), p.needs_second_confirmation && words.highValue].filter(Boolean);
  say(`${notes.length ? `${notes.join(" ")} ` : ""}${words.summary(p.total, p.eta_minutes)}`);
  return "preview";
}

/** Cancels the current order, with the others placed by the same yes. One that is refused stays current. */
async function cancelAll(state: ThreadState, tools: Session, emit: Turn["emit"]): Promise<ToolOutcome<OrderInfo>[]> {
  const ids = [state.activeOrderId, ...(state.alsoActive ?? [])].filter((id): id is string => id !== null);
  const results: ToolOutcome<OrderInfo>[] = [];
  const left: string[] = [];
  for (const id of ids) {
    const r = await tools.call<OrderInfo>("cancel_order", { order_id: id });
    if (r.ok) emit({ type: "order", order: r.data }); else left.push(id);
    results.push(r);
  }
  Object.assign(state, { activeOrderId: left[0] ?? null, alsoActive: left.slice(1) });
  return results;
}

/** Reached only from a Confirm button or a plain yes to a summary shown in an earlier turn. */
async function place(state: ThreadState, tools: Session, emit: Turn["emit"], say: (s: string) => void): Promise<string> {
  const words = phrases[state.lang];
  const pending = state.pending!;
  state.pending = null;
  const r = await tools.call<PlacedInfo>("place_order", { confirmation_id: pending.confirmationId });
  if (r.ok) {
    const { also_placed: others = [], ...first } = r.data;
    const orders = [first, ...others];
    // Budget and time were for this order. Allergies are not.
    Object.assign(state, { limits: { allergens: state.limits.allergens }, shown: [], activeOrderId: first.order_id, alsoActive: others.map((o) => o.order_id) });
    for (const order of orders) emit({ type: "order", order });
    emit({ type: "cart", cart: { restaurant: null, restaurants: [], items: [], total: 0, eta_minutes: null, budget: null, over_budget: false, warnings: [] } });
    if (others.length === 0) say(words.placed(first.restaurant, first.eta_minutes));
    else say(words.placedAll(listOf(orders.map((o) => o.restaurant), words.and), Math.max(...orders.map((o) => o.eta_minutes))));
    return "place";
  }
  const cart = await tools.call<Cart>("view_cart", {}, { quiet: true });
  if (r.error.code === "HIGH_VALUE_CONFIRMATION_REQUIRED" && r.error.confirmation_id) {
    state.pending = { confirmationId: r.error.confirmation_id, total: r.error.total ?? pending.total, turn: state.turn, secondStep: true };
    say(words.askAgain(state.pending.total));
    emit({ type: "suggestions", items: ["Yes", "No"] });
    return "ask_again";
  }
  if (["CONFIRMATION_EXPIRED", "CONFIRMATION_STALE"].includes(r.error.code) && cart.ok) {
    say(words.changed);
    return preview(state, tools, emit, say, cart.data);
  }
  say(`I couldn't place the order. ${r.error.message}`);
  return "place_failed";
}
