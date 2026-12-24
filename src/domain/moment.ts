/** What the time and weather suggest. Only a city centre is sent to the weather service, never an address. */
import { CITIES, type City } from "./geo";

export type Weather = { temperature: number; raining: boolean };
export type Moment = { line: string; hasWeather: boolean; suggestions: string[] };

export const isRain = (code: number, millimetres: number) => millimetres > 0 || (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95;

/** Pure, so every case can be tested. `hour` is Indian time, 0 to 23. */
export function describeMoment(city: string, hour: number, w: Weather | null): Moment {
  const [part, meal] = hour >= 5 && hour < 11 ? ["this morning", "A light breakfast"]
    : hour >= 11 && hour < 16 ? ["this afternoon", "A filling lunch under ₹300"]
    : hour >= 16 && hour < 19 ? ["this evening", "An evening snack under ₹200"]
    : hour >= 19 && hour < 23 ? ["tonight", "Dinner for two"]
    : ["late tonight", "Something quick, in 30 minutes"];
  const sky = !w ? "" : w.raining ? "raining" : w.temperature >= 32 ? "hot" : w.temperature <= 18 ? "chilly" : "pleasant";
  const forSky = { raining: "Something hot and spicy for the rain", hot: "Something light, it's hot outside", chilly: "Something warm and spicy", pleasant: "Something spicy under ₹300", "": "Something spicy under ₹300" }[sky]!;
  return {
    hasWeather: w !== null,
    line: w ? `It's ${Math.round(w.temperature)}°C and ${sky} in ${city} ${part}.` : `Ordering in ${city} ${part}.`,
    suggestions: [meal!, forSky, "Kuch halka sa, bina dairy", "A dessert under ₹200"],
  };
}

const HALF_HOUR = 30 * 60_000;
const cache = new Map<string, { at: number; weather: Weather | null }>();

/** Weather is a nicety: a slow or failed lookup never delays the page by more than a second. */
async function weatherIn(city: City): Promise<Weather | null> {
  const hit = cache.get(city);
  if (hit && Date.now() - hit.at < HALF_HOUR) return hit.weather;
  let weather: Weather | null = null;
  try {
    const { lat, lng } = CITIES[city];
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation,weather_code`, { signal: AbortSignal.timeout(1000) });
    const { current: c } = await res.json() as { current: { temperature_2m: number; precipitation: number; weather_code: number } };
    if (Number.isFinite(c.temperature_2m)) weather = { temperature: c.temperature_2m, raining: isRain(c.weather_code, c.precipitation) };
  } catch { /* fall back to the time of day */ }
  cache.set(city, { at: weather ? Date.now() : Date.now() - HALF_HOUR + 60_000, weather }); // retry a failure after a minute
  return weather;
}

export async function currentMoment(city: string, now = new Date()): Promise<Moment> {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(now));
  return describeMoment(city, hour, city in CITIES ? await weatherIn(city as City) : null);
}
