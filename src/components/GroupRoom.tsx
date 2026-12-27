"use client";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { viewGroup } from "@/domain/group";
import { api, messageOf, sitAs } from "@/lib/client";
import { ALLERGEN_NAMES, DIET_NAMES } from "@/lib/diets";
import { useReady } from "@/lib/ready";
import { GroupCart } from "./GroupCart";
import { GroupTable } from "./GroupTable";
import { OrderRoad } from "./OrderTracker";

export type View = Awaited<ReturnType<typeof viewGroup>>;
/** The people as the cart shows them, from this friend's side. */
export const peopleOf = (view: View) => view.people.map((p) => ({ ...p, tag: p.role === "you" ? "You" : p.role === "host" ? "Host" : undefined }));

export function GroupRoom({ id }: { id: string }) {
  const path = `/api/group/${encodeURIComponent(id)}`;
  const ready = useReady();
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [seat, setSeat] = useState("");
  const waiting = view?.waiting.find((w) => w.id === seat);
  const load = useCallback(() => api<View>(path).then((v) => { setView(v); setError(""); }, (e) => setError(messageOf(e))), [path]);
  const finished = view?.status === "closed" || (view?.status === "ordered" && view.orders.every((o) => o.status === "DELIVERED" || o.status === "CANCELLED"));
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
    void act(async () => {
      const v = await api<View>(path, "POST", { ...(waiting ? { seat: waiting.id, name: waiting.name } : { name: f.get("name") }), diet: f.get("diet"), allergens: [...f.getAll("allergens"), ...other] });
      sitAs(path, v.me!.id);
      return v;
    });
  }
  const sit = (id: string | null) => { sitAs(path, id); setSeat(""); void act(() => api<View>(path)); };

  const shell = (children: React.ReactNode) => <main className="narrow"><Link className="brand" href="/">Twiggy</Link>{children}{error && <p className="error" role="alert">{error}</p>}</main>;
  if (!view) return shell(error ? <h1>This link does not work</h1> : <p className="muted">Opening the group order…</p>);

  const back = view.here.length > 0 && <div className="row">{view.here.map((h) => <button key={h.id} className="button quiet" disabled={busy} onClick={() => sit(h.id)}>Continue as {h.name}</button>)}</div>;

  if (view.status !== "open") return shell(<>
    <h1>{view.status === "ordered" ? `${view.host} placed the order` : "This group order is closed"}</h1>
    {view.orders.map((o) => <section className="ticket wide" key={o.restaurant}><div className="ticket-head"><b>{o.restaurant}</b></div>{o.status === "CANCELLED" ? <p role="status">{view.host} cancelled this order.</p> : <OrderRoad status={o.status} />}</section>)}
    {view.status === "ordered" && view.me && <section className="panel"><h2>Who ordered what</h2><GroupCart people={peopleOf(view).filter((p) => p.items.length > 0)} />{view.me.share > 0 && <p className="mine"><span>Your share</span><b>₹{view.me.share}</b></p>}</section>}
    {!view.me && <p className="lead">This link can&apos;t take any more dishes. Ask {view.host === "Your friend" ? "your friend" : view.host} to start a new group and send you its link.</p>}
    {back}
    <Link href="/">Order your own food with Genie</Link>
  </>);

  if (!view.me) return shell(<>
    <h1>Join {view.host === "Your friend" ? "your friend's" : `${view.host}'s`} order</h1>
    <p className="lead">See every menu and add what you like to the same cart. No account needed. Tell us what you eat, and dishes that don't suit you will be blocked.</p>
    {back && <section className="panel"><h2>Already joined on this device?</h2>{back}<p className="muted">New here? Fill in the form below.</p></section>}
    <form className="panel form" method="post" onSubmit={join}>
      {view.waiting.length > 0 && <fieldset><legend>Who are you?</legend><div className="chips">{view.waiting.map((w) => <label className="chip" key={w.id}><input type="radio" name="seat" value={w.id} checked={seat === w.id} onChange={() => setSeat(w.id)} />{w.name}</label>)}
        <label className="chip"><input type="radio" name="seat" value="" checked={!waiting} onChange={() => setSeat("")} />Someone else</label></div></fieldset>}
      {!waiting && <label>Your name<input name="name" required maxLength={30} autoComplete="given-name" /></label>}
      <fieldset><legend>What do you eat?</legend><div className="chips">{DIET_NAMES.map(([v, name]) => <label className="chip" key={v}><input type="radio" name="diet" value={v} required defaultChecked={v === "veg"} />{name}</label>)}</div></fieldset>
      <fieldset><legend>Any allergies?</legend>{waiting && <small>{view.host} may have added some for you already. Both lists apply.</small>}<div className="chips">{ALLERGEN_NAMES.map(([v, name]) => <label className="chip" key={v}><input type="checkbox" name="allergens" value={v} />{name}</label>)}</div>
        <label className="sub">Anything else<input name="other" placeholder="e.g. fish, mustard" /><small>Restaurants label only the seven above, so we can't check others fully.</small></label></fieldset>
      <button className="button" disabled={busy || !ready}>Join the order</button>
    </form>
  </>);

  return <GroupTable view={{ ...view, me: view.me }} path={path} onView={setView} onReload={load} onLeave={() => sit(null)} />;
}
