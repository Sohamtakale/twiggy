"use client";
import { useRef, useState, type PointerEvent } from "react";
import type { searchRestaurants } from "@/domain/search";
import { api, messageOf } from "@/lib/client";
import { Photo } from "./Photo";

type Places = Awaited<ReturnType<typeof searchRestaurants>>["restaurants"];
type Wish = { id: string; name: string; price: number; etaMinutes: number; restaurant: string };
const RUB = 420; // pixels of rubbing before the genie appears

export const LampArt = () => (
  <svg viewBox="0 0 200 150" aria-hidden="true">
    <g className="smoke"><path d="M22 62C6 44 34 36 20 18" /><path d="M28 60C22 40 48 34 38 8" /></g>
    <path className="brass" d="M20 66c22 2 34 14 52 16 6-14 20-20 36-20s30 6 36 20c10-14 34-16 38 2 4 20-20 30-46 30-6 8-14 12-22 14l10 10H92l10-10C70 122 44 100 20 66Z" />
    <path className="hole" d="M148 88c8-10 24-10 25 0 1 9-11 15-27 16 3-5 3-11 2-16Z" />
    <path className="brass" d="M92 60c2-10 8-12 12-14-3-5 0-9 4-9s7 4 4 9c4 2 10 4 12 14Z" />
    <path className="shine" d="M84 86c6-10 14-13 26-13" />
  </svg>
);

/** Rub the lamp, or press it, for a well-rated dish. The server has already left out anything unsafe for this user. */
export function Lamp({ budget, disabled, onAdd }: { budget: number | null; disabled: boolean; onAdd: (id: string, name: string) => void }) {
  const [rubbed, setRubbed] = useState(0);
  const [wish, setWish] = useState<Wish | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pool = useRef<Wish[] | null>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const total = useRef(0);

  async function grant() {
    if (busy) return;
    setBusy(true); setError(""); total.current = 0; setRubbed(1);
    try {
      pool.current ??= (await api<{ restaurants: Places }>(`/api/restaurants?limit=50&sortBy=rating${budget ? `&maxPrice=${budget}` : ""}`))
        .restaurants.flatMap((r) => r.dishes.filter((d) => d.rating >= 4).map((d) => ({ id: d.id, name: d.name, price: d.price, etaMinutes: d.etaMinutes, restaurant: r.name })));
      const choices = pool.current.filter((d) => d.id !== wish?.id);
      if (choices.length === 0) throw new Error("Nothing fits your profile and budget right now.");
      setWish(choices[Math.floor(Math.random() * choices.length)]!);
    } catch (e) { setError(messageOf(e)); } finally { setBusy(false); setRubbed(0); }
  }
  function rub(e: PointerEvent) {
    if (busy || disabled) return;
    if (last.current) total.current += Math.hypot(e.clientX - last.current.x, e.clientY - last.current.y);
    last.current = { x: e.clientX, y: e.clientY };
    setRubbed(Math.min(1, total.current / RUB));
    if (total.current >= RUB) void grant();
  }

  return (
    <section className="lamp-box" aria-label="Surprise dish">
      <button type="button" className="lamp" style={{ "--rub": rubbed } as React.CSSProperties} disabled={disabled} onClick={grant} onPointerMove={rub}
        onPointerLeave={() => { last.current = null; }} aria-label="Rub the lamp for a surprise dish">
        <LampArt />
      </button>
      {wish ? (
        <div className="wish" key={wish.id} role="status">
          <Photo name={wish.name} small />
          <div><b>{wish.name}</b><small>{wish.restaurant}, {wish.etaMinutes} min, ₹{wish.price}</small>
            <span className="row"><button className="button small" disabled={disabled} onClick={() => onAdd(wish.id, wish.name)}>Add this</button><button className="link" onClick={grant} disabled={busy}>Another wish</button></span></div>
        </div>
      ) : <p><b>Can't decide? Rub the lamp.</b><small>Genie picks a dish rated 4 or more that fits your diet{budget ? ", allergies and budget" : " and allergies"}.</small></p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
