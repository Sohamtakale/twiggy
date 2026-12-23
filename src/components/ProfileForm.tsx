"use client";
import { useState, type FormEvent } from "react";
import { api, messageOf } from "@/lib/client";
import { useReady } from "@/lib/ready";

const DIETS = [["veg", "Vegetarian"], ["jain", "Jain"], ["eggetarian", "Eggetarian"], ["nonveg", "Everything"]] as const;
const ALLERGENS = [["dairy", "Dairy"], ["gluten", "Gluten"], ["soy", "Soy"], ["peanut", "Peanut"], ["tree_nut", "Tree nuts"], ["egg", "Egg"], ["shellfish", "Shellfish"]] as const;
const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
type Values = { diet: string; allergens: string[]; city: string; addressLine: string; budget: number | null };

export function ProfileForm({ profile }: { profile: Values | null }) {
  const [state, setState] = useState<"idle" | "busy" | "saved">("idle");
  const ready = useReady();
  const [error, setError] = useState("");
  const known = ALLERGENS.map(([id]) => id as string);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setState("busy"); setError("");
    const f = new FormData(e.currentTarget);
    const other = String(f.get("other") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    try {
      await api("/api/profile", "PUT", {
        diet: f.get("diet"), allergens: [...f.getAll("allergens"), ...other], city: f.get("city"),
        addressLine: f.get("addressLine"), budget: f.get("budget") ? Number(f.get("budget")) : null,
      });
      if (!profile) location.href = "/chat"; else setState("saved");
    } catch (err) { setError(messageOf(err)); setState("idle"); }
  }
  return (
    <form className="panel form" method="post" onSubmit={submit} onChange={() => setState("idle")}>
      <fieldset><legend>What do you eat?</legend><div className="chips">{DIETS.map(([id, name]) => (
        <label className="chip" key={id}><input type="radio" name="diet" value={id} required defaultChecked={(profile?.diet ?? "veg") === id} />{name}</label>))}</div></fieldset>
      <fieldset><legend>Any allergies?</legend><div className="chips">{ALLERGENS.map(([id, name]) => (
        <label className="chip" key={id}><input type="checkbox" name="allergens" value={id} defaultChecked={profile?.allergens.includes(id)} />{name}</label>))}</div>
        <label className="sub">Anything else<input name="other" placeholder="e.g. fish, mustard" defaultValue={profile?.allergens.filter((a) => !known.includes(a)).join(", ")} /><small>Restaurants label only the seven above, so Genie will warn you about others.</small></label></fieldset>
      <div className="two">
        <label>City<select name="city" defaultValue={profile?.city ?? "Bengaluru"}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label>Usual budget (₹)<input name="budget" type="number" min={1} max={100000} placeholder="500" defaultValue={profile?.budget ?? undefined} /></label>
      </div>
      <label>Delivery address<input name="addressLine" required minLength={5} maxLength={200} autoComplete="street-address" placeholder="12 MG Road, near the metro" defaultValue={profile?.addressLine} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row"><button className="button" disabled={state === "busy" || !ready}>{state === "busy" ? "Saving…" : profile ? "Save profile" : "Start ordering"}</button>
        {state === "saved" && <span role="status">Saved. <a href="/chat">Back to chat</a></span>}
        {profile && state === "idle" && <a href="/chat">Back to chat</a>}</div>
    </form>
  );
}
