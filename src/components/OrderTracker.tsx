"use client";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { OrderInfo } from "@/agent/types";
import { api, messageOf } from "@/lib/client";

const STEPS = [["PLACED", "Placed"], ["ACCEPTED", "Accepted"], ["PREPARING", "Cooking"], ["OUT_FOR_DELIVERY", "On the way"], ["DELIVERED", "Delivered"]] as const;

function Scooter() {
  return (
    <svg viewBox="0 0 64 44">
      <rect className="box" x="4" y="8" width="18" height="15" rx="2" />
      <path className="body" d="M6 27h19c5 0 6 5 11 5h8L41 10h-5V6h9l5 21c6 0 9 3 10 8h-9a8 8 0 0 0-15 3H22A8 8 0 0 0 7 35c-3-2-3-6-1-8Z" />
      <circle className="wheel" cx="15" cy="37" r="5" /><circle className="wheel" cx="52" cy="37" r="5" />
    </svg>
  );
}

/** The road and the five steps. Also shown to friends in a group order. */
export function OrderRoad({ status }: { status: string }) {
  const at = STEPS.findIndex(([s]) => s === status);
  const finished = status === "DELIVERED";
  return (<>
    <div className="road" aria-hidden="true" style={{ "--at": Math.max(0, at) / (STEPS.length - 1) } as CSSProperties}><span className={`scooter ${finished ? "" : "riding"}`}><Scooter /></span></div>
    <ol className="steps" aria-live="polite">{STEPS.map(([s, name], i) => (
      <li key={s} className={i < at || finished ? "past" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>{name}</li>))}</ol>
  </>);
}

/** Minutes left on the promised delivery time. The simulator plays that time faster than a clock. */
function Countdown({ order: o }: { order: OrderInfo }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { const tick = () => setNow(Date.now()); tick(); const t = setInterval(tick, 1000); return () => clearInterval(t); }, []);
  if (now === null || !o.arrives_at) return null;
  const start = Date.parse(o.placed_at), whole = Date.parse(o.arrives_at) - start;
  const left = Math.ceil(o.eta_minutes * Math.min(1, Math.max(0, 1 - (now - start) / whole)));
  const speed = (o.eta_minutes * 60_000) / whole;
  return <p className="countdown"><b>{left > 0 ? `${left} min away` : "At your door"}</b>{speed > 1.5 && <small>Demo speed: {o.eta_minutes} minutes play in about {Math.max(1, Math.round(whole / 60_000))}.</small>}</p>;
}

/** Follows an order live. The server pushes each status change. */
export function OrderTracker({ initial, items = false, after }: { initial: OrderInfo; items?: boolean; after?: ReactNode }) {
  const [order, setOrder] = useState(initial);
  const [error, setError] = useState("");
  const finished = order.status === "DELIVERED" || order.status === "CANCELLED";
  useEffect(() => {
    if (finished) return;
    const source = new EventSource(`/api/orders/${initial.order_id}/stream`);
    source.onmessage = (e) => { const next = JSON.parse(e.data); if (next.order_id) setOrder(next); };
    return () => source.close();
  }, [initial.order_id, finished]);
  return (
    <section className="ticket" aria-label={`Order from ${order.restaurant}`}>
      <div className="ticket-head"><b>{order.restaurant}</b><span>₹{order.total}</span></div>
      {items && order.items.map((i) => <div className="ticket-line" key={i.dish_id}><span>{i.quantity} × {i.name}</span><span>₹{i.unit_price * i.quantity}</span></div>)}
      {order.status === "CANCELLED" ? <p>This order was cancelled.</p> : (<>
        {order.status === "DELIVERED" ? <p className="countdown"><b>Delivered. Enjoy your food!</b></p> : <Countdown order={order} />}
        <OrderRoad status={order.status} />
      </>)}
      {order.can_cancel && <button className="link danger" onClick={() => api(`/api/orders/${order.order_id}/cancel`, "POST", {}).then(() => setOrder({ ...order, status: "CANCELLED", can_cancel: false })).catch((e) => setError(messageOf(e)))}>Cancel order</button>}
      {error && <p className="error" role="alert">{error}</p>}
      {finished && after}
    </section>
  );
}
