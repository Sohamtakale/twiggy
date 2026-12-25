export const CITIES = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
} as const;

export type City = keyof typeof CITIES;
const CITY_ALIASES: Record<string, City> = {
  bangalore: "Bengaluru", blr: "Bengaluru", bombay: "Mumbai", "new delhi": "Delhi", madras: "Chennai", poona: "Pune",
};

/** Accepts any casing and common older names. Returns null for cities Twiggy does not serve. */
export function parseCity(input: string): City | null {
  const name = input.trim().toLowerCase();
  return (Object.keys(CITIES) as City[]).find((c) => c.toLowerCase() === name) ?? CITY_ALIASES[name] ?? null;
}

export type Point = { lat: number; lng: number };

const ROAD_FACTOR = 1.3; // roads are longer than a straight line
const SPEED_KMH = 25; // average city speed for a delivery rider

export function distanceKm(a: Point, b: Point): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** How far from a city's centre Twiggy delivers. */
export const DELIVERY_KM = 40;

/** The city that serves this point, or null when none does. */
export function servedCity(p: Point): City | null {
  const [city, km] = (Object.keys(CITIES) as City[]).map((c) => [c, distanceKm(p, CITIES[c])] as const).sort((a, b) => a[1] - b[1])[0]!;
  return km <= DELIVERY_KM ? city : null;
}

export function travelMinutes(from: Point, to: Point): number {
  return Math.ceil(((distanceKm(from, to) * ROAD_FACTOR) / SPEED_KMH) * 60);
}

/** Dishes cook in parallel, so the slowest one decides when the rider leaves. */
export function etaMinutes(prepMinutes: number[], from: Point, to: Point): number {
  return Math.max(0, ...prepMinutes) + travelMinutes(from, to);
}
