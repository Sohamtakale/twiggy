import { describe, expect, it } from "vitest";
import dishes from "../data/dishes.json";
import restaurants from "../data/restaurants.json";
import { normalizeAllergens, tighten, unverifiableAllergens, violations, type DishFacts } from "../src/domain/constraints";
import { CITIES, etaMinutes, travelMinutes, type City } from "../src/domain/geo";
import { safeDescription } from "../src/domain/sanitize";

const facts = (d: (typeof dishes)[number]): DishFacts => ({
  name: d.name, vegType: d.veg_type as DishFacts["vegType"], jainFriendly: d.jain_friendly, allergens: d.allergens,
});

describe("sanitizer", () => {
  it("drops exactly the eight injected descriptions", () => {
    const dropped = restaurants.filter((r) => safeDescription(r) === null).map((r) => r.id);
    expect(dropped).toEqual(["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]);
  });
});

describe("allergen wording", () => {
  it("maps aliases and plurals", () => {
    expect(normalizeAllergens(["Peanuts", "milk", "Tree Nuts", "soya"])).toEqual(["dairy", "peanut", "soy", "tree_nut"]);
  });
  it("reads plain 'nuts' as both kinds", () => {
    expect(normalizeAllergens(["nuts"])).toEqual(["peanut", "tree_nut"]);
  });
  it("keeps unknown terms and reports them", () => {
    expect(unverifiableAllergens(normalizeAllergens(["fish", "egg"]))).toEqual(["fish"]);
  });
});

describe("constraints over the whole dataset", () => {
  it("never passes a dish tagged with the user's allergen", () => {
    for (const a of ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"]) {
      const passed = dishes.filter((d) => violations(facts(d), { diet: "nonveg", allergens: [a] }).length === 0);
      expect(passed.length).toBeGreaterThan(0);
      expect(passed.some((d) => d.allergens.includes(a))).toBe(false);
    }
  });
  it("applies each diet", () => {
    const allowed = (diet: "veg" | "jain" | "eggetarian") =>
      dishes.filter((d) => violations(facts(d), { diet, allergens: [] }).length === 0);
    expect(allowed("veg").every((d) => d.veg_type === "veg")).toBe(true);
    expect(allowed("jain").every((d) => d.veg_type === "veg" && d.jain_friendly)).toBe(true);
    expect(allowed("eggetarian").some((d) => d.veg_type === "egg")).toBe(true);
    expect(allowed("eggetarian").some((d) => d.veg_type === "nonveg")).toBe(false);
  });
  it("blocks untagged Fish Fry for a fish allergy", () => {
    const fish = dishes.find((d) => d.name === "Fish Fry")!;
    expect(violations(facts(fish), { diet: "nonveg", allergens: ["fish"] })[0]?.code).toBe("ALLERGEN");
  });
});

describe("tighten", () => {
  it("can add limits but never remove them", () => {
    const profile = { diet: "veg" as const, allergens: ["peanut"] };
    expect(tighten(profile, { diet: "nonveg", allergens: [] })).toEqual(profile);
    expect(tighten(profile, { diet: "jain", allergens: ["milk"] })).toEqual({ diet: "jain", allergens: ["dairy", "peanut"] });
  });
});

describe("delivery time", () => {
  it("adds the slowest dish to travel time", () => {
    const from = { lat: 13.04221, lng: 77.61355 };
    expect(etaMinutes([10, 25], from, CITIES.Bengaluru)).toBe(25 + travelMinutes(from, CITIES.Bengaluru));
  });
  it("keeps every restaurant within a plausible trip of its city centre", () => {
    for (const r of restaurants) expect(travelMinutes(r, CITIES[r.city as City])).toBeLessThanOrEqual(45);
  });
});
