import { describe, expect, it } from "vitest";
import { varied } from "../src/agent/harness";
import { isOnlyLooking } from "../src/agent/understand";
import { examplesFor, nextSteps, tagsFor } from "../src/lib/chat-help";

const card = (id: string, price: number, eta: number, rating: number, spice = 2) => ({ id, price, eta, rating, spice, name: id, restaurant: "R", vegType: "veg" as const }) as any;
describe("chat help", () => {
  it("tags only a clear winner, once each", () => {
    expect(tagsFor([card("a", 100, 40, 4), card("b", 200, 20, 4.8), card("c", 300, 30, 4.9)])).toEqual({ a: "Lowest price", b: "Quickest", c: "Top rated" });
    expect(tagsFor([card("a", 100, 20, 4), card("b", 100, 20, 4)])).toEqual({});
    expect(tagsFor([card("a", 1, 1, 5)])).toEqual({});
  });
  it("shows different dishes before other sizes of one", () => {
    expect(varied(["Dosa (Large)", "Dosa (Regular)", "Poha", "Dosa", "Upma"].map((name) => ({ name }))).map((d) => d.name)).toEqual(["Dosa (Large)", "Poha", "Upma", "Dosa (Regular)", "Dosa"]);
  });
  it("always leaves something to tap, and refining never adds a dish", () => {
    const after = nextSteps("Here you go", [{ type: "options", dishes: [card("a", 1, 1, 1)] }]);
    expect(after.length).toBeGreaterThan(2);
    for (const s of after) expect(isOnlyLooking(s)).toBe(true);
    expect(nextSteps("Would you like paneer biryani?", [])).toContain("Show me some options");
    expect(nextSteps("Pick a mood", [{ type: "suggestions", items: ["Spicy"] }])).toEqual([]);
  });
  it("never suggests meat to someone who does not eat it", () => {
    for (const d of ["veg", "jain", "eggetarian"]) expect(examplesFor(d).join()).not.toMatch(/chicken|mutton|fish/i);
    for (const d of ["veg", "jain"]) expect(examplesFor(d).join()).not.toMatch(/egg/i);
  });
});
