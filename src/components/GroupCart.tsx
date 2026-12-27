import type { ReactNode } from "react";

export type GroupLine = { dishId: string; name: string; restaurant?: string; quantity: number; unitPrice: number };
export type Person = { key: string; name: string; tag?: string; joined?: boolean; items: GroupLine[]; share: number };

/** The group's cart: each person, with their dishes and their share under their name. */
export function GroupCart({ people, controls }: { people: Person[]; controls?: (person: Person, item: GroupLine) => ReactNode }) {
  return (
    <ul className="people">{people.map((p) => (
      <li key={p.key} className={p.items.length ? "" : "choosing"}>
        <div className="person"><span className="initial" aria-hidden="true">{p.name.slice(0, 1).toUpperCase()}</span><h3>{p.name}{p.tag && <small>{p.tag}</small>}</h3>{p.share > 0 && <b>₹{p.share}</b>}</div>
        {p.items.length > 0
          ? <ul>{p.items.map((i) => <li key={i.dishId}><span>{i.quantity} × {i.name}<small>₹{i.unitPrice}{i.restaurant && `, ${i.restaurant}`}</small></span>{controls?.(p, i)}</li>)}</ul>
          : <p className="muted">{p.joined === false ? "Has not opened the link yet" : "Still choosing"}</p>}
      </li>))}
    </ul>
  );
}

export function Stepper({ item, busy, max, onChange }: { item: GroupLine; busy: boolean; max: number; onChange: (quantity: number) => void }) {
  return (
    <span className="stepper">
      <button disabled={busy} aria-label={`One less ${item.name}`} onClick={() => onChange(item.quantity - 1)}>−</button>
      <output aria-label="Quantity">{item.quantity}</output>
      <button disabled={busy || item.quantity >= max} aria-label={`One more ${item.name}`} onClick={() => onChange(item.quantity + 1)}>+</button>
    </span>
  );
}
