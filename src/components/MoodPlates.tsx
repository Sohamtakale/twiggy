import { Photo } from "./Photo";

const MOODS = [
  { name: "Spicy", dish: "Kadai Paneer", ask: "Something spicy" },
  { name: "Light", dish: "Quinoa Salad", ask: "Something light" },
  { name: "Filling", dish: "Veg Thali (Coastal)", ask: "A filling meal" },
  { name: "Quick", dish: "Vada Pav", ask: "Something quick, within 30 minutes" },
  { name: "Sweet", dish: "Gulab Jamun", ask: "A dessert" },
];

export function MoodPlates({ disabled, onPick }: { disabled: boolean; onPick: (ask: string) => void }) {
  return <div className="moods">{MOODS.map((m) => <button key={m.name} type="button" disabled={disabled} onClick={() => onPick(m.ask)}><span className="mood-plate"><Photo name={m.dish} small /></span>{m.name}</button>)}</div>;
}
