import type { DishCard, GenieEvent } from "../agent/types";

/** What stands out about each card, from its own numbers. A tie or a single card gets no tag. */
export function tagsFor(dishes: Pick<DishCard, "id" | "price" | "eta" | "rating">[]): Record<string, string> {
  const tags: Record<string, string> = {};
  const best = (tag: string, score: (d: (typeof dishes)[number]) => number) => {
    const sorted = [...dishes].sort((a, b) => score(b) - score(a));
    if (sorted.length > 1 && score(sorted[0]!) > score(sorted[1]!)) tags[sorted[0]!.id] ??= tag;
  };
  best("Lowest price", (d) => -d.price); best("Quickest", (d) => -d.eta); best("Top rated", (d) => d.rating);
  return tags;
}

/** Things to tap after a reply, so that no answer is a dead end. */
export function nextSteps(text: string, events: GenieEvent[]): string[] {
  if (events.some((e) => e.type === "suggestions" || e.type === "preview" || e.type === "order" || e.type === "party")) return [];
  const cards = events.flatMap((e) => (e.type === "options" ? e.dishes : []));
  if (cards.length) return ["Show me cheaper ones", "Show me faster ones", ...(cards.some((d) => d.spice < 4) ? ["Show me spicier ones"] : []), "Show me something different"];
  return text.trim() ? ["Show me some options", "You choose for me"] : [];
}

/** "Show me cheaper ones" is what gets sent. "Cheaper" is enough on the button. */
export const chipLabel = (s: string) => s.replace(/^Show me (?:(.*) ones|(some.*))$/, (_, a, b) => { const t: string = a ?? b; return t[0]!.toUpperCase() + t.slice(1); });

/** Example messages for the empty box, none of which break the user's own diet. */
export const examplesFor = (diet: string) => [
  diet === "nonveg" ? "Chicken biryani for two" : diet === "eggetarian" ? "Egg biryani for two" : diet === "jain" ? "Jain lunch under ₹300" : "Paneer biryani for two",
  "Kuch teekha, under ₹250", "Something light in 30 minutes", "Six of us, one Jain, under ₹2000", "A dessert under ₹200",
];
