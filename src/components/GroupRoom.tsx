"use client";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { viewGroup } from "@/domain/group";
import { api, messageOf } from "@/lib/client";
import { ALLERGEN_NAMES, DIET_NAMES } from "@/lib/diets";
import { useReady } from "@/lib/ready";
import { VegMark } from "./DishCards";
import { OrderRoad } from "./OrderTracker";
import { Photo } from "./Photo";

type View = Awaited<ReturnType<typeof viewGroup>>;

export function GroupRoom({ id }: { id: string }) {
  const path = `/api/group/${encodeURIComponent(id)}`;
  const ready = useReady();
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<View>(path).then((v) => { setView(v); setError(""); }, (e) => setError(messageOf(e))), [path]);
  const finished = view?.status === "closed" || view?.orderStatus === "DELIVERED" || view?.orderStatus === "CANCELLED";
  useEffect(() => {
    void load();
    if (finished) return;
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 5000);
    return () => clearInterval(timer);
  }, [load, finished]);

  async function act(run: () => Promise<View>) {
    setBusy(true); setError("");
    try { setView(await run()); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  }
  function join(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const other = String(f.get("other") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    void act(() => api<View>(path, "POST", { name: f.get("name"), diet: f.get("diet"), allergens: [...f.getAll("allergens"), ...other] }));
  }

  const shell = (children: React.ReactNode) => <main className="narrow"><Link className="brand" href="/">Twiggy</Link>{children}{error && <p className="error" role="alert">{error}</p>}</main>;
  if (!view) return shell(error ? <h1>This link does not work</h1> : <p className="muted">Opening the group order…</p>);
  const mine = new Map(view.me?.items.map((i) => [i.dishId, i.quantity]));
  const people = view.members.filter((m) => m.items.length > 0);

  if (view.status !== "open") return shell(<>
    <h1>{view.status === "ordered" ? `${view.host} placed the order` : "This group order is closed"}</h1>
    {view.status === "ordered" && <section className="ticket wide"><div className="ticket-head"><b>{view.restaurant}</b></div>{view.orderStatus === "CANCELLED" ? <p role="status">{view.host} cancelled this order.</p> : <OrderRoad status={view.orderStatus!} />}</section>}
    {view.me && view.me.items.length > 0 && <section className="panel"><h2>Your dishes</h2><ul>{view.me.items.map((i) => <li key={i.dishId}>{i.quantity} × {i.name}</li>)}</ul><p className="mine"><span>Your share</span><b>₹{view.me.share}</b></p></section>}
    <Link href="/">Order your own food with Genie</Link>
  </>);

  if (!view.me) return shell(<>
    <h1>Join {view.host === "Your friend" ? "your friend's" : `${view.host}'s`} order</h1>
    <p className="lead">{view.restaurant ? `You're ordering from ${view.restaurant}. ` : ""}Tell us what you eat and we'll block dishes that don't suit you.</p>
    <form className="panel form" method="post" onSubmit={join}>
      <label>Your name<input name="name" required maxLength={30} autoComplete="given-name" /></label>
      <fieldset><legend>What do you eat?</legend><div className="chips">{DIET_NAMES.map(([v, name]) => <label className="chip" key={v}><input type="radio" name="diet" value={v} required defaultChecked={v === "veg"} />{name}</label>)}</div></fieldset>
      <fieldset><legend>Any allergies?</legend><div className="chips">{ALLERGEN_NAMES.map(([v, name]) => <label className="chip" key={v}><input type="checkbox" name="allergens" value={v} />{name}</label>)}</div>
        <label className="sub">Anything else<input name="other" placeholder="e.g. fish, mustard" /><small>Restaurants label only the seven above, so we can't check others fully.</small></label></fieldset>
      <button className="button" disabled={busy || !ready}>See the menu</button>
    </form>
  </>);

  const dishes = [...view.menu].sort((a, b) => Number(a.blocked !== null) - Number(b.blocked !== null));
  return shell(<>
    <h1>{view.restaurant ?? "Waiting for a restaurant"}</h1>
    <p className="lead">{view.restaurant ? `Add what you want, ${view.me.name}. ${view.host} will place the order.` : `${view.host}'s cart is empty right now. The menu appears when a dish is added.`}</p>
    {people.length > 0 && <section className="panel"><h2>So far</h2><ul className="people">{people.map((m, i) => <li key={i}><b>{m.name}</b> {m.items.map((x) => `${x.quantity} × ${x.name}`).join(", ")}</li>)}</ul></section>}
    {dishes.length > 0 && <ul className="panel menu">{dishes.map((d) => {
      const n = mine.get(d.id) ?? 0;
      const set = (quantity: number) => act(() => api<View>(`${path}/items`, "PUT", { dishId: d.id, quantity }));
      return (
        <li key={d.id} className={d.blocked ? "blocked" : ""}>
          <Photo name={d.name} small /><VegMark type={d.vegType} /><span>{d.name}<small>{d.blocked ?? `₹${d.price}, spice ${d.spiceLevel}/5`}</small></span>
          {!d.blocked && (n === 0 ? <button className="button small" disabled={busy} onClick={() => set(1)} aria-label={`Add ${d.name}, ₹${d.price}`}>Add</button> : (
            <span className="stepper"><button disabled={busy} aria-label={`One less ${d.name}`} onClick={() => set(n - 1)}>−</button><output aria-label="Quantity">{n}</output><button disabled={busy || n >= 10} aria-label={`One more ${d.name}`} onClick={() => set(n + 1)}>+</button></span>))}
        </li>);
    })}</ul>}
    {view.me.share > 0 && <p className="mine floating" role="status"><span>Your share</span><b>₹{view.me.share}</b></p>}
  </>);
}
