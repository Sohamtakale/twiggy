/**
 * Keeps a model's words true. Weaker models offer dishes that do not exist at made-up prices, or say
 * "added to your cart" without adding anything. Text is released one sentence at a time, and a
 * sentence with an unknown price or a false claim is dropped.
 */
const MONEY = /(?:₹|\b(?:rs\.?|inr)(?=\s*\d))\s*(\d[\d,]*)|(\d[\d,]*)\s*(?:rupees|rupaye|rs\b)/gi;
/** The end of a sentence, but not the dot in "Rs. 300" or in a number. */
const SENTENCE_END = /(?<!\brs)[.?!।](?=\s)\s+|\n+/i;

export const pricesIn = (text: string) =>
  [...text.matchAll(MONEY)].map((m) => Number((m[1] ?? m[2])!.replaceAll(",", "")));

/** True when every price is a known one, or a known one times a quantity in play. */
export function isGrounded(text: string, known: Iterable<number>, quantities: Iterable<number> = []): boolean {
  const allowed = new Set(known);
  for (const k of [...allowed]) for (const q of quantities) allowed.add(k * q);
  return pricesIn(text).every((p) => allowed.has(p));
}

const NEGATED = /\b(?:not|never|cannot|can't|couldn't|haven't|didn't|wasn't|nahi|nahin)\b/i;
const CLAIMS = {
  changed: /\badded\b|\badd (?:kar|ho) (?:diya|di|gaya|gayi)\b|\bupdated (?:your|the) cart\b|\b(?:swapped|replaced|removed)\b|\b(?:adding|i'll add|i will add)\b(?!.*\b(?:would|could|if|exceeds?)\b).*\bto (?:your|the) cart\b/i,
  cancelled: /\bcancel(?:led|ed)\b|\bcancel (?:kar|ho) (?:diya|gaya)\b/i,
  placed: /\border (?:is |has been |was )?(?:placed|confirmed)\b|\bplaced (?:your|the) order\b/i,
};

/** What a sentence says happened, or null. "I have not added it" claims nothing. */
export const claimIn = (sentence: string): keyof typeof CLAIMS | null =>
  NEGATED.test(sentence) ? null : (Object.keys(CLAIMS) as (keyof typeof CLAIMS)[]).find((k) => CLAIMS[k].test(sentence)) ?? null;

/** A sentence that turns a dish down. Anything named in one must not be added on the user's behalf. */
const REFUSES = /\b(?:not|never|cannot|can't|couldn't|won't|don't|doesn't|isn't|aren't|unable|unsafe|unavailable|unfortunately|sorry|avoid|allerg\w*|instead of|nahi|nahin|maaf)\b/i;
export const refusals = (text: string): string[] => text.split(/(?<=[.!?।])\s+|\n+/).filter((s) => REFUSES.test(s));

/** Some models write curly apostrophes and special spaces. Our rules and dish names use plain ones, so "can\u2019t" would not read as a refusal. */
const plain = (text: string) => text.replace(/[\u2018\u2019]/g, "'").replace(/[\u00a0\u2009\u202f]/g, " ").replace(/[\u2010\u2011]/g, "-");

export class SentenceGate {
  private buffer = "";
  dropped: string[] = [];
  constructor(private readonly allow: (sentence: string) => boolean) {}

  /** Takes streamed text and returns the part that may be shown now. */
  push(delta: string): string {
    this.buffer += plain(delta);
    let out = "";
    for (let m = SENTENCE_END.exec(this.buffer); m; m = SENTENCE_END.exec(this.buffer)) {
      const end = m.index + m[0].length;
      out += this.check(this.buffer.slice(0, end));
      this.buffer = this.buffer.slice(end);
    }
    return out;
  }

  flush(): string {
    const rest = this.check(this.buffer);
    this.buffer = "";
    return rest;
  }

  private check(sentence: string): string {
    if (this.allow(sentence)) return sentence;
    this.dropped.push(sentence.trim());
    return "";
  }
}
