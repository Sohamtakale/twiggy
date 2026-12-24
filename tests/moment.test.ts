import { describe, expect, it } from "vitest";
import { describeMoment, isRain } from "../src/domain/moment";

describe("time and weather", () => {
  it("suggests by hour and sky", () => {
    expect(describeMoment("Pune", 8, null)).toMatchObject({ line: "Ordering in Pune this morning.", suggestions: expect.arrayContaining(["A light breakfast"]) });
    expect(describeMoment("Mumbai", 20, { temperature: 26.4, raining: true })).toMatchObject({
      line: "It's 26°C and raining in Mumbai tonight.", suggestions: expect.arrayContaining(["Dinner for two", "Something hot and spicy for the rain"]) });
    expect(describeMoment("Delhi", 1, { temperature: 9, raining: false }).suggestions).toContain("Something warm and spicy");
    expect(describeMoment("Chennai", 13, { temperature: 36, raining: false }).line).toContain("hot");
  });
  it("knows rain codes", () => {
    expect([isRain(3, 0), isRain(61, 0), isRain(3, 0.4), isRain(95, 0)]).toEqual([false, true, true, true]);
  });
});
