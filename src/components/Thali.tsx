import type { CSSProperties } from "react";
import { Photo } from "./Photo";

/** The cart as a steel thali: one bowl for each dish. The list below it says the same in words. */
export function Thali({ items }: { items: { id: string; name: string }[] }) {
  const shown = items.slice(0, 7);
  const ring = shown.length === 1 ? 0 : 28;
  return (
    <div className="thali" aria-hidden="true" style={{ "--bowl": shown.length < 2 ? "62%" : shown.length < 4 ? "38%" : shown.length < 6 ? "30%" : "24%" } as CSSProperties}>
      {shown.map((d, i) => {
        const a = (i / shown.length) * 2 * Math.PI - Math.PI / 2;
        return <span className="bowl" key={d.id} style={{ left: `${(50 + ring * Math.cos(a)).toFixed(2)}%`, top: `${(50 + ring * Math.sin(a)).toFixed(2)}%` }}><Photo name={d.name} small /></span>;
      })}
    </div>
  );
}
