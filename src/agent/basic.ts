import { withLimits, type Tools } from "./tools";
import type { DishCard, SearchResult, ThreadState } from "./types";
import { normalize, understand } from "./understand";
import { phrases } from "./phrases";
import { contentWords } from "./policy";

const NOT_FOOD = new Set(("under below within less than upto max budget rs rupees inr min mins minutes minute mein me ke andar se kam tak in no without free " +
  "spicy teekha mild light vegetarian veg jain nonveg non allergic allergy to arrives that which delivery two three four one ek people person make it dinner lunch breakfast " +
  "peanut peanuts dairy gluten soy nuts egg-free bina nahi whatever they recommend office hai swap change replace").split(" "));
const CUISINES: Record<string, string> = { chinese: "Chinese", biryani: "Biryani", dessert: "Desserts", desserts: "Desserts", sweet: "Desserts", meetha: "Desserts", seafood: "Seafood", healthy: "Healthy", "south indian": "South Indian", "north indian": "North Indian", "street food": "Street Food", chaat: "Street Food" };

/** Used when no model is available. Finds dishes by rules and lets the user tap to order. */
export async function basicReply(text: string, state: ThreadState, tools: Tools, say: (s: string) => void): Promise<DishCard[]> {
  const t = normalize(text);
  const facts = understand(text);
  const query = contentWords(t).filter((w) => !NOT_FOOD.has(w) && !/^\d+$/.test(w)).join(" ");
  const cuisine = Object.entries(CUISINES).find(([k]) => t.includes(k))?.[1];
  const base = { min_spice: facts.minSpice, max_spice: facts.maxSpice };
  const attempts = [query && { ...base, query }, cuisine && { ...base, cuisine }, !query && !cuisine && { ...base, sort_by: "rating" }].filter(Boolean) as Record<string, unknown>[];
  for (const a of attempts) {
    const r = await tools.call<SearchResult>("search_restaurants", withLimits("search_restaurants", a, state.limits));
    if (r.ok && r.data.total_dishes > 0) {
      say(phrases[state.lang].basicFound);
      return r.data.restaurants.slice(0, 4).map((x) => {
        const d = x.dishes[0]!;
        return { id: d.id, name: d.name, price: d.price, spice: d.spice_level, eta: d.eta_minutes, rating: d.rating, vegType: d.veg_type, restaurant: x.name };
      });
    }
  }
  say(phrases[state.lang].basicNone);
  return [];
}
