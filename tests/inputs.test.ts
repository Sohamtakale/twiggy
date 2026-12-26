import { describe, expect, it } from "vitest";
import { searchQuery } from "../src/lib/inputs";

describe("search filters in the address", () => {
  it("reads numbers and lists", () => {
    expect(searchQuery.parse({ cuisine: "South Indian", maxPrice: "200", vegOnly: "true", excludeAllergens: "peanut,soy" }))
      .toEqual({ cuisine: "South Indian", maxPrice: 200, vegOnly: true, excludeAllergens: ["peanut", "soy"] });
  });
  it("refuses a misspelled filter instead of ignoring it", () => {
    expect(searchQuery.safeParse({ max_price: "200" }).success).toBe(false);
  });
});
