"use client";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { normalizeAllergens, violations, type Diet } from "@/domain/constraints";
import type { SampleMenu, Taste } from "@/domain/taste";
import { api, messageOf } from "@/lib/client";
import { ALLERGEN_NAMES as ALLERGENS, DIET_NAMES as DIETS } from "@/lib/diets";
import { groupMenu } from "@/lib/dishes";
import { useReady } from "@/lib/ready";
import { CITIES as CENTRES, type City } from "@/domain/geo";
import { addressLine, AddressPicker, checkAddress, type Address } from "./AddressPicker";
import { AllergenIcon } from "./AllergenIcon";
import { MenuCard } from "./MenuCard";
import { Photo } from "./Photo";

const CITIES = Object.keys(CENTRES) as City[];
const BUDGETS = [200, 300, 500, 1000];
const DIET_CARDS: Record<Diet, { dish: string; hint: string }> = {
  veg: { dish: "Paneer Butter Masala", hint: "No meat, fish or egg" },
  jain: { dish: "Jeera Rice", hint: "Only Jain-friendly dishes" },
  eggetarian: { dish: "Egg Biryani", hint: "Veg dishes and egg" },
  nonveg: { dish: "Butter Chicken", hint: "Nothing left out" },
};
type Values = { diet: string; allergens: string[]; city: City; addressLine: string; lat: number; lng: number; budget: number | null };

/** The menu closes and opens again whenever a different one is put on the table. */
function OpeningMenu({ menu, children }: { menu: SampleMenu; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { const t = setTimeout(() => setOpen(true), 450); return () => clearTimeout(t); }, [menu.id]);
  return <div className={`folio-wrap solo ${open ? "open" : ""}`}>{children}</div>;
}

/**
 * The profile, with a real menu beside it that reacts to every choice.
 * The preview runs `violations`, the same function the server uses to refuse a dish.
 */
