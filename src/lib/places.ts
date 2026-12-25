"use client";
/** Finds places on OpenStreetMap through Photon, straight from the browser. Only the area or street is sent, never the flat. */
import { distanceKm, type Point } from "../domain/geo";

export type Place = Point & { name: string; label: string };
type Feature = { geometry: { coordinates: [number, number] }; properties: Record<string, string | undefined> };

export function toPlace(f: Feature): Place {
  const p = f.properties;
  const parts = [p.name ?? [p.housenumber, p.street].filter(Boolean).join(" "), p.street, p.locality ?? p.district, p.city ?? p.county, p.state].filter((x): x is string => Boolean(x));
  return { lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], name: parts[0] ?? "Pinned place", label: [...new Set(parts)].slice(0, 4).join(", ") };
}

async function ask(path: string): Promise<Place[]> {
  const res = await fetch(`https://photon.komoot.io/${path}`, { signal: AbortSignal.timeout(5_000) });
  if (!res.ok) throw new Error("The map search did not answer.");
  const { features } = await res.json() as { features: Feature[] };
  return features.filter((f) => f.properties.countrycode === "IN").map(toPlace);
}

export const findPlaces = (text: string, near: Point) => ask(`api/?limit=5&lang=en&lat=${near.lat}&lon=${near.lng}&q=${encodeURIComponent(text)}`);
export const placeAt = async (at: Point) => (await ask(`reverse?limit=1&lang=en&lat=${at.lat}&lon=${at.lng}`))[0] ?? null;

/** Shorter versions of a typed address, because "12 MG Road, near the metro" is not on any map but "MG Road" is. */
export function simpler(address: string): string[] {
  const main = address.replace(/\b(?:near|opp(?:osite)?|behind|beside|next to|above)\b.*$/i, "").replace(/[\s,]+$/, "");
  const street = main.replace(/^(?:(?:flat|house|no|door|plot|shop|#)[\s.]*)*[\dA-Z]*\d[\w/-]*[\s,]+/i, "");
  return [...new Set([address.trim(), main, street, street.split(",").at(-1)!.trim()])].filter((x) => x.length > 2);
}

/** Where a typed address is. The user's own city wins, then the best match anywhere in India. */
export async function locate(address: string, near: Point, withinKm: number): Promise<Place | null> {
  for (const text of simpler(address)) {
    const found = await findPlaces(text, near);
    if (found.length) return found.find((p) => distanceKm(p, near) <= withinKm) ?? found[0]!;
  }
  return null;
}
