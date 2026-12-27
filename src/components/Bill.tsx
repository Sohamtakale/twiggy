"use client";
import { useEffect, useRef, type CSSProperties } from "react";
import type { Preview } from "@/agent/types";
import { byPlace, listOf } from "@/lib/cart";
import type { Group } from "./GroupPanel";
import { Kolam } from "./Kolam";

export type BillStage = "ask" | "placing" | "placed";
type Props = { preview: Preview; group?: Group; stage: BillStage; onConfirm: () => void; onClose: () => void };

const DAY = { day: "numeric", month: "short", year: "numeric" } as const;
const TIME = { hour: "numeric", minute: "2-digit" } as const;

/**
 * The order summary as a printed bill, fed out of a slot in the middle of the screen.
 * It is stamped only when the server reports the order, never on the tap itself.
 */
export function Bill({ preview: p, group, stage, onConfirm, onClose }: Props) {
  const box = useRef<HTMLDialogElement>(null);
  const done = useRef(onClose);
  useEffect(() => { done.current = onClose; });
  useEffect(() => { const d = box.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  useEffect(() => {
    if (stage !== "placed") return;
    const t = setTimeout(() => done.current(), 2200);
    return () => clearTimeout(t);
  }, [stage]);
  const until = new Date(p.expires_at);
  // Shown only when it adds up to this bill: a friend may have changed the cart a second ago.
  const friends = group?.members.filter((m) => m.share > 0) ?? [];
  const split = group && friends.length > 0 && friends.reduce((n, m) => n + m.share, group.hostShare) === p.total ? [...friends.map((m) => ({ name: m.name, share: m.share })), ...(group.hostShare > 0 ? [{ name: "You", share: group.hostShare }] : [])] : [];
  const places = byPlace(p);
  const count = p.items.reduce((n, i) => n + i.quantity, 0);

  return (
    <dialog className={`bill-box ${stage}`} ref={box} aria-labelledby="bill-title" onClose={() => { if (!box.current?.open) onClose(); }}
      onClick={(e) => { if (e.target === e.currentTarget) box.current?.close(); }}>
      <div className="slot" aria-hidden="true" />
      <div className="feed" style={{ "--lines": 12 + (p.items.length + split.length + (places.length > 1 ? places.length + 2 : 0)) * 2 } as CSSProperties}>
        <div className="feed-window">
          <section className="receipt">
            <header><Kolam /><h2 id="bill-title">{places.length > 1 ? "Group order" : places[0]?.name}</h2><p>Ordered with Twiggy</p></header>
            <p className="receipt-row"><span>{until.toLocaleDateString("en-IN", DAY)}</span><span>Arrives in {p.eta_minutes} min</span></p>
            <table>
              <thead><tr><th scope="col">Item</th><th scope="col">Qty</th><th scope="col">Rate</th><th scope="col">Amount</th></tr></thead>
              {places.map((r) => <tbody key={r.id}>{places.length > 1 && <tr><th scope="rowgroup" colSpan={3}>{r.name}</th><th>{r.total}</th></tr>}
                {r.items.map((i) => <tr key={i.dish_id}><td>{i.name}</td><td>{i.quantity}</td><td>{i.unit_price}</td><td>{i.line_total}</td></tr>)}</tbody>)}
            </table>
            <p className="receipt-row"><span>{count} item{count > 1 ? "s" : ""}</span><span>Taxes and delivery included</span></p>
            <p className="receipt-total"><span>Total</span><b>₹{p.total}</b></p>
            {split.length > 0 && <div className="receipt-split"><small>Who pays what</small>{split.map((s, i) => <p className="receipt-row" key={i}><span>{s.name}</span><span>₹{s.share}</span></p>)}</div>}
            {p.warnings.map((w) => <p className="warn" key={w}>{w}</p>)}
            {p.needs_second_confirmation && <p className="warn">This is above ₹2,000, so Genie will ask you once more.</p>}
            {places.length > 1 && <p className="muted">One yes places {places.length} orders, from {listOf(places.map((r) => r.name))}. Each comes with its own delivery.</p>}
            <p className="receipt-to"><small>Deliver to</small>{p.delivery_address}</p>
            {stage === "placed"
              ? <p className="stamp" role="status">Order placed</p>
              : <div className="receipt-ask">
                  <button className="button wide" disabled={stage === "placing"} onClick={onConfirm}>{stage === "placing" ? "Placing your order…" : `Place order for ₹${p.total}`}</button>
                  <button className="link" disabled={stage === "placing"} onClick={() => box.current?.close()}>Change something</button>
                  <small>Nothing is ordered until you tap. Valid until {until.toLocaleTimeString("en-IN", TIME)}.</small>
                </div>}
          </section>
        </div>
      </div>
    </dialog>
  );
}
