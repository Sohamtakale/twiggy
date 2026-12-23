"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Cart, GenieEvent, Preview, ToolEvent, TurnInput } from "@/agent/types";
import { toSnake } from "@/lib/case";
import { api, messageOf } from "@/lib/client";
import { CartPanel } from "./CartPanel";
import { DishCards } from "./DishCards";
import { OrderTracker } from "./OrderTracker";

type Message = { id: string; role: "user" | "assistant"; text: string; events: GenieEvent[] };
type Props = {
  initial: { threadId: string; pendingConfirmationId: string | null; messages: Message[] } | null;
  initialCart: Cart;
  profile: { diet: string; allergens: string[]; city: string };
};
const STARTERS = ["Something spicy under ₹300, in 30 minutes", "Kuch halka sa, bina dairy", "Dinner for two", "A dessert under ₹150"];
const DIET = { veg: "Vegetarian", jain: "Jain", eggetarian: "Eggetarian", nonveg: "Eats everything" } as Record<string, string>;

export function Chat({ initial, initialCart, profile }: Props) {
  const [messages, setMessages] = useState<Message[]>(initial?.messages ?? []);
  const [threadId, setThreadId] = useState(initial?.threadId);
  const [pendingId, setPendingId] = useState(initial?.pendingConfirmationId ?? null);
  const [cart, setCart] = useState(initialCart);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [cartOpen, setCartOpen] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "end", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }, [messages]);

  // Keep what was typed before this script was running.
  useEffect(() => { if (box.current?.value) setDraft(box.current.value); }, []);

  /** Applies one server event to the reply being written. */
  function apply(id: string, e: GenieEvent) {
    if (e.type === "cart") return setCart(e.cart);
    if (e.type === "preview") setPendingId(e.preview.confirmation_id);
    setMessages((all) => all.map((m) => {
      if (m.id !== id) return m;
      if (e.type === "text") return { ...m, text: m.text + e.delta };
      if (e.type === "tool" && m.events.some((x) => x.type === "tool" && x.id === e.id)) {
        return { ...m, events: m.events.map((x) => (x.type === "tool" && x.id === e.id ? e : x)) };
      }
      return { ...m, events: [...m.events, e] };
    }));
  }

  async function send(input: TurnInput, shown: string) {
    if (busy) return;
    setBusy(true); setError(""); setPendingId(null); setCartOpen(false);
    const id = crypto.randomUUID();
    setMessages((all) => [...all, { id: `${id}-u`, role: "user", text: shown, events: [] }, { id, role: "assistant", text: "", events: [] }]);
    try {
      const res = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ threadId, input }) });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error?.message);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        const parts = buffer.split("\n\n");
        buffer = parts.pop()!;
        for (const part of parts) {
          if (!part.startsWith("data: ")) continue;
          const e = JSON.parse(part.slice(6));
          if (e.type === "thread") setThreadId(e.threadId);
          else if (e.type === "error") throw new Error(e.message);
          else apply(id, e);
        }
      }
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Genie could not be reached. Check your connection and try again.");
      setMessages((all) => all.filter((m) => m.id !== id || m.text || m.events.length));
    } finally {
      setBusy(false);
      box.current?.focus();
    }
  }
  const say = (text: string) => send({ kind: "message", text }, text);
  function submit(e: FormEvent) { e.preventDefault(); const text = draft.trim(); if (text && !busy) { setDraft(""); void say(text); } }

  async function setQuantity(dishId: string, quantity: number) {
    setError("");
    try { setCart(toSnake(await api("/api/cart", "PATCH", { dishId, quantity })) as Cart); } catch (e) { setError(messageOf(e)); }
  }
  async function startOver() {
    try { setThreadId((await api<{ threadId: string }>("/api/chat", "PUT", {})).threadId); setMessages([]); setPendingId(null); setError(""); } catch (e) { setError(messageOf(e)); }
  }

  const count = cart.items.reduce((n, i) => n + i.quantity, 0);
  const last = messages.at(-1);
  return (
    <div className="app">
      <header className="bar">
        <Link className="brand" href="/chat">Twiggy</Link>
        <p className="rules">{DIET[profile.diet]}{profile.allergens.length > 0 && `, no ${profile.allergens.map((a) => a.replace("_", " ")).join(", ")}`} in {profile.city}</p>
        <nav><button className="link" onClick={startOver} disabled={busy || messages.length === 0}>New chat</button><Link href="/profile">Profile</Link></nav>
      </header>
      <main className="talk">
        <div className="messages" aria-live="polite" aria-busy={busy}>
          {messages.length === 0 && (
            <div className="welcome"><h1>What are you hungry for?</h1><p className="lead">Type it any way you like, in English or Hinglish.</p>
              <div className="chips">{STARTERS.map((s) => <button key={s} className="chip" onClick={() => say(s)}>{s}</button>)}</div></div>
          )}
          {messages.map((m) => m.role === "user" ? <p key={m.id} className="bubble user">{m.text}</p> : (
            <Reply key={m.id} message={m} live={busy && m === last} latest={m === last} busy={busy} pendingId={pendingId} onSay={say}
              onConfirm={(id) => send({ kind: "confirm", confirmationId: id }, "Yes, place the order")} onAdd={(id, name) => send({ kind: "add", dishId: id }, `Add ${name}`)} />
          ))}
          {error && <p className="error" role="alert">{error}</p>}
          <div ref={end} />
        </div>
        <form className="composer" onSubmit={submit}>
          <input ref={box} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={500} aria-label="Message Genie" placeholder="Chicken biryani for two" autoFocus />
          <button className="button" disabled={busy || !draft.trim()}>Send</button>
        </form>
        <button className="cart-toggle" onClick={() => setCartOpen(!cartOpen)} aria-expanded={cartOpen}>{count ? `Cart: ${count} item${count > 1 ? "s" : ""}, ₹${cart.total}` : "Cart is empty"}</button>
      </main>
      <aside className={`cart ${cartOpen ? "open" : ""}`} aria-label="Cart">
        <CartPanel cart={cart} busy={busy} onQuantity={setQuantity} onCheckout={() => send({ kind: "checkout" }, "Check out my cart")} />
      </aside>
    </div>
  );
}

