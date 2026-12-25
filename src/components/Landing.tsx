"use client";
import { useState } from "react";
import { allergenName, groupMenu, type MenuDish } from "@/lib/dishes";
import { VegMark } from "./DishCards";
import { MenuCard, type MenuPlace } from "./MenuCard";
import { Photo } from "./Photo";

export type Example = { say: string; reply: string; dish: MenuDish };

/** Pick a sentence and see the dish it leads to, on a plate that turns as the page scrolls. */
export function HeroPlate({ examples }: { examples: Example[] }) {
  const [at, setAt] = useState(0);
  const now = examples[at];
  if (!now) return null;
  return (
    <div className="hero-plate" data-scroll="pass">
      <div className="plate"><div className="plate-food" key={now.dish.id}><Photo name={now.dish.name} /></div></div>
      <div className="hero-talk">
        <div className="says" role="group" aria-label="Example requests">{examples.map((e, i) => (
          <button key={e.say} className="say" aria-pressed={i === at} onClick={() => setAt(i)} onPointerEnter={(ev) => { if (ev.pointerType === "mouse") setAt(i); }}>{e.say}</button>))}</div>
        <div className="hero-ticket" aria-live="polite" key={now.say}><p>{now.reply}</p><p className="hero-dish"><VegMark type={now.dish.vegType} /><b>{now.dish.name}</b><b>₹{now.dish.price}</b></p></div>
      </div>
    </div>
  );
}

/** A real menu from the dataset that opens on scroll. The switches show what the allergy rules do to it. */
export function MenuStage({ place, dishes }: { place: MenuPlace; dishes: MenuDish[] }) {
  const [avoid, setAvoid] = useState<string[]>([]);
  const [veg, setVeg] = useState(false);
  const checked = dishes.map((d) => {
    const hit = d.allergens.filter((a) => avoid.includes(a)).map((a) => `Contains ${allergenName(a)}`);
    if (veg && d.vegType !== "veg") hit.unshift("Not vegetarian");
    return { ...d, blocked: hit.length ? hit.join(", ") : null };
  });
  const listed = [...new Set(dishes.flatMap((d) => d.allergens))].sort().slice(0, 4);
  const out = checked.filter((d) => d.blocked).length;
  return (
    <section className="menu-stage" data-scroll="pin">
      <div className="menu-stage-pin">
        <div className="menu-stage-text">
          <h2>The menu already knows what you can't eat</h2>
          <p>Tell it once. Unsafe dishes are crossed out here, and the server refuses them if anyone tries to order one.</p>
          <div className="chips" role="group" aria-label="Try a food rule">
            <button className="chip" aria-pressed={veg} onClick={() => setVeg(!veg)}>Vegetarian</button>
            {listed.map((a) => <button className="chip" key={a} aria-pressed={avoid.includes(a)} onClick={() => setAvoid(avoid.includes(a) ? avoid.filter((x) => x !== a) : [...avoid, a])}>No {allergenName(a)}</button>)}
          </div>
          <p className="menu-count" role="status">{dishes.length - out} of {dishes.length} dishes left for you</p>
        </div>
        <div className="folio-wrap by-scroll"><MenuCard place={place} entries={groupMenu(checked)} note="Prices include everything." /></div>
      </div>
    </section>
  );
}
