"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Cart, DishCard, GenieEvent, Preview, ToolEvent, TurnInput } from "@/agent/types";
import { toSnake } from "@/lib/case";
import type { Moment } from "@/domain/moment";
import type { Snap } from "@/agent/snap";
import { api, leaveIfSignedOut, messageOf } from "@/lib/client";
import { shrink } from "@/lib/photo";
import { examplesFor, nextSteps } from "@/lib/chat-help";
import { useReady } from "@/lib/ready";
import { canListen, hush, listen, speak, setNaturalVoice } from "@/lib/voice";
import { Bill, type BillStage } from "./Bill";
import { Call, type Turn } from "./Call";
import { CartPanel } from "./CartPanel";
import { DishCards } from "./DishCards";
import { GenieMark, Working } from "./GenieMark";
import { GroupPanel, type Group } from "./GroupPanel";
import { Lamp } from "./Lamp";
import { MoodPlates } from "./MoodPlates";
import { Menus, type MenuView } from "./Menus";
import { Party, PartyTable, UsePlan } from "./Party";
import { OrderAgain } from "./OrderAgain";
import { OrderTracker } from "./OrderTracker";

type Message = { id: string; role: "user" | "assistant"; text: string; events: GenieEvent[] };
type Props = {
  initial: { threadId: string; pendingConfirmationId: string | null; messages: Message[] } | null;
  initialCart: Cart;
  moment: Moment;
  profile: { diet: string; allergens: string[]; city: string };
  /** Arriving from "Order again": show the bill for the refilled cart. */
  review?: boolean; skipped?: string;
  /** True when a model that can see is set up. */
  canSnap?: boolean;
  naturalVoice?: boolean;
};
const DIET = { veg: "Vegetarian", jain: "Jain", eggetarian: "Eggetarian", nonveg: "Eats everything" } as Record<string, string>;

