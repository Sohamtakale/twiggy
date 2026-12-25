"use client";
/** Finds places on OpenStreetMap through Photon, or Open-Meteo when Photon is down, straight from the browser. Only the area or street is sent, never the flat. */
import { distanceKm, type Point } from "../domain/geo";

export type Place = Point & { name: string; label: string };
type Feature = { geometry: { coordinates: [number, number] }; properties: Record<string, string | undefined> };

export function toPlace(f: Feature): Place {
  const p = f.properties;
  const parts = [p.name ?? [p.housenumber, p.street].filter(Boolean).join(" "), p.street, p.locality ?? p.district, p.city ?? p.county, p.state].filter((x): x is string => Boolean(x));
  return { lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], name: parts[0] ?? "Pinned place", label: [...new Set(parts)].slice(0, 4).join(", ") };
}

let restUntil = 0; // after a failure Photon is left alone for a minute, so nobody waits for it twice

async function ask(path: string): Promise<Place[]> {
  if (Date.now() < restUntil) throw new Error("The map search is resting.");
  try {
    const res = await fetch(`https://photon.komoot.io/${path}`, { signal: AbortSignal.timeout(4_000) });
    if (!res.ok) throw new Error("The map search did not answer.");
    const { features } = await res.json() as { features: Feature[] };
    return features.filter((f) => f.properties.countrycode === "IN").map(toPlace);
  } catch (e) { restUntil = Date.now() + 60_000; throw e; }
}

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "");
/** The backup knows towns and areas, but not streets. */
async function findAreas(text: string): Promise<Place[]> {
  const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=5&language=en&countryCode=IN&name=${encodeURIComponent(text)}`, { signal: AbortSignal.timeout(4_000) });
  if (!res.ok) throw new Error("The backup search did not answer.");
  const { results = [] } = await res.json() as { results?: { name: string; admin1?: string; admin2?: string; latitude: number; longitude: number }[] };
  return results.map((r) => ({ lat: r.latitude, lng: r.longitude, name: plain(r.name), label: [r.name, r.admin2, r.admin1].filter((x): x is string => Boolean(x)).map(plain).join(", ") }));
}

const search = (text: string, near: Point) => ask(`api/?limit=5&lang=en&lat=${near.lat}&lon=${near.lng}&q=${encodeURIComponent(text)}`);
export const findPlaces = (text: string, near: Point) => search(text, near).catch(() => findAreas(text));
export const placeAt = async (at: Point) => (await ask(`reverse?limit=1&lang=en&lat=${at.lat}&lon=${at.lng}`))[0] ?? null;

/** Shorter versions of a typed address, because "12 MG Road, near the metro" is not on any map but "MG Road" is. */
export function simpler(address: string): string[] {
  const main = address.replace(/\b(?:near|opp(?:osite)?|behind|beside|next to|above)\b.*$/i, "").replace(/[\s,]+$/, "");
  const street = main.replace(/^(?:(?:flat|house|no|door|plot|shop|#)[\s.]*)*[\dA-Z]*\d[\w/-]*[\s,]+/i, "");
  return [...new Set([address.trim(), main, street, street.split(",").at(-1)!.trim()])].filter((x) => x.length > 2);
}

/** Where a typed address is. The user's own city wins, then the best match anywhere in India. Throws when nobody can say. */
export async function locate(address: string, near: Point, withinKm: number): Promise<Place | null> {
  const close = (found: Place[]) => found.find((p) => distanceKm(p, near) <= withinKm);
  try {
    for (const text of simpler(address)) {
      const found = await search(text, near);
      if (found.length) return close(found) ?? found[0]!;
    }
    return null;
  } catch {
    // The backup may only turn an address away when the user named that very town. Not knowing a street proves nothing.
    const parts = [...new Set([...simpler(address), ...address.split(",").map((x) => x.trim())])].filter((x) => x.length > 2);
    const all = await Promise.all(parts.map(findAreas));
    const town = all.flat().find((p) => p.name.toLowerCase() === address.split(",")[0]!.trim().toLowerCase());
    const best = close(all.flat()) ?? town;
    if (!best) throw new Error("No map service knows this address.");
    return best;
  }
}
