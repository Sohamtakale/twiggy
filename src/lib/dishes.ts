/** How dishes are shown: names split into dish and size, photos, and menu cover colours. */

export type MenuDish = {
  id: string; name: string; price: number; vegType: "veg" | "egg" | "nonveg"; spiceLevel: number;
  allergens: string[]; rating: number; etaMinutes: number | null; blocked: string | null;
};
export type MenuEntry = { base: string; vegType: MenuDish["vegType"]; from: number; sizes: (MenuDish & { size: string })[]; blocked: boolean };

/** "Veg Thali (Coastal) (Large)" is the dish "Veg Thali (Coastal)" in size "Large". */
export function splitName(name: string): { base: string; size: string } {
  const m = /^(.*) \((Regular|Large|Combo|Special)\)$/.exec(name);
  return m ? { base: m[1]!, size: m[2]! } : { base: name, size: "Classic" };
}

const slug = (name: string) => splitName(name).base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const photoOf = (name: string, small = false) => `/dishes/${slug(name)}${small ? "-s" : ""}.webp`;

/** A menu lists each dish once, with its sizes underneath, cheapest first. */
export function groupMenu(dishes: MenuDish[]): MenuEntry[] {
  const groups = new Map<string, MenuEntry["sizes"]>();
  for (const d of dishes) {
    const { base, size } = splitName(d.name);
    groups.set(base, [...(groups.get(base) ?? []), { ...d, size }]);
  }
  return [...groups].map(([base, all]) => {
    const sizes = all.sort((a, b) => a.price - b.price);
    const open = sizes.filter((s) => !s.blocked);
    return { base, vegType: sizes[0]!.vegType, sizes, blocked: open.length === 0, from: (open[0] ?? sizes[0]!).price };
  });
}

const COVERS: Record<string, string> = {
  "South Indian": "#14502f", "North Indian": "#6d2026", Chinese: "#a52f1f", Biryani: "#87500f",
  "Street Food": "#b5700a", Healthy: "#4a6f27", Desserts: "#84305a", Seafood: "#17525f",
};
export const coverOf = (cuisine: string) => COVERS[cuisine] ?? "#14502f";
export const allergenName = (a: string) => a.replace("_", " ");
