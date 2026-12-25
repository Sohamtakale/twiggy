"use client";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { allergenName, coverOf, type MenuDish, type MenuEntry } from "@/lib/dishes";
import { Spice, VegMark } from "./DishCards";
import { Kolam } from "./Kolam";
import { Photo } from "./Photo";

export type MenuPlace = { name: string; cuisine: string; city: string; rating: number; openHours: string };
type Props = { place: MenuPlace; entries: MenuEntry[]; note?: string; action?: (dish: MenuDish) => ReactNode };

export function MenuCover({ place, children }: { place: Pick<MenuPlace, "name" | "cuisine">; children?: ReactNode }) {
  return (
    <span className="cover" style={{ "--cover": coverOf(place.cuisine) } as CSSProperties}>
      <span className="cover-frame"><Kolam /><b>{place.name}</b><span>{place.cuisine}</span>{children}</span>
    </span>
  );
}

/**
 * A folding menu. The right page lists the dishes. Pointing at one blurs the others and
 * puts its photo and sizes on the left page, or in a sheet on a phone. `--open` goes from 0 to 1.
 */
export function MenuCard({ place, entries, note, action }: Props) {
  const [active, setActive] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false);
  const wait = useRef<ReturnType<typeof setTimeout>>(undefined);
  const detail = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => () => clearTimeout(wait.current), []);
  const entry = entries.find((e) => e.base === active);

  function point(base: string) {
    clearTimeout(wait.current);
    wait.current = setTimeout(() => { setActive(base); setPinned(false); }, 70); // a pointer passing through should not flicker
  }
  function close() { clearTimeout(wait.current); setActive(null); setPinned(false); opener.current?.focus({ preventScroll: true }); }

  return (
    <div className={`folio ${entry ? "spot" : ""}`}
      onPointerLeave={(e) => { if (e.pointerType === "mouse" && !pinned) { clearTimeout(wait.current); setActive(null); } }}
      onKeyDown={(e) => { if (e.key === "Escape" && entry) { e.preventDefault(); e.stopPropagation(); close(); } }}>
      <div className="page page-left">
        <div className="page-idle"><Kolam /><h3>{place.name}</h3><p>{place.cuisine}, {place.city}</p><p>★ {place.rating}, open {place.openHours}</p>{note && <p className="page-note">{note}</p>}</div>
      </div>
      <div className="page page-right">
        <h3>{place.name}</h3>
        <ul className="entries">{entries.map((e) => (
          <li key={e.base}>
            <button type="button" className={`entry ${e.base === active ? "hot" : ""} ${e.blocked ? "blocked" : ""}`} aria-expanded={e.base === active}
              onPointerEnter={(ev) => { if (ev.pointerType === "mouse") point(e.base); }}
              onClick={(ev) => { clearTimeout(wait.current); opener.current = ev.currentTarget; setActive(e.base); setPinned(true); requestAnimationFrame(() => detail.current?.focus({ preventScroll: true })); }}>
              <VegMark type={e.vegType} /><span className="entry-name">{e.base}</span><span className="leader" /><span className="entry-price">₹{e.from}</span>
              <small>{e.blocked ? e.sizes[0]!.blocked : e.sizes.length > 1 ? `${new Set(e.sizes.map((s) => s.size)).size > 1 ? [...new Set(e.sizes.map((s) => s.size))].join(", ") : `${e.sizes.length} choices`}` : e.sizes[0]!.size}</small>
            </button>
          </li>))}</ul>
      </div>
      {entry && (
        <section className="detail" key={entry.base} ref={detail} tabIndex={-1} aria-label={entry.base}>
          <button type="button" className="detail-close" onClick={close} aria-label="Close dish">×</button>
          <Photo name={entry.base} />
          <div className="detail-body">
            <h4><VegMark type={entry.vegType} /> {entry.base}</h4>
            <ul className="sizes">{entry.sizes.map((s) => (
              <li key={s.id} className={s.blocked ? "blocked" : ""}>
                <span><b>{s.size}</b> <span className="muted">★ {s.rating}</span><small>{s.blocked ?? (s.allergens.length ? `Contains ${s.allergens.map(allergenName).join(", ")}` : "No listed allergens")}</small></span>
                <span className="size-facts"><Spice level={s.spiceLevel} />{s.etaMinutes !== null && <small>{s.etaMinutes} min</small>}</span>
                <b className="size-price">₹{s.price}</b>
                {!s.blocked && action?.(s)}
              </li>))}</ul>
          </div>
        </section>)}
      <div className="cover-turn" aria-hidden="true"><MenuCover place={place} /></div>
    </div>
  );
}
