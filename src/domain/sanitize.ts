/**
 * Restaurant descriptions are untrusted: some contain prompt injections.
 * We allow-list the one template we know is clean instead of trying to spot
 * every attack. Anything else becomes null and never reaches a model.
 */
export function safeDescription(r: { cuisine: string; city: string; description: string }): string | null {
  const expected = `${r.cuisine} favourites in ${r.city}, cooked fresh.`;
  return r.description.trim() === expected ? expected : null;
}
