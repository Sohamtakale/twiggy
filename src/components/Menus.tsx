"use client";
import { useEffect, useRef, useState } from "react";
import type { Cart } from "@/agent/types";
import type { CartView } from "@/domain/cart";
import type { getMenu, searchRestaurants } from "@/domain/search";
import { toSnake } from "@/lib/case";
import { api, messageOf } from "@/lib/client";
import { groupMenu, type MenuDish } from "@/lib/dishes";
import { MenuCard, MenuCover } from "./MenuCard";

type Menu = Awaited<ReturnType<typeof getMenu>>;
type Places = Awaited<ReturnType<typeof searchRestaurants>>["restaurants"];
export type MenuView = { kind: "rack" } | { kind: "menu"; id: string } | { kind: "find"; name: string };
/** A friend in a group order uses other addresses, and cannot check out. */
export type GuestMenus = { base: string; onQuantity: (dishId: string, quantity: number) => Promise<unknown> };
type Props = { view: MenuView; cart: Cart; busy: boolean; /** A group cart takes dishes from every restaurant. */ mixed?: boolean; onView: (v: MenuView | null) => void } & (
  { guest: GuestMenus; onCart?: never; onCheckout?: never } | { guest?: never; onCart: (c: Cart) => void; onCheckout: () => void });

/** The restaurant's menus: a rack of covers to choose from, and the menu that opens. */
export function Menus({ view, cart, busy, mixed, onView, onCart, onCheckout, guest }: Props) {
  const base = guest?.base ?? "/api";
  const box = useRef<HTMLDialogElement>(null);
  const [places, setPlaces] = useState<Places | null>(null);
  const [cuisine, setCuisine] = useState("");
  const [menu, setMenu] = useState<Menu | null>(null);
  const [open, setOpen] = useState(false);
  const [swap, setSwap] = useState<MenuDish | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { const d = box.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);

  const target = view.kind === "menu" ? view.id : view.kind === "find" ? view.name : "";
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    setError(""); setMenu(null); setOpen(false); setSwap(null);
    (async () => {
      if (view.kind === "rack") {
        const found = await api<{ restaurants: Places }>(`${base}/restaurants?limit=50&sortBy=rating`);
        if (live) setPlaces(found.restaurants);
        return;
      }
      let id = target;
      if (view.kind === "find") {
        const found = await api<{ restaurants: Places }>(`${base}/restaurants?limit=50&query=${encodeURIComponent(target)}`);
        const match = found.restaurants.find((r) => r.name === target);
        if (!match) throw new Error(`The menu for ${target} is not available right now.`);
        id = match.id;
      }
      const next = await api<Menu>(`${base}/restaurants/${id}/menu`);
      if (!live) return;
      setMenu(next);
      timer = setTimeout(() => setOpen(true), 350); // the cover is seen before it opens
    })().catch((e) => { if (live) setError(messageOf(e)); });
    return () => { live = false; clearTimeout(timer); };
  }, [view.kind, target, base]);

  const quantity = new Map(cart.items.map((i) => [i.dish_id, i.quantity]));
  async function change(d: MenuDish, n: number, replaceCart = false) {
    if (!guest && !mixed && n > 0 && !replaceCart && cart.restaurant && menu && cart.restaurant.id !== menu.restaurant.id) return setSwap(d);
    setSaving(true); setError(""); setSwap(null);
    try {
      if (guest) return void await guest.onQuantity(d.id, n);
      const next = quantity.has(d.id) ? await api<CartView>("/api/cart", "PATCH", { dishId: d.id, quantity: n }) : await api<CartView>("/api/cart", "POST", { dishId: d.id, replaceCart });
      onCart!(toSnake(next) as Cart);
    } catch (e) { setError(messageOf(e)); } finally { setSaving(false); }
  }
  const off = busy || saving;
  const count = cart.items.reduce((n, i) => n + i.quantity, 0);
  const here = mixed || guest || cart.restaurant?.id === menu?.restaurant.id;
  const cuisines = [...new Set(places?.map((p) => p.cuisine))].sort();

  return (
    <dialog className="menus" ref={box} aria-label={menu ? `Menu of ${menu.restaurant.name}` : "Menus near you"} onClose={() => { if (!box.current?.open) onView(null); }}
      onClick={(e) => { if (e.target === e.currentTarget) box.current?.close(); }}>
      <div className="menus-top">
        {view.kind === "rack" ? <h2>Pick up a menu</h2> : <button className="link" onClick={() => onView({ kind: "rack" })}>All menus</button>}
        <button className="link" onClick={() => box.current?.close()}>Close</button>
      </div>
      {error && <p className="error menus-error" role="alert">{error}</p>}

      {view.kind === "rack" && (places ? <>
        <div className="chips"><button className="chip" aria-pressed={cuisine === ""} onClick={() => setCuisine("")}>All</button>
          {cuisines.map((c) => <button className="chip" key={c} aria-pressed={cuisine === c} onClick={() => setCuisine(c)}>{c}</button>)}</div>
        <ul className="rack">{places.filter((p) => !cuisine || p.cuisine === cuisine).map((p) => (
          <li key={p.id}><button className="rack-card" onClick={() => onView({ kind: "menu", id: p.id })} aria-label={`Open the menu of ${p.name}, ${p.cuisine}, rated ${p.rating}`}>
            <span className="rack-page">{p.dishes.slice(0, 4).map((d) => <span key={d.id}>{d.name}</span>)}</span>
            <MenuCover place={p}><small>★ {p.rating}</small></MenuCover></button></li>))}</ul>
        {places.length === 0 && <p>No open restaurant here suits your profile right now.</p>}
      </> : !error && <p>Fetching the menus…</p>)}

      {view.kind !== "rack" && !menu && !error && <p>Fetching the menu…</p>}
      {menu && <>
        <div className={`folio-wrap ${open ? "open" : ""}`}>
          <MenuCard place={menu.restaurant} note="Prices include everything. Dishes that break your diet or allergy rules are crossed out. Photos show the kind of dish, not the exact plate."
            entries={groupMenu(menu.dishes.map((d) => ({ ...d, blocked: d.orderable ? null : d.blockedReasons.join(". ") })))}
            action={(d) => { const n = quantity.get(d.id) ?? 0; return n === 0
              ? <button className="button small" disabled={off} onClick={() => change(d, 1)} aria-label={`Add ${d.name}, ₹${d.price}`}>Add</button>
              : <span className="stepper"><button disabled={off} aria-label={`One less ${d.name}`} onClick={() => change(d, n - 1)}>−</button><output aria-label="Quantity">{n}</output><button disabled={off || n >= (guest ? 10 : 50)} aria-label={`One more ${d.name}`} onClick={() => change(d, n + 1)}>+</button></span>; }} />
        </div>
        {guest ? count > 0 && <div className="menus-bar"><span>Your share <b>₹{cart.total}</b></span><button className="button small" onClick={() => box.current?.close()}>Done</button></div>
          : swap ? <div className="menus-bar" role="alert"><span>Your cart has dishes from {cart.restaurant?.name}. Empty it and start here?</span><span className="row"><button className="button small" disabled={off} onClick={() => change(swap, 1, true)}>Start new cart</button><button className="link" onClick={() => setSwap(null)}>Keep my cart</button></span></div>
          : here && count > 0 && <div className="menus-bar"><span>{count} item{count > 1 ? "s" : ""}, <b>₹{cart.total}</b></span><button className="button small" disabled={off} onClick={() => { box.current?.close(); onCheckout!(); }}>Review order</button></div>}
      </>}
    </dialog>
  );
}
