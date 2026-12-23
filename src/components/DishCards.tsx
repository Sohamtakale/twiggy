import type { DishCard } from "@/agent/types";

const NAMES = { veg: "Vegetarian", egg: "Contains egg", nonveg: "Non-vegetarian" };

/** The square-and-dot mark printed on every food packet in India. */
export function VegMark({ type }: { type: DishCard["vegType"] }) {
  return <span className={`mark ${type}`} role="img" aria-label={NAMES[type]} title={NAMES[type]} />;
}

function Spice({ level }: { level: number }) {
  return <span className="spice" role="img" aria-label={`Spice ${level} of 5`}>{[1, 2, 3, 4, 5].map((n) => <i key={n} className={n <= level ? "on" : ""} />)}</span>;
}

export function DishCards({ dishes, onAdd, disabled }: { dishes: DishCard[]; onAdd: (d: DishCard) => void; disabled: boolean }) {
  return (
    <ul className="dishes">{dishes.map((d) => (
      <li key={d.id}>
        <div className="dish-name"><VegMark type={d.vegType} /><b>{d.name}</b></div>
        <p className="muted">{d.restaurant}</p>
        <p className="dish-facts"><Spice level={d.spice} /><span>{d.eta} min</span><span>★ {d.rating}</span></p>
        <div className="dish-buy"><b>₹{d.price}</b><button className="button small" disabled={disabled} onClick={() => onAdd(d)} aria-label={`Add ${d.name} from ${d.restaurant}`}>Add</button></div>
      </li>))}
    </ul>
  );
}
