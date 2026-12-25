/** What should be said for written text: "₹1,250" is "1250 rupees". */
export const spoken = (text: string) => text.replace(/₹\s?([\d,]+)/g, (_, n: string) => `${n.replaceAll(",", "")} rupees`)
  .replace(/["“”*]/g, "").replace(/\s*\((Regular|Large|Combo|Special)\)/g, (_, size: string) => `, ${size.toLowerCase()}`).replace(/\s+/g, " ").trim();

/** Long text in pieces of whole sentences, because some browsers stop after about 15 seconds. Short text stays whole, so it does not break up. */
export function pieces(text: string, limit = 220): string[] {
  const out: string[] = [];
  for (const s of text.split(/(?<=[.!?।])\s+/)) {
    if (out.length && out.at(-1)!.length + s.length < limit) out[out.length - 1] += ` ${s}`; else out.push(s);
  }
  return out.filter(Boolean);
}
