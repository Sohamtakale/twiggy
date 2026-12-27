import { ALLERGEN_NAMES, DIET_NAMES } from "@/lib/diets";

export type Guest = { name: string; diet: string; allergens: string[] };
type Props = { people: Guest[]; min: number; onChange: (people: Guest[]) => void; /** What to call "no restriction". */ anyDiet?: string };

/** One row for each person: name, diet and allergies. The first is the user, whose answers come from their profile. */
export function GuestRows({ people, min, onChange, anyDiet }: Props) {
  const change = (i: number, next: Partial<Guest>) => onChange(people.map((p, n) => (n === i ? { ...p, ...next } : p)));
  return (
    <ul>{people.map((p, i) => (
      <li key={i}>
        {i === 0 ? <b>You</b> : <input aria-label={`Name of guest ${i}`} placeholder={`Friend ${i}`} maxLength={30} value={p.name} onChange={(e) => change(i, { name: e.target.value })} />}
        <select aria-label={`Diet of ${p.name || `guest ${i}`}`} value={p.diet} disabled={i === 0} onChange={(e) => change(i, { diet: e.target.value })}>
          {DIET_NAMES.map(([v, name]) => <option key={v} value={v}>{v === "nonveg" && i > 0 && anyDiet ? anyDiet : name}</option>)}</select>
        <details><summary>{p.allergens.length ? `No ${p.allergens.map((a) => a.replace("_", " ")).join(", ")}` : "No allergies"}</summary>
          {i === 0 ? <small>These come from your profile.</small> : <div className="chips">{ALLERGEN_NAMES.map(([v, name]) => <label className="chip" key={v}><input type="checkbox" checked={p.allergens.includes(v)} onChange={(e) => change(i, { allergens: e.target.checked ? [...p.allergens, v] : p.allergens.filter((a) => a !== v) })} />{name}</label>)}</div>}</details>
        {i > 0 && people.length > min && <button type="button" className="link danger" aria-label={`Remove ${p.name || `guest ${i}`}`} onClick={() => onChange(people.filter((_, n) => n !== i))}>Remove</button>}
      </li>))}</ul>
  );
}
