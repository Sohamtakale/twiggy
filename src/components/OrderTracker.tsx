"use client";
import { useEffect, useState } from "react";
import type { OrderInfo } from "@/agent/types";
import { api, messageOf } from "@/lib/client";

const STEPS = [["PLACED", "Placed"], ["ACCEPTED", "Accepted"], ["PREPARING", "Cooking"], ["OUT_FOR_DELIVERY", "On the way"], ["DELIVERED", "Delivered"]] as const;

/** Follows an order live. The server pushes each status change. */
export function OrderTracker({ initial }: { initial: OrderInfo }) {
  const [order, setOrder] = useState(initial);
  const [error, setError] = useState("");
  const finished = order.status === "DELIVERED" || order.status === "CANCELLED";
  useEffect(() => {
    if (finished) return;
    const source = new EventSource(`/api/orders/${initial.order_id}/stream`);
    source.onmessage = (e) => { const next = JSON.parse(e.data); if (next.order_id) setOrder(next); };
    return () => source.close();
  }, [initial.order_id, finished]);
  const at = STEPS.findIndex(([s]) => s === order.status);
  return (
    <section className="ticket" aria-label={`Order from ${order.restaurant}`}>
      <div className="ticket-head"><b>{order.restaurant}</b><span>₹{order.total}</span></div>
      {order.status === "CANCELLED" ? <p>This order was cancelled.</p> : (
        <ol className="steps" aria-live="polite">{STEPS.map(([s, name], i) => (
          <li key={s} className={i < at || order.status === "DELIVERED" ? "past" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>{name}</li>))}</ol>
      )}
      {order.can_cancel && <button className="link danger" onClick={() => api(`/api/orders/${order.order_id}/cancel`, "POST", {}).then(() => setOrder({ ...order, status: "CANCELLED", can_cancel: false })).catch((e) => setError(messageOf(e)))}>Cancel order</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
