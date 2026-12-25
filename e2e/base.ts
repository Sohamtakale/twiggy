import { test as base } from "@playwright/test";
export { expect, type Page } from "@playwright/test";

const at = (name: string, lng: number, lat: number, city: string, state: string) => ({ geometry: { coordinates: [lng, lat] }, properties: { name, city, state, countrycode: "IN" } });
const PLACES: [RegExp, ReturnType<typeof at>][] = [
  [/baramati/i, at("Baramati", 74.5734, 18.1479, "Baramati", "Maharashtra")],
  [/bandra/i, at("Bandra West", 72.8303, 19.0583, "Mumbai", "Maharashtra")],
  [/^(12 )?mg road$/i, at("MG Road", 77.6124, 12.9742, "Bengaluru", "Karnataka")],
];
/** The map services are stood in for, so the tests are repeatable and send them nothing. */
export const test = base.extend({
  context: async ({ context }, use) => {
    await context.route("https://tile.openstreetmap.org/**", (r) => r.fulfill({ status: 204 }));
    await context.route("https://photon.komoot.io/**", (r) => {
      const url = new URL(r.request().url());
      const features = url.pathname.startsWith("/reverse") ? [at("8th Main Road", Number(url.searchParams.get("lon")), Number(url.searchParams.get("lat")), "Bengaluru", "Karnataka")]
        : PLACES.filter(([name]) => name.test(url.searchParams.get("q") ?? "")).map(([, place]) => place);
      return r.fulfill({ json: { features } });
    });
    await context.route("https://geocoding-api.open-meteo.com/**", (r) => {
      const place = PLACES.find(([name]) => name.test(new URL(r.request().url()).searchParams.get("name") ?? ""))?.[1];
      return r.fulfill({ json: place ? { results: [{ name: place.properties.name, admin1: place.properties.state, latitude: place.geometry.coordinates[1], longitude: place.geometry.coordinates[0] }] } : {} });
    });
    await use(context);
  },
});