export function Chat({ initial, initialCart, moment, profile, review, skipped, canSnap, naturalVoice }: Props) {
  const [messages, setMessages] = useState<Message[]>(initial?.messages ?? []);
  const [threadId, setThreadId] = useState(initial?.threadId);
  const [pendingId, setPendingId] = useState(initial?.pendingConfirmationId ?? null);
  const [cart, setCart] = useState(initialCart);
  const [group, setGroup] = useState<Group>(null);
  const [partyOpen, setPartyOpen] = useState(false);
  const [parties, setParties] = useState(0); // tells the group panel to look again
  const [looking, setLooking] = useState(false);
  const camera = useRef<HTMLInputElement>(null);
  const [calling, setCalling] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const ready = useReady();
  const [stopListening, setStopListening] = useState<(() => void) | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [bill, setBill] = useState<{ preview: Preview; stage: BillStage } | null>(null);
  const [menus, setMenus] = useState<MenuView | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { if (messages.length) end.current?.scrollIntoView({ block: "end", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }, [messages]);

  useEffect(() => setNaturalVoice(Boolean(naturalVoice)), [naturalVoice]);

  // Keep what was typed before this script was running.
  useEffect(() => { if (box.current?.value) setDraft(box.current.value); }, []);

  /** Any change made outside the chat makes the bill on screen wrong, so it goes away. The server would refuse it anyway. */
  function changeCart(next: Cart) {
    const key = (c: Cart) => JSON.stringify(c.items.map((i) => [i.dish_id, i.quantity]));
    if (key(next) !== key(cart)) { setPendingId(null); setBill((b) => (b?.stage === "ask" ? null : b)); }
    setCart(next);
  }
  function refill(next: unknown, left: string[]) {
    changeCart(toSnake(next) as Cart);
    void send({ kind: "checkout" }, "Order that again");
    setNote(left.length ? `Left out, because it can't be ordered now: ${left.join(", ")}.` : "");
  }
  function useParty(next: unknown, together: Group) {
    setPartyOpen(false); setGroup(together); setParties((n) => n + 1);
    changeCart(toSnake(next) as Cart);
    void send({ kind: "checkout" }, "Use the party plan");
  }
  const examples = examplesFor(profile.diet);
  const [example, setExample] = useState(0);
  useEffect(() => { const t = setInterval(() => setExample((n) => n + 1), 3500); return () => clearInterval(t); }, []);
  const rules = `Keeping to your rules: ${[DIET[profile.diet]!.toLowerCase(), ...profile.allergens.map((a) => `no ${a.replace("_", " ")}`)].join(", ")}`;
  const arrived = useRef(false);
  useEffect(() => {
    if (!review || arrived.current) return;
    arrived.current = true;
    history.replaceState(null, "", "/chat"); // a reload must not ask again
    void send({ kind: "checkout" }, "Order that again");
    if (skipped) setNote(`Left out, because it can't be ordered now: ${skipped}.`);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, []);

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

  /** `voice` is for people who spoke: "aloud" reads the reply out, "call" leaves that to the call. */
  async function send(input: TurnInput, shown: string, voice?: "aloud" | "call"): Promise<Turn | null> {
    if (busy) return null;
    hush();
    let reply = "";
    let summary: Preview | null = null;
    let placed = false;
    let dishes: DishCard[] = [];
    let plan = false;
    let failure = "";
    setBill((b) => (b && input.kind === "confirm" ? { ...b, stage: "placing" } : null));
    setBusy(true); setError(""); setNote(""); setPendingId(null); setCartOpen(false);
    const id = crypto.randomUUID();
    setMessages((all) => [...all, { id: `${id}-u`, role: "user", text: shown, events: [] }, { id, role: "assistant", text: "", events: [] }]);
    try {
      const res = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ threadId, input }) });
      if (!res.ok || !res.body) {
        const refusal = (await res.json().catch(() => null))?.error;
        leaveIfSignedOut(res.status, refusal?.code, "/api/chat");
        throw new Error(refusal?.message);
      }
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
          else { 
            if (e.type === "text") reply += e.delta;
            if (e.type === "preview") summary = e.preview;
            if (e.type === "options") dishes = e.dishes;
            if (e.type === "party") plan = true;
            if (e.type === "order") { placed = true; setBill((b) => b && { ...b, stage: "placed" }); }
            apply(id, e);
          }
        }
      }
      if (voice === "aloud") speak(reply);
      else if (summary && !voice) setBill({ preview: summary, stage: "ask" }); // someone speaking answers by voice, so nothing covers the chat
    } catch (e) {
      failure = e instanceof Error && e.message ? e.message : "Genie could not be reached. Check your connection and try again.";
      setError(failure);
      setMessages((all) => all.filter((m) => m.id !== id || m.text || m.events.length));
    } finally {
      setBusy(false);
      if (!placed) setBill((b) => (b?.stage === "placing" ? null : b)); // refused, or a second yes is needed: the chat explains
      if (voice !== "call") box.current?.focus();
    }
    return { reply, preview: summary, dishes, placed, plan, error: failure };
  }
  const say = (text: string, voice?: "aloud" | "call") => send({ kind: "message", text }, text, voice);
  function talk() {
    if (stopListening) return stopListening();
    hush(); setError("");
    const stop = listen({
      text: setDraft, error: setError,
      done: (text) => { setStopListening(null); setDraft(""); if (text) void say(text, "aloud"); },
    });
    setStopListening(() => stop);
  }
  /** The photo only gives a dish name. Asking for it is then an ordinary message. */
  async function snap(file: File | undefined) {
    if (!file || busy || looking) return;
    setLooking(true); setError(""); setNote("");
    try {
      const res = await fetch("/api/snap", { method: "POST", headers: { "content-type": "image/jpeg" }, body: await shrink(file) });
      const seen = await res.json().catch(() => null) as (Snap & { error?: { code: string; message: string } }) | null;
      leaveIfSignedOut(res.status, seen?.error?.code, "/api/snap");
      if (!res.ok || !seen) throw new Error(seen?.error?.message ?? "Genie could not look at that photo.");
      setLooking(false);
      if (seen.kind !== "dish") return setNote(seen.kind === "not_food" ? "Genie can't see any food in that photo. Try another one." : "That looks tasty, but it isn't on any menu here. Try another photo or type a dish.");
      await send({ kind: "message", text: `Show me ${seen.name}` }, `Show me ${seen.name}`);
      setNote(`Your photo looks like ${seen.name}. Not right? Type the dish instead.`);
    } catch (e) { setError(messageOf(e)); } finally { setLooking(false); if (camera.current) camera.current.value = ""; }
  }
  function submit(e: FormEvent) { e.preventDefault(); const text = draft.trim(); if (text && !busy) { setDraft(""); void say(text); } }

  async function setQuantity(dishId: string, quantity: number) {
    setError("");
    try { changeCart(toSnake(await api("/api/cart", "PATCH", { dishId, quantity })) as Cart); } catch (e) { setError(messageOf(e)); }
  }
  async function startOver() {
    try { setThreadId((await api<{ threadId: string }>("/api/chat", "PUT", {})).threadId); setMessages([]); setPendingId(null); setError(""); } catch (e) { setError(messageOf(e)); }
  }

  const count = cart.items.reduce((n, i) => n + i.quantity, 0);
  const last = messages.at(-1);
  const orders = messages.filter((m) => m.events.some((e) => e.type === "order")).length;
  return (
    <div className="app">
      <header className="bar">
        <Link className="brand" href="/chat">Twiggy</Link>
        <p className="rules">{DIET[profile.diet]}{profile.allergens.length > 0 && `, no ${profile.allergens.map((a) => a.replace("_", " ")).join(", ")}`} in {profile.city}</p>
        <nav><button className="button quiet small" onClick={() => setMenus({ kind: "rack" })}>Menus</button><button className="link" onClick={startOver} disabled={busy || messages.length === 0}>New chat</button><Link href="/profile">Profile</Link></nav>
      </header>
      <main className="talk">
        <div className="messages" aria-live="polite" aria-busy={busy}>
          {messages.length === 0 && (
            <div className="welcome"><h1>What are you hungry for?</h1><p className="lead">{moment.line}{moment.hasWeather && <small><a href="https://open-meteo.com/">Weather data by Open-Meteo.com</a></small>}</p>
              <MoodPlates disabled={busy} onPick={say} />
              <div className="chips">{moment.suggestions.slice(0, 3).map((s) => <button key={s} className="chip" onClick={() => say(s)}>{s}</button>)}</div>
              <div className="starts"><button className="party-start" onClick={() => setPartyOpen(true)}><b>Feeding a group?</b><small>One Jain, one allergy, one budget. Genie finds a place for everyone.</small></button>
                {ready && canListen() && <button className="party-start call-start" onClick={() => setCalling(true)}><b>Call Genie</b><small>Order by talking, hands free, in English or Hinglish.</small></button>}</div>
              <Lamp budget={cart.budget} disabled={busy} onAdd={(id, name) => send({ kind: "add", dishId: id }, `Add ${name}`)} /></div>
          )}
          {messages.map((m) => m.role === "user" ? <p key={m.id} className="bubble user">{m.text}</p> : (
            <Reply key={m.id} rules={rules} message={m} live={busy && m === last} latest={m === last} busy={busy} pendingId={pendingId} billOpen={bill !== null} onBill={(preview) => setBill({ preview, stage: "ask" })} onSay={say} onAgain={refill} onParty={useParty} onMenu={(name) => setMenus({ kind: "find", name })}
              onConfirm={(id) => send({ kind: "confirm", confirmationId: id }, "Yes, place the order")} onAdd={(id, name) => send({ kind: "add", dishId: id }, `Add ${name}`)} />
          ))}
          {looking && <p className="thinking" role="status">Looking at your photo…</p>}
          {note && <p className="warn" role="status">{note}</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <div ref={end} />
        </div>
        <form className="composer" onSubmit={submit}>
          <input ref={box} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={500} aria-label="Message Genie" placeholder={stopListening ? "Listening…" : messages.length ? "Tell Genie more" : examples[example % examples.length]} autoFocus />
          {ready && canSnap && <><input ref={camera} type="file" accept="image/*" hidden aria-label="Photo of a dish" onChange={(e) => void snap(e.target.files?.[0])} />
            <button type="button" className="button quiet mic" onClick={() => camera.current?.click()} disabled={busy || looking} aria-label="Find a dish from a photo">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d="M3 8h4l2-3h6l2 3h4v11H3Z" /><circle cx="12" cy="13" r="3.5" /></svg></button></>}
          {ready && canListen() && <button type="button" className={`button quiet mic ${stopListening ? "on" : ""}`} onClick={talk} disabled={busy} aria-pressed={stopListening !== null} aria-label={stopListening ? "Stop listening" : "Speak your order"}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg></button>}
          {ready && canListen() && <button type="button" className="button quiet mic" onClick={() => { stopListening?.(); setCalling(true); }} disabled={busy || stopListening !== null} aria-label="Call Genie">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d="M5 4h4l2 5-2.500 1.500a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z" /></svg></button>}
          <button className="button send" disabled={busy || !draft.trim()}>Send</button>
        </form>
        <button className="cart-toggle" onClick={() => setCartOpen(!cartOpen)} aria-expanded={cartOpen}>{count ? `Cart: ${count} item${count > 1 ? "s" : ""}, ₹${cart.total}` : "Cart is empty"}</button>
      </main>
      <aside className={`cart ${cartOpen ? "open" : ""}`} aria-label="Cart">
        <CartPanel cart={cart} busy={busy} onQuantity={setQuantity} onCheckout={() => send({ kind: "checkout" }, "Check out my cart")} onMenu={(id) => setMenus(id ? { kind: "menu", id } : { kind: "rack" })} />
        <GroupPanel hasItems={count > 0} orders={orders + parties} onCart={(c) => changeCart(toSnake(c) as Cart)} onGroup={setGroup} />
        {messages.length > 0 && <button className="link" disabled={busy} onClick={() => setPartyOpen(true)}>Plan food for a group</button>}
      </aside>
      {bill && <Bill group={group} key={bill.preview.confirmation_id} preview={bill.preview} stage={bill.stage} onClose={() => setBill(null)} onConfirm={() => send({ kind: "confirm", confirmationId: bill.preview.confirmation_id }, "Yes, place the order")} />}
      {calling && <Call onSay={(text) => say(text, "call")} onEnd={() => { setCalling(false); box.current?.focus(); }} />}
      {partyOpen && <Party me={{ name: "You", diet: profile.diet, allergens: profile.allergens }} onClose={() => setPartyOpen(false)} onUsed={useParty} />}
      {menus && <Menus view={menus} cart={cart} busy={busy} onView={setMenus} onCart={changeCart} onCheckout={() => send({ kind: "checkout" }, "Check out my cart")} />}
    </div>
  );
}