export function ProfileForm({ profile, taste, intro, children }: { profile: Values | null; taste: Taste; intro: ReactNode; children?: ReactNode }) {
  const known = ALLERGENS.map(([id]) => id as string);
  const [state, setState] = useState<"idle" | "busy" | "saved">("idle");
  const ready = useReady(); // locks the form, because an allergy ticked before React starts would be lost
  const [error, setError] = useState("");
  const [diet, setDiet] = useState((profile?.diet ?? "veg") as Diet);
  const [allergens, setAllergens] = useState(profile?.allergens.filter((a) => known.includes(a)) ?? []);
  const [other, setOther] = useState(profile?.allergens.filter((a) => !known.includes(a)).join(", ") ?? "");
  const [city, setCity] = useState<City>(profile?.city ?? "Bengaluru");
  // A pin exactly on the city centre was never set by a person.
  const [address, setAddress] = useState<Address>({ street: profile?.addressLine ?? "", flat: "", pin: profile && (profile.lat !== CENTRES[profile.city].lat || profile.lng !== CENTRES[profile.city].lng) ? { lat: profile.lat, lng: profile.lng } : null });
  const [addressProblem, setAddressProblem] = useState("");
  const [budget, setBudget] = useState(profile?.budget ? String(profile.budget) : "");
  const [page, setPage] = useState(0);

  const all = useMemo(() => [...allergens, ...other.split(",").map((s) => s.trim()).filter(Boolean)], [allergens, other]);
  const rules = useMemo(() => ({ diet, allergens: normalizeAllergens(all) }), [diet, all]);
  const [left, total] = useMemo(() => {
    const here = taste.tally.filter((d) => d.city === city);
    const sum = (rows: typeof here) => rows.reduce((n, d) => n + d.count, 0);
    return [sum(here.filter((d) => violations(d, rules).length === 0)), sum(here)];
  }, [taste, city, rules]);
  const menus = taste.menus.filter((m) => m.city === city);
  const menu = menus[page % Math.max(1, menus.length)];
  const entries = useMemo(() => menu ? groupMenu(menu.dishes.map((d) => ({ ...d, blocked: violations(d, rules).map((v) => v.message).join(". ") || null }))) : [], [menu, rules]);

  function chooseCity(c: City) { setCity(c); setPage(0); }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setState("busy"); setError("");
    if (addressProblem) { setState("idle"); return document.querySelector(".where")?.scrollIntoView({ block: "center" }); }
    const spot = await checkAddress(address, city);
    if (spot.problem) { setAddressProblem(spot.problem); setState("idle"); return document.querySelector(".where")?.scrollIntoView({ block: "center" }); }
    chooseCity(spot.city); setAddress({ ...address, pin: spot.pin });
    try {
      await api("/api/profile", "PUT", { diet, allergens: all, city: spot.city, addressLine: addressLine(address, spot.city), ...spot.pin, budget: budget ? Number(budget) : null });
      if (!profile) location.href = "/chat"; else setState("saved");
    } catch (err) { setError(messageOf(err)); setState("idle"); }
  }

  const count = <><b key={left}>{left}</b> of {total} dishes in {city} fit your rules</>;
  return (
    <div className="setup">
      <main className="setup-main">
        {intro}
        <form className="form setup-form" method="post" onSubmit={submit} onChange={() => setState("idle")}>
          <fieldset disabled={!ready}><legend>What do you eat?</legend><div className="diets">{DIETS.map(([id, name]) => (
            <label className="diet" key={id}><input type="radio" name="diet" value={id} required checked={diet === id} onChange={() => setDiet(id)} />
              <Photo name={DIET_CARDS[id].dish} small /><span>{name}</span><small>{DIET_CARDS[id].hint}</small></label>))}</div></fieldset>
          <fieldset disabled={!ready}><legend>Any allergies?</legend><div className="allergens">{ALLERGENS.map(([id, name]) => (
            <label className="chip" key={id}><input type="checkbox" name="allergens" value={id} checked={allergens.includes(id)} onChange={(e) => setAllergens(e.target.checked ? [...allergens, id] : allergens.filter((a) => a !== id))} /><AllergenIcon name={id} /><span>{name}</span></label>))}</div>
            <label className="sub">Anything else<input name="other" placeholder="e.g. fish, mustard" value={other} onChange={(e) => setOther(e.target.value)} /><small>Restaurants label only the seven above, so Genie will warn you about others.</small></label></fieldset>
          <fieldset disabled={!ready}><legend>Where are you?</legend><div className="chips">{CITIES.map((c) => (
            <label className="chip" key={c}><input type="radio" name="city" value={c} checked={city === c} onChange={() => { chooseCity(c); setAddressProblem(""); setAddress({ ...address, street: address.pin ? "" : address.street, pin: null }); }} />{c}</label>))}</div>
            <AddressPicker value={address} city={city} problem={addressProblem} onChange={setAddress} onCity={chooseCity} onProblem={setAddressProblem} /></fieldset>
          <fieldset disabled={!ready}><legend>Usual budget for an order</legend><div className="chips budgets">
            {BUDGETS.map((b) => <button type="button" className="chip" key={b} aria-pressed={budget === String(b)} onClick={() => { setBudget(String(b)); setState("idle"); }}>₹{b}</button>)}
            <button type="button" className="chip" aria-pressed={budget === ""} onClick={() => { setBudget(""); setState("idle"); }}>No limit</button>
            <input name="budget" type="number" min={1} max={100000} placeholder="Other ₹" aria-label="Another budget in rupees" value={budget} onChange={(e) => { setBudget(e.target.value); setState("idle"); }} /></div></fieldset>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="setup-go"><p className="setup-count" aria-hidden="true">{count}</p>
            <div className="row"><button className="button" disabled={state === "busy" || !ready}>{state === "busy" ? "Saving…" : profile ? "Save profile" : "Start ordering"}</button>
              {state === "saved" && <span role="status">Saved. <a href="/chat">Back to chat</a></span>}
              {profile && state === "idle" && <a href="/chat">Back to chat</a>}</div></div>
        </form>
        {children}
      </main>
      <aside className="setup-side" aria-label="What your choices leave on the menu">
        <p className="setup-tally" role="status">{count}</p>
        {menu && <OpeningMenu key={menu.id} menu={menu}><MenuCard place={menu} entries={entries} /></OpeningMenu>}
        <div className="row"><p>Real menus. Change a choice and watch.</p>{menus.length > 1 && <button type="button" className="link" onClick={() => setPage(page + 1)}>Try another menu</button>}</div>
      </aside>
    </div>
  );
}
