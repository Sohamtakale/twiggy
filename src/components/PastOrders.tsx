"use client";
import { useState } from "react";
import type { OrderInfo } from "@/agent/types";
import { toSnake } from "@/lib/case";
import { api, messageOf } from "@/lib/client";
import { OrderAgain } from "./OrderAgain";
import { OrderTracker } from "./OrderTracker";

type Row = { orderId: string; restaurant: string; total: number; day: string };

export function PastOrders({ orders }: { orders: Row[] }) {
  if (orders.length === 0) return <p className="muted">Your orders will appear here.</p>;
  return <ul className="orders">{orders.map((o) => <PastOrder key={o.orderId} order={o} />)}</ul>;
}

function PastOrder({ order: o }: { order: Row }) {
  const [full, setFull] = useState<OrderInfo | null>(null);
  const [error, setError] = useState("");
  async function open(isOpen: boolean) {
    if (!isOpen || full) return;
    setError("");
    try { setFull(toSnake(await api(`/api/orders/${o.orderId}`)) as OrderInfo); } catch (e) { setError(messageOf(e)); }
  }
  return (
    <li><details onToggle={(e) => open(e.currentTarget.open)}>
      <summary><span>{o.restaurant}<small>{o.day}</small></span><b>₹{o.total}</b></summary>
      {error ? <p className="error" role="alert">{error}</p> : !full ? <p className="muted">Finding the bill…</p> : <OrderTracker initial={full} items />}
      <OrderAgain orderId={o.orderId} onCart={(_, skipped) => { location.href = `/chat?review=1${skipped.length ? `&skipped=${encodeURIComponent(skipped.join(", "))}` : ""}`; }} />
    </details></li>
  );
}
