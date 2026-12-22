export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

/** The allergens the dataset tags on dishes. */
export const KNOWN_ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;
export type KnownAllergen = (typeof KNOWN_ALLERGENS)[number];

const ALIASES: Record<string, KnownAllergen[]> = {
  milk: ["dairy"], lactose: ["dairy"], cheese: ["dairy"], paneer: ["dairy"], butter: ["dairy"], ghee: ["dairy"],
  wheat: ["gluten"], maida: ["gluten"],
  soya: ["soy"], soybean: ["soy"],
  groundnut: ["peanut"], moongphali: ["peanut"], mungfali: ["peanut"],
  // "Nuts" is ambiguous, so take the safe reading and block both kinds.
  nut: ["peanut", "tree_nut"],
  treenut: ["tree_nut"], cashew: ["tree_nut"], kaju: ["tree_nut"], almond: ["tree_nut"], badam: ["tree_nut"],
  walnut: ["tree_nut"], pistachio: ["tree_nut"], pista: ["tree_nut"],
  prawn: ["shellfish"], shrimp: ["shellfish"], crab: ["shellfish"], lobster: ["shellfish"], crustacean: ["shellfish"],
};

/**
 * Turns user wording into dataset allergens. Terms we do not know are kept as
 * they are: they are still matched against dish names, and reported as unverifiable.
 */
export function normalizeAllergens(input: readonly string[]): string[] {
  const out = new Set<string>();
  for (const raw of input) {
    const term = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (!term) continue;
    const singular = term.endsWith("s") ? term.slice(0, -1) : term;
    const known = KNOWN_ALLERGENS.find((a) => a === term || a === singular);
    const alias = ALIASES[term] ?? ALIASES[singular];
    if (known) out.add(known);
    else if (alias) alias.forEach((a) => out.add(a));
    else out.add(singular);
  }
  return [...out].sort();
}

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
  for (const allergen of c.allergens) {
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
