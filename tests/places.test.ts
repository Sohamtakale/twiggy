import { afterEach, describe, expect, it, vi } from "vitest";
import { servedCity } from "../src/domain/geo";
import { locate, simpler, toPlace } from "../src/lib/places";

describe("addresses", () => {
  it("knows which places are served", () => {
    expect(servedCity({ lat: 18.1479, lng: 74.5734 })).toBeNull(); // Baramati
    expect(servedCity({ lat: 19.0583, lng: 72.8303 })).toBe("Mumbai");
    expect(servedCity({ lat: 12.9352, lng: 77.6245 })).toBe("Bengaluru");
  });
  it("simplifies what people type into something a map knows", () => {
    expect(simpler("12 MG Road, near the metro")).toEqual(["12 MG Road, near the metro", "12 MG Road", "MG Road"]);
    expect(simpler("Flat 4B, Koramangala 5th Block")).toContain("Koramangala 5th Block");
    expect(simpler("baramati")).toEqual(["baramati"]);
  });
  it("names a place without repeating itself", () => {
    expect(toPlace({ geometry: { coordinates: [77.6, 12.9] }, properties: { name: "Bengaluru", city: "Bengaluru", state: "Karnataka" } }).label).toBe("Bengaluru, Karnataka");
  });
});

describe("when Photon is down", () => {
  afterEach(() => vi.unstubAllGlobals());
  const near = { lat: 12.9716, lng: 77.5946 };
  const areas: Record<string, object[]> = {
    baramati: [{ name: "B\u0101r\u0101mati", admin1: "Maharashtra", latitude: 18.15, longitude: 74.58 }],
    koramangala: [{ name: "Koramangala", latitude: 13.9, longitude: 79 }, { name: "Koramangala", latitude: 12.93, longitude: 77.62 }],
    "church street": [{ name: "Church Street", latitude: 26, longitude: 91 }],
  };
  const down = () => vi.stubGlobal("fetch", async (url: string) => {
    if (url.includes("photon")) throw new Error("down");
    return Response.json({ results: areas[new URL(url).searchParams.get("name")!.toLowerCase()] });
  });
  it("still finds towns and areas", async () => {
    down();
    expect(await locate("baramati", near, 40)).toMatchObject({ name: "Baramati", lat: 18.15 });
    expect(await locate("Flat 2, Koramangala", near, 40)).toMatchObject({ lat: 12.93 });
  });
  it("does not turn away a street it cannot place", async () => {
    down();
    await expect(locate("7 Church Street", near, 40)).rejects.toThrow();
    await expect(locate("nowhere at all", near, 40)).rejects.toThrow();
  });
});
