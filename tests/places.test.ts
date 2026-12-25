import { describe, expect, it } from "vitest";
import { servedCity } from "../src/domain/geo";
import { simpler, toPlace } from "../src/lib/places";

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
