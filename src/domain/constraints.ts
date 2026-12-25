export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

/** The allergens the dataset tags on dishes. */
export const KNOWN_ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;

/** Other names for each tracked allergen. "Fish" is not tracked, so it is matched against dish names. */
const SAME_AS: Record<string, string> = {
  dairy: "milk lactose cheese paneer butter ghee curd dahi yogurt yoghurt cream malai khoya mawa whey casein buttermilk lassi doodh",
  gluten: "wheat maida atta suji sooji semolina barley rye bread celiac coeliac gehu",
  soy: "soya soybean soyabean tofu edamame",
  peanut: "groundnut moongphali mungfali mungphali monkey_nut peanut_butter",
  tree_nut: "treenut cashew kaju almond badam walnut akhrot pistachio pista hazelnut pecan macadamia pine_nut brazil_nut cashew_nut dry_fruit dried_fruit",
  egg: "anda ande mayonnaise mayo",
  shellfish: "shell_fish prawn shrimp crab lobster crustacean squid octopus oyster clam mussel scallop mollusc mollusk jhinga",
};
const ALIASES: Record<string, string[]> = {
  ...Object.fromEntries(Object.entries(SAME_AS).flatMap(([known, names]) => names.split(" ").map((n) => [n, [known]]))),
  // "Nuts" is ambiguous, so take the safe reading and block both kinds.
  nut: ["peanut", "tree_nut"],
  seafood: ["shellfish", "fish"], sea_food: ["shellfish", "fish"],
  coconut_milk: ["coconut_milk"], // not dairy
  vegan: ["dairy", "egg"], // typed under "anything else"
};
/** Words around an allergen that say nothing about which one it is, as in "dairy products" or "gluten-free". */
const AROUND = new Set("allergy allergie allergic intolerant intolerance free product item any all no not without flour sauce and or".split(" "));
const NOTHING = new Set(["none", "nil", "na", "n/a", "nothing", "nope"]);

const singular = (word: string) => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word);
const lookUp = (term: string): string[] | undefined =>
  (KNOWN_ALLERGENS as readonly string[]).includes(term) ? [term] : Object.hasOwn(ALIASES, term) ? ALIASES[term] : undefined;

/**
 * Turns user wording into dataset allergens. Terms we do not know are kept as
 * they are: they are still matched against dish names, and reported as unverifiable.
 */
export function normalizeAllergens(input: readonly string[]): string[] {
  const out = new Set<string>();
  for (const raw of input) {
    const words = raw.trim().toLowerCase().replace(/[\s_-]+/g, "_").split("_").filter(Boolean).map(singular);
    const term = words.join("_");
    if (!term || NOTHING.has(term)) continue;
    const core = words.filter((w) => !AROUND.has(w));
    if (core.length === 0) continue; // "no allergies"
    // The whole phrase first, then its meaning without filler, then any word in it that we know.
    const known = lookUp(term) ?? lookUp(core.join("_")) ?? core.flatMap((w) => lookUp(w) ?? []);
    for (const a of known.length ? known : [core.join("_")]) out.add(a);
  }
  return [...out].sort();
}

/** Vegan is not one of the four diets, so it is kept as vegetarian without dairy and egg. */
export const VEGAN: { diet: Diet; allergens: string[] } = { diet: "veg", allergens: ["dairy", "egg"] };

export function unverifiableAllergens(allergens: readonly string[]): string[] {
  return allergens.filter((a) => !(KNOWN_ALLERGENS as readonly string[]).includes(a));
}

export type Constraints = { diet: Diet; allergens: string[] };

export type DishFacts = {
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  allergens: string[];
};

export type Violation = { code: "ALLERGEN" | "DIET"; message: string };

function satisfiesDiet(dish: DishFacts, diet: Diet): boolean {
  switch (diet) {
    case "nonveg": return true;
    case "eggetarian": return dish.vegType !== "nonveg";
    case "veg": return dish.vegType === "veg";
    case "jain": return dish.vegType === "veg" && dish.jainFriendly;
  }
}

/** The one rule that decides whether a user may have a dish. Empty means safe. */
export function violations(dish: DishFacts, c: Constraints): Violation[] {
  const found: Violation[] = [];
  const name = dish.name.toLowerCase();
  for (const allergen of normalizeAllergens(c.allergens)) { // again, for profiles saved before a synonym was known
    const inName = name.includes(allergen.replaceAll("_", " "));
    if (dish.allergens.includes(allergen) || inName) {
      found.push({ code: "ALLERGEN", message: `${dish.name} contains ${allergen.replaceAll("_", " ")}` });
    }
  }
  if (!satisfiesDiet(dish, c.diet)) {
    found.push({ code: "DIET", message: `${dish.name} does not fit a ${c.diet} diet` });
  }
  return found;
}

const STRICTNESS: Record<Diet, number> = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 };

/** Adds request-level constraints to the profile. Can only make it stricter. */
export function tighten(profile: Constraints, extra: { diet?: Diet; allergens?: readonly string[] }): Constraints {
  const diet = extra.diet && STRICTNESS[extra.diet] > STRICTNESS[profile.diet] ? extra.diet : profile.diet;
  return { diet, allergens: normalizeAllergens([...profile.allergens, ...(extra.allergens ?? [])]) };
}
