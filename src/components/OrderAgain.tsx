"use client";
import { useState } from "react";
import type { CartView } from "@/domain/cart";
import { api, codeOf, messageOf } from "@/lib/client";

/** Refills the cart from a past order. A cart with something in it is only replaced after a second tap. */
export function OrderAgain({ orderId, disabled, onCart }: { orderId: string; disabled?: boolean; onCart: (cart: CartView, skipped: string[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  async function again(replaceCart: boolean) {
    setBusy(true); setError(""); setAsking(false);
    try {
      const r = await api<{ cart: CartView; skipped: string[] }>(`/api/orders/${orderId}/again`, "POST", { replaceCart });
      onCart(r.cart, r.skipped);
    } catch (e) { if (codeOf(e) === "CART_RESTAURANT_CONFLICT") setAsking(true); else setError(messageOf(e)); } finally { setBusy(false); }
  }
  return (
    <>
      {asking ? <span className="row" role="alert"><span>Your cart has other dishes. Empty it?</span><button className="button small" disabled={busy} onClick={() => again(true)}>Yes, order this again</button><button className="link" onClick={() => setAsking(false)}>Keep my cart</button></span>
        : <button className="button quiet small" disabled={busy || disabled} onClick={() => again(false)}>{busy ? "Filling your cart…" : "Order again"}</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