type ReplyProps = { rules: string; message: Message; live: boolean; latest: boolean; busy: boolean; pendingId: string | null; billOpen: boolean; onBill: (p: Preview) => void; onSay: (t: string) => unknown; onAgain: (cart: unknown, skipped: string[]) => void; onParty: (cart: unknown, group: Group) => void; onMenu: (restaurant: string) => void; onConfirm: (id: string) => void; onAdd: (id: string, name: string) => void };

function Reply({ rules, message: m, live, latest, busy, pendingId, billOpen, onBill, onSay, onAgain, onParty, onMenu, onConfirm, onAdd }: ReplyProps) {
  const tools = m.events.filter((e): e is ToolEvent => e.type === "tool");
  return (
    <div className="reply">
      <GenieMark working={live} />
      <div className="reply-body">
      {live && !m.text ? <Working tools={tools} rules={rules} /> : tools.length > 0 && <Trace tools={tools} live={live} />}
      {m.text && <p className="bubble genie">{m.text}</p>}
      {m.events.map((e, i) => {
        if (e.type === "options") return <DishCards key={i} dishes={e.dishes} disabled={busy} onMenu={onMenu} onAdd={(d) => onAdd(d.id, d.name)} />;
        if (e.type === "party") return <section className="ticket party-ticket" key={i} aria-label="Party plan"><PartyTable plan={e.plan} />{latest && !busy && <UsePlan ask={e.ask} onUsed={onParty} />}</section>;
        if (e.type === "preview") return <PreviewCard key={i} preview={e.preview} active={!busy && e.preview.confirmation_id === pendingId} billOpen={billOpen} onOpen={() => onBill(e.preview)} onConfirm={() => onConfirm(e.preview.confirmation_id)} />;
        if (e.type === "order") return <OrderTracker key={i} initial={e.order} after={<div className="row"><OrderAgain orderId={e.order.order_id} disabled={busy} onCart={onAgain} /></div>} />;
        if (e.type === "suggestions" && latest && !busy) return <div className="chips" key={i}>{e.items.map((s) => <button className="chip" key={s} onClick={() => onSay(s)}>{s}</button>)}</div>;
        return null;
      })}
      {latest && !busy && nextSteps(m.text, m.events).length > 0 && <div className="chips next">{nextSteps(m.text, m.events).map((s) => <button className="chip" key={s} onClick={() => onSay(s)}>{s.replace(/^Show me (?:(.*) ones|(some.*))$/, (_, a, b) => { const t: string = a ?? b; return t[0]!.toUpperCase() + t.slice(1); })}</button>)}</div>}
      </div>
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

function PreviewCard({ preview: p, active, billOpen, onOpen, onConfirm }: { preview: Preview; active: boolean; billOpen: boolean; onOpen: () => void; onConfirm: () => void }) {
  return (
    <section className={`ticket bill ${active ? "" : "stale"}`} aria-label="Order summary">
      <div className="ticket-head"><b>{p.restaurant?.name}</b><span>{p.eta_minutes} min</span></div>
      {p.items.map((i) => <div className="ticket-line" key={i.dish_id}><span>{i.quantity} × {i.name}</span><span>₹{i.line_total}</span></div>)}
      {p.warnings.map((w) => <p className="warn" key={w}>{w}</p>)}
      <div className="ticket-total"><span>Deliver to {p.delivery_address}</span><b>₹{p.total}</b></div>
      {active && !billOpen && <><button className="button wide" onClick={onConfirm}>Place order for ₹{p.total}</button><button className="link" onClick={onOpen}>Open the bill</button></>}
    </section>
  );
}
