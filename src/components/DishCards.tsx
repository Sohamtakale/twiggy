"use client";
import { useEffect, useRef, useState } from "react";
import type { DishCard } from "@/agent/types";
import { tagsFor } from "@/lib/chat-help";
import { flyToCart } from "@/lib/fly";
import { Photo } from "./Photo";

const NAMES = { veg: "Vegetarian", egg: "Contains egg", nonveg: "Non-vegetarian" };

/** The square-and-dot mark printed on every food packet in India. */
export function VegMark({ type }: { type: DishCard["vegType"] }) {
  return <span className={`mark ${type}`} role="img" aria-label={NAMES[type]} title={NAMES[type]} />;
}

export function Spice({ level }: { level: number }) {
  return <span className="spice" role="img" aria-label={`Spice ${level} of 5`}>{[1, 2, 3, 4, 5].map((n) => <i key={n} className={n <= level ? "on" : ""} />)}</span>;
}

export function DishCards({ dishes, onAdd, onMenu, disabled }: { dishes: DishCard[]; onAdd: (d: DishCard) => void; onMenu: (restaurant: string) => void; disabled: boolean }) {
  const tray = useRef<HTMLUListElement>(null);
  const [edge, setEdge] = useState({ start: true, end: true });
  const tags = tagsFor(dishes);
  const look = () => { const t = tray.current; if (t) setEdge({ start: t.scrollLeft < 8, end: t.scrollLeft + t.clientWidth > t.scrollWidth - 8 }); };
  useEffect(() => { look(); const o = new ResizeObserver(look); o.observe(tray.current!); return () => o.disconnect(); }, [dishes.length]);
  const slide = (by: number) => tray.current?.scrollBy({ left: by * 240, behavior: "smooth" });
  return (
    <div className="tray">
      <ul className="dishes" ref={tray} onScroll={look} aria-label="Dishes">{dishes.map((d) => (
        <li key={d.id}>
          <span className="dish-photo"><Photo name={d.name} />{tags[d.id] && <em>{tags[d.id]}</em>}</span>
          <div className="dish-name"><VegMark type={d.vegType} /><b>{d.name}</b></div>
          <button className="link dish-place" onClick={() => onMenu(d.restaurant)} aria-label={`Open the menu of ${d.restaurant}`}>{d.restaurant}</button>
          <p className="dish-facts"><Spice level={d.spice} /><span>{d.eta} min</span><span>★ {d.rating}</span></p>
          <div className="dish-buy"><b>₹{d.price}</b><button className="button small" disabled={disabled} onClick={(e) => { flyToCart(e.currentTarget.closest("li")!.querySelector("img")); onAdd(d); }} aria-label={`Add ${d.name} from ${d.restaurant}`}>Add</button></div>
        </li>))}
      </ul>
      {!edge.start && <button className="tray-go back" onClick={() => slide(-1)} aria-label="Earlier dishes">‹</button>}
      {!edge.end && <button className="tray-go" onClick={() => slide(1)} aria-label="More dishes">›</button>}
    </div>
  );
}