type ReplyProps = { message: Message; live: boolean; latest: boolean; busy: boolean; pendingId: string | null; onSay: (t: string) => void; onConfirm: (id: string) => void; onAdd: (id: string, name: string) => void };

function Reply({ message: m, live, latest, busy, pendingId, onSay, onConfirm, onAdd }: ReplyProps) {
  const tools = m.events.filter((e): e is ToolEvent => e.type === "tool");
  return (
    <div className="reply">
      {tools.length > 0 && <Trace tools={tools} live={live} />}
      {live && !m.text && tools.length === 0 && <p className="thinking">Thinking…</p>}
      {m.text && <p className="bubble genie">{m.text}</p>}
      {m.events.map((e, i) => {
        if (e.type === "options") return <DishCards key={i} dishes={e.dishes} disabled={busy} onAdd={(d) => onAdd(d.id, d.name)} />;
        if (e.type === "preview") return <PreviewCard key={i} preview={e.preview} active={!busy && e.preview.confirmation_id === pendingId} onConfirm={() => onConfirm(e.preview.confirmation_id)} />;
        if (e.type === "order") return <OrderTracker key={i} initial={e.order} />;
        if (e.type === "suggestions" && latest && !busy) return <div className="chips" key={i}>{e.items.map((s) => <button className="chip" key={s} onClick={() => onSay(s)}>{s}</button>)}</div>;
        return null;
      })}
    </div>
  );
}

function Trace({ tools, live }: { tools: ToolEvent[]; live: boolean }) {
  const current = tools.at(-1)!;
  return (
    <details className="trace">
      <summary>{live && current.status === "running" ? `${current.label}…` : `${tools.length} step${tools.length > 1 ? "s" : ""}`}</summary>
      <ol>{tools.map((t) => (
        <li key={t.id} className={t.status}><span>{t.label}</span>{t.result && <span className="muted">{t.result}</span>}<code>{t.name}{t.ms !== undefined && `, ${t.ms} ms`}</code></li>))}</ol>
    </details>
  );
}

function PreviewCard({ preview: p, active, onConfirm }: { preview: Preview; active: boolean; onConfirm: () => void }) {
  return (
    <section className={`ticket ${active ? "" : "stale"}`} aria-label="Order summary">
      <div className="ticket-head"><b>{p.restaurant?.name}</b><span>{p.eta_minutes} min</span></div>
      {p.items.map((i) => <div className="ticket-line" key={i.dish_id}><span>{i.quantity} × {i.name}</span><span>₹{i.line_total}</span></div>)}
      {p.warnings.map((w) => <p className="warn" key={w}>{w}</p>)}
      <div className="ticket-total"><span>Deliver to {p.delivery_address}</span><b>₹{p.total}</b></div>
      {active && <button className="button wide" onClick={onConfirm}>Place order for ₹{p.total}</button>}
    </section>
  );
}
