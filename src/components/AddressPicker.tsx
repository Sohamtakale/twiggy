"use client";
import { useEffect, useRef, useState } from "react";
import { CITIES, DELIVERY_KM, servedCity, type City, type Point } from "@/domain/geo";
import { findPlaces, locate, placeAt, type Place } from "@/lib/places";
import { AddressMap } from "./AddressMap";

export type Address = { street: string; flat: string; pin: Point | null };
export const outside = (name: string) => `${name} is outside our delivery area. Twiggy delivers within ${DELIVERY_KM} km of ${Object.keys(CITIES).join(", ")}.`;

/** The address as it is saved. */
export function addressLine(a: Address, city: string): string {
  const line = [a.flat.trim(), a.street.trim()].filter(Boolean).join(", ");
  return (line.toLowerCase().includes(city.toLowerCase()) ? line : `${line}, ${city}`).slice(0, 200);
}

/** Checks a typed address that has no pin yet. Returns its place, or the reason it cannot be used. */
export async function checkAddress(a: Address, city: City): Promise<{ pin: Point | null; city: City; problem?: string }> {
  if (a.pin) return { pin: a.pin, city };
  let place: Place | null;
  try { place = await locate(a.street, CITIES[city], DELIVERY_KM); } catch { return { pin: null, city }; } // the map service being down must not stop an order
  if (!place) return { pin: null, city, problem: "We couldn't find that address. Tap the map where you are, or drag the pin." };
  const served = servedCity(place);
  return served ? { pin: { lat: place.lat, lng: place.lng }, city: served } : { pin: null, city, problem: outside(place.name) };
}

export function AddressPicker({ value, city, problem, onChange, onCity, onProblem }: { value: Address; city: City; problem: string; onChange: (a: Address) => void; onCity: (c: City) => void; onProblem: (text: string) => void }) {
  const [found, setFound] = useState<Place[]>([]);
  const [finding, setFinding] = useState(false);
  const turn = useRef(0); // only the newest question may answer
  const typing = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(typing.current), []);

  function type(street: string) {
    onChange({ ...value, street, pin: null }); onProblem("");
    clearTimeout(typing.current);
    const mine = ++turn.current;
    if (street.trim().length < 3) return setFound([]);
    typing.current = setTimeout(() => {
      findPlaces(street, CITIES[city]).then((p) => { if (mine === turn.current) setFound(p); }, () => {});
    }, 400);
  }
  function put(place: Place) {
    turn.current++; setFound([]);
    const served = servedCity(place);
    if (!served) { onChange({ ...value, street: place.label, pin: null }); return onProblem(outside(place.name)); }
    onProblem("");
    if (served !== city) onCity(served);
    onChange({ ...value, street: place.label, pin: { lat: place.lat, lng: place.lng } });
  }
  async function move(p: Point) {
    const mine = ++turn.current;
    const place = await placeAt(p).catch(() => null);
    if (mine === turn.current) put({ name: place?.name ?? "That spot", label: place?.label ?? (value.street || "Pinned on the map"), ...p });
  }
  function here() {
    if (!navigator.geolocation) return onProblem("This browser can't share your location. Tap the map instead.");
    setFinding(true);
    navigator.geolocation.getCurrentPosition((g) => { setFinding(false); void move({ lat: g.coords.latitude, lng: g.coords.longitude }); },
      () => { setFinding(false); onProblem("We couldn't get your location. Tap the map instead."); }, { timeout: 10_000, enableHighAccuracy: true });
  }

  return (
    <div className="where">
      <label className="sub">Delivery address<input name="street" required minLength={3} maxLength={140} autoComplete="off" placeholder="Search your area or street" value={value.street} onChange={(e) => type(e.target.value)} aria-describedby="where-help" onFocus={(e) => { if (innerWidth < 900) e.currentTarget.scrollIntoView({ block: "start", behavior: "smooth" }); }} /></label>
      {found.length > 0 && <ul className="places" aria-label="Matching places">{found.map((p, i) => {
        const served = servedCity(p);
        return <li key={i}><button type="button" onClick={() => put(p)}><b>{p.name}</b><small>{p.label}</small>{!served && <em>Outside our area</em>}</button></li>;
      })}</ul>}
      {problem && <p className="error" role="alert">{problem}</p>}
      <AddressMap at={value.pin ?? CITIES[city]} pinned={value.pin !== null} onMove={(p) => void move(p)} />
      <div className="row"><button type="button" className="button quiet small" onClick={here} disabled={finding}>{finding ? "Finding you…" : "Use my location"}</button>
        <small id="where-help">{value.pin ? "Pinned. Drag the pin to your exact door." : "Pick a match, tap the map, or drag the pin."} Search by <a href="https://photon.komoot.io">Photon</a> and <a href="https://open-meteo.com/en/docs/geocoding-api">Open-Meteo</a>.</small></div>
      <label className="sub">Flat, floor or landmark<input name="flat" maxLength={60} placeholder="Flat 4B, near the metro" value={value.flat} onChange={(e) => onChange({ ...value, flat: e.target.value })} /></label>
    </div>
  );
}
