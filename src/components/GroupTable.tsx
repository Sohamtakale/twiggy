"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Cart, GenieEvent, ToolEvent } from "@/agent/types";
import { api, messageOf } from "@/lib/client";
import { chipLabel, nextSteps } from "@/lib/chat-help";
import { DIET_NAMES } from "@/lib/diets";
import { streamTurn } from "@/lib/stream";
import { DishCards } from "./DishCards";
import { GenieMark, Working } from "./GenieMark";
import { GroupCart, Stepper } from "./GroupCart";
import { peopleOf, type View } from "./GroupRoom";
import { Menus, type MenuView } from "./Menus";
import { Trace } from "./Trace";

type Message = { id: string; role: "user" | "assistant"; text: string; events: GenieEvent[] };
type Props = { view: View & { me: NonNullable<View["me"]> }; path: string; onView: (v: View) => void; onReload: () => Promise<unknown>; /** Someone else wants to use this tab. */ onLeave: () => void };

/** A friend's seat at a group order: their own Genie, the menus, and the cart everyone shares. */
export function GroupTable({ view, path, onView, onReload, onLeave }: Props) {
  const { me } = view;
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [menus, setMenus] = useState<MenuView | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { void api<{ messages: Message[] }>(`${path}/chat`).then((r) => setMessages((now) => (now.length ? now : r.messages)), () => {}); }, [path]);
  useEffect(() => { if (messages.length) end.current?.scrollIntoView({ block: "end", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }, [messages]);

  async function send(input: { kind: "message"; text: string } | { kind: "add"; dishId: string }, shown: string) {
    if (busy) return;
    setBusy(true); setError(""); setCartOpen(false);
    const id = crypto.randomUUID();
    setMessages((all) => [...all, { id: `${id}-u`, role: "user", text: shown, events: [] }, { id, role: "assistant", text: "", events: [] }]);
    const change = (edit: (m: Message) => Message) => setMessages((all) => all.map((m) => (m.id === id ? edit(m) : m)));
    try {
      await streamTurn(`${path}/chat`, { input }, (e: GenieEvent) => {
        if (e.type === "cart") return;
        if (e.type === "text") return change((m) => ({ ...m, text: m.text + e.delta }));
        change((m) => (e.type === "tool" && m.events.some((x) => x.type === "tool" && x.id === e.id)
          ? { ...m, events: m.events.map((x) => (x.type === "tool" && x.id === e.id ? e : x)) } : { ...m, events: [...m.events, e] }));
      });
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Genie could not be reached. Check your connection and try again.");
      setMessages((all) => all.filter((m) => m.id !== id || m.text || m.events.length));
    } finally { await onReload(); setBusy(false); }
  }
  const say = (text: string) => void send({ kind: "message", text }, text);
  function submit(e: FormEvent) { e.preventDefault(); const text = draft.trim(); if (text && !busy) { setDraft(""); say(text); } }
  /** Throws on a refusal, so the menu can show it next to the dish. */
  const setQuantity = async (dishId: string, quantity: number) => onView(await api<View>(`${path}/items`, "PUT", { dishId, quantity }));
  async function step(dishId: string, quantity: number) {
    setSaving(true); setError("");
    try { await setQuantity(dishId, quantity); } catch (e) { setError(messageOf(e)); } finally { setSaving(false); }
  }

  const openMenus = () => setMenus({ kind: "rack" });
  const rules = [me.diet !== "nonveg" && DIET_NAMES.find(([v]) => v === me.diet)![1], ...me.allergens.map((a) => `no ${a.replace("_", " ")}`)].filter(Boolean).join(", ");
  const mine: Cart = {
    restaurant: null, restaurants: [], total: me.share, eta_minutes: null, budget: null, over_budget: false, warnings: [],
    items: me.items.map((i) => ({ dish_id: i.dishId, name: i.name, restaurant_id: "", quantity: i.quantity, unit_price: i.unitPrice, line_total: i.quantity * i.unitPrice })),
  };
  const count = view.people.reduce((n, p) => n + p.items.reduce((k, i) => k + i.quantity, 0), 0);
  const last = messages.at(-1);
  const whose = view.host === "Your friend" ? "your friend's" : `${view.host}'s`;
  return (
    <div className="app">
      <header className="bar">
        <span className="brand">Twiggy</span>
        <p className="rules">{me.name}, in {whose} group order{rules && `. ${rules}`}</p>
        <nav><button className="link" disabled={busy || saving} onClick={onLeave}>Not {me.name}?</button><button className="button quiet small" onClick={openMenus}>Menus</button></nav>
      </header>
      <main className="talk">
        <div className="messages" aria-live="polite" aria-busy={busy}>
          {messages.length === 0 && (
            <div className="welcome"><h1>Hi {me.name}, what would you like?</h1>
              <p className="lead">Add anything you like, from any restaurant. Open the menus, or ask Genie.</p>
              <div className="chips">{["Something under ₹150", "Show me something spicy", "Show me something light", "You choose for me"].map((s) => <button key={s} className="chip" disabled={busy} onClick={() => say(s)}>{s}</button>)}</div>
              <div><button className="button" onClick={openMenus}>Browse all menus</button></div>
            </div>
          )}
          {messages.map((m) => {
            if (m.role === "user") return <p key={m.id} className="bubble user">{m.text}</p>;
            const live = busy && m === last, latest = m === last && !busy;
            const tools = m.events.filter((e): e is ToolEvent => e.type === "tool");
            const changed = tools.some((t) => t.status === "ok" && /^(?:add_to|update)_cart/.test(t.name)); // done, so nothing more to suggest
            const chips = latest ? [...m.events.flatMap((e) => (e.type === "suggestions" ? e.items : [])), ...(changed ? [] : nextSteps(m.text, m.events))] : [];
            return (
              <div className="reply" key={m.id}><GenieMark working={live} /><div className="reply-body">
                {live && !m.text ? <Working tools={tools} rules="Checking what suits you" /> : tools.length > 0 && <Trace tools={tools} live={live} />}
                {m.text && <p className="bubble genie">{m.text}</p>}
                {m.events.map((e, i) => e.type === "options" && <DishCards key={i} dishes={e.dishes} disabled={busy} onMenu={(name) => setMenus({ kind: "find", name })} onAdd={(d) => void send({ kind: "add", dishId: d.id }, `Add ${d.name}`)} />)}
                {chips.length > 0 && <div className="chips next">{chips.map((s) => <button className="chip" key={s} onClick={() => say(s)}>{chipLabel(s)}</button>)}</div>}
              </div></div>);
          })}
          {error && <p className="error" role="alert">{error}</p>}
          <div ref={end} />
        </div>
        <form className="composer" onSubmit={submit}>
          <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={500} aria-label="Message Genie" placeholder="Something under ₹150, no peanuts" />
          <button className="button send" disabled={busy || !draft.trim()}>Send</button>
        </form>
        <button className="cart-toggle" onClick={() => setCartOpen(!cartOpen)} aria-expanded={cartOpen}>{count ? `Group cart: ${count} item${count > 1 ? "s" : ""}, ₹${view.total}` : "Group cart is empty"}</button>
      </main>
      <aside className={`cart ${cartOpen ? "open" : ""}`} aria-label="Group cart">
        <h2>Group cart</h2>
        <button className="button quiet small" onClick={openMenus}>Browse all menus</button>
        <GroupCart people={peopleOf(view)} controls={(person, item) => person.tag === "You" && <Stepper item={item} busy={busy || saving} max={10} onChange={(n) => void step(item.dishId, n)} />} />
        {view.total > 0 && <div className="cart-total"><span>Total<small>Your share ₹{me.share}</small></span><b>₹{view.total}</b></div>}
        <p className="muted">{view.host} places the order when everyone is ready. You can change your dishes until then.</p>
      </aside>
      {menus && <Menus view={menus} cart={mine} busy={busy} onView={setMenus} guest={{ base: path, onQuantity: setQuantity }} />}
    </div>
  );
}
