"use client";
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import type { PartyInfo } from "@/agent/types";
import type { CartView } from "@/domain/cart";
import type { PartyPlan } from "@/domain/party";
import { toSnake } from "@/lib/case";
import { api, codeOf, messageOf } from "@/lib/client";
import { ALLERGEN_NAMES, DIET_NAMES } from "@/lib/diets";
import type { Group } from "./GroupPanel";
import { Photo } from "./Photo";

export type Guest = { name: string; diet: string; allergens: string[] };
type PartyAsk = { people: Guest[]; maxTotal: number | null };
type Accepted = (cart: CartView, group: Group) => void;

/** Everyone around one table, each with the plate that is safe for them. */
export function PartyTable({ plan }: { plan: PartyInfo }) {
  const n = plan.people.length;
  return (
    <div className="table-wrap">
      <div className="table" style={{ "--seats": n } as CSSProperties}>
        <div className="table-middle"><b>{plan.restaurant?.name}</b><span>₹{plan.total}</span><small>{plan.eta_minutes} min</small></div>
        {plan.people.map((p, i) => {
          const a = (i / n) * 2 * Math.PI - Math.PI / 2;
          return <div className="seat" key={i} aria-hidden="true" style={{ left: `${(50 + 40 * Math.cos(a)).toFixed(2)}%`, top: `${(50 + 40 * Math.sin(a)).toFixed(2)}%`, animationDelay: `${i * 70}ms` }}><span className="seat-plate"><Photo name={p.dish} small /></span><span className="seat-name">{p.name}</span></div>;
        })}
      </div>
      <ul className="table-list">{plan.people.map((p, i) => <li key={i}><span><b>{p.name}</b><small>{p.dish}</small></span><b>₹{p.price}</b></li>)}</ul>
    </div>
  );
}

/** "Use this plan". A cart with something in it is only replaced after a second tap. */
export function UsePlan({ ask, disabled, onUsed }: { ask: PartyAsk; disabled?: boolean; onUsed: Accepted }) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  async function use(replaceCart: boolean) {
    setBusy(true); setError(""); setAsking(false);
    try { const r = await api<{ cart: CartView; group: Group }>("/api/party/accept", "POST", { party: ask, replaceCart }); onUsed(r.cart, r.group); }
    catch (e) { if (codeOf(e) === "CART_RESTAURANT_CONFLICT") setAsking(true); else setError(messageOf(e)); } finally { setBusy(false); }
  }
  return <>
    {asking ? <div className="row" role="alert"><span>Your cart has other dishes. Empty it?</span><button className="button small" disabled={busy} onClick={() => use(true)}>Yes, use the plan</button><button className="link" onClick={() => setAsking(false)}>Keep my cart</button></div>
      : <button className="button" disabled={busy || disabled} onClick={() => use(false)}>{busy ? "Setting the table…" : "Use this plan"}</button>}
    {error && <p className="error" role="alert">{error}</p>}
  </>;
}

export function Party({ me, onClose, onUsed }: { me: Guest; onClose: () => void; onUsed: Accepted }) {
  const box = useRef<HTMLDialogElement>(null);
  const [people, setPeople] = useState<Guest[]>([{ ...me, name: "You" }, { name: "", diet: "veg", allergens: [] }, { name: "", diet: "nonveg", allergens: [] }]);
  const [budget, setBudget] = useState("1500");
  const [plan, setPlan] = useState<{ info: PartyInfo; ask: PartyAsk } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { const d = box.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  const change = (i: number, next: Partial<Guest>) => setPeople(people.map((p, n) => (n === i ? { ...p, ...next } : p)));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    const ask: PartyAsk = { people: people.map((p, i) => ({ ...p, name: p.name.trim() || `Friend ${i}` })), maxTotal: budget ? Number(budget) : null };
    try { setPlan({ info: toSnake(await api<PartyPlan>("/api/party", "POST", ask)) as PartyInfo, ask }); } catch (err) { setError(messageOf(err)); } finally { setBusy(false); }
  }

  return (
    <dialog className="party" ref={box} aria-labelledby="party-title" onClose={() => { if (!box.current?.open) onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) box.current?.close(); }}>
      <div className="party-card">
        <div className="party-top"><h2 id="party-title">{plan?.info.possible ? "Dinner is sorted" : "Who's eating?"}</h2><button className="link" onClick={() => box.current?.close()}>Close</button></div>
        {plan?.info.possible ? <>
          <PartyTable plan={plan.info} />
          <p className="muted">Every plate suits the person it is for, and your own food rules too. The bill will show what each person owes.</p>
          <div className="row"><UsePlan ask={plan.ask} onUsed={onUsed} /><button className="link" onClick={() => setPlan(null)}>Change the guests</button></div>
        </> : <form className="party-form" onSubmit={submit}>
          <p>Tell Genie what each person can eat. It finds one restaurant that is safe for everybody.</p>
          <ul>{people.map((p, i) => (
            <li key={i}>
              {i === 0 ? <b>You</b> : <input aria-label={`Name of guest ${i}`} placeholder={`Friend ${i}`} maxLength={30} value={p.name} onChange={(e) => change(i, { name: e.target.value })} />}
              <select aria-label={`Diet of ${p.name || `guest ${i}`}`} value={p.diet} disabled={i === 0} onChange={(e) => change(i, { diet: e.target.value })}>{DIET_NAMES.map(([v, name]) => <option key={v} value={v}>{name}</option>)}</select>
              <details><summary>{p.allergens.length ? `No ${p.allergens.map((a) => a.replace("_", " ")).join(", ")}` : "No allergies"}</summary>
                {i === 0 ? <small>These come from your profile.</small> : <div className="chips">{ALLERGEN_NAMES.map(([v, name]) => <label className="chip" key={v}><input type="checkbox" checked={p.allergens.includes(v)} onChange={(e) => change(i, { allergens: e.target.checked ? [...p.allergens, v] : p.allergens.filter((a) => a !== v) })} />{name}</label>)}</div>}</details>
              {i > 0 && people.length > 2 && <button type="button" className="link danger" aria-label={`Remove ${p.name || `guest ${i}`}`} onClick={() => setPeople(people.filter((_, n) => n !== i))}>Remove</button>}
            </li>))}</ul>
          <div className="row"><button type="button" className="button quiet small" disabled={people.length >= 15} onClick={() => setPeople([...people, { name: "", diet: "nonveg", allergens: [] }])}>Add a person</button>
            <label className="party-budget">Budget for everyone, ₹<input type="number" min={1} max={100000} value={budget} placeholder="No limit" onChange={(e) => setBudget(e.target.value)} /></label></div>
          {plan && <p className="warn" role="alert">{plan.info.problem}</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="button" disabled={busy}>{busy ? "Checking every menu…" : `Feed all ${people.length} of us`}</button>
        </form>}
      </div>
    </dialog>
  );
}
