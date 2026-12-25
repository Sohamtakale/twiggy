/**
 * Reads hard facts out of a message with plain rules, in English and Hinglish.
 * Safety limits must not depend on a model noticing them, so they are found here
 * and added to every tool call by the harness.
 */
import { KNOWN_ALLERGENS, normalizeAllergens, type Diet } from "../domain/constraints";

export type Facts = {
  maxTotal?: number;
  dropBudget?: boolean;
  allergens: string[];
  diet?: Diet;
  maxEtaMinutes?: number;
  minSpice?: number;
  maxSpice?: number;
  quantity?: number;
};

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dozen: 12, couple: 2,
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5,
};

/** Hindi words that carry a limit or an answer, in the spelling the rules below use. */
const FROM_DEVANAGARI: [RegExp, string][] = ([
  ["मूंगफली|मूँगफली", "peanut"], ["काजू", "kaju"], ["बादाम", "badam"], ["दूध", "milk"], ["पनीर", "paneer"], ["अंडे|अंडा|अण्डा|अण्डे", "egg"], ["सोया", "soy"], ["गेहूं|गेहूँ", "wheat"], ["मैदा", "maida"], ["झींगा", "prawn"],
  ["एलर्जी|ऐलर्जी", "allergy"], ["बिना", "bina"], ["जैन", "jain"], ["शाकाहारी", "shakahari"], ["तीखा|तीखी", "teekha"], ["रुपये|रुपए|रूपये", "rupaye"], ["मिनट", "minute"], ["अंदर", "andar"], ["कम", "kam"], ["के", "ke"], ["से", "se"], ["में", "mein"],
  ["हाँ|हां", "haan"], ["नहीं|नही", "nahi"], ["कर दो", "kar do"], ["ठीक है", "theek hai"], ["जी", "ji"], ["मत करो", "mat karo"], ["रहने दो", "rehne do"], ["कुछ", "kuch"], ["मुझे", "mujhe"], ["खाना", "khana"], ["चाहिए", "chahiye"], ["है", "hai"],
] as const).map(([hindi, latin]) => [new RegExp(`(?<![\\p{L}\\p{M}])(?:${hindi})(?![\\p{L}\\p{M}])`, "gu"), latin]);

export const normalize = (text: string) =>
  FROM_DEVANAGARI.reduce((t, [hindi, latin]) => t.replace(hindi, latin), text.normalize("NFC")).toLowerCase().replace(/[’‘]/g, "'").replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/\s+/g, " ").trim();

function findBudget(t: string): number | undefined {
  const money = String.raw`(?:₹|rs\.?|inr|rupees)?\s*(\d{2,6})(?!\s*(?:min|minute|mins|km|star|\d))`;
  const before = new RegExp(String.raw`\b(?:under|below|less than|within|up ?to|at most|max(?:imum)?|not more than|budget(?: is| of)?|only have)\s*(?:of\s*)?${money}`).exec(t);
  const after = /(?:₹|rs\.?\s*)?(\d{2,6})\s*(?:₹|rs|rupees|rupaye|rupay)?\s*(?:se kam|ke andar|ke under|tak\b|max\b|or less|budget)/.exec(t);
  const found = before?.[1] ?? after?.[1];
  return found ? Number(found) : undefined;
}

const ALLERGEN_WORDS = [
  ...KNOWN_ALLERGENS.map((a) => a.replace("_", " ")), "peanuts", "groundnuts?", "tree nuts", "nuts?", "cashews?", "almonds?", "kaju", "badam",
  "milk", "lactose", "cheese", "wheat", "maida", "soya", "eggs?", "prawns?", "shrimps?", "crabs?", "moongphali", "mungfali",
];
const ALLERGEN = `(${ALLERGEN_WORDS.sort((a, b) => b.length - a.length).join("|")})`;

function findAllergens(t: string): string[] {
  const found: string[] = [];
  const text = t.replace(/\bnot allergic to [a-z ]+/g, " ");
  const patterns = [
    `\\b(?:no|without|avoid|skip|bina|minus)\\s+(?:any\\s+)?${ALLERGEN}\\b`,
    `\\b${ALLERGEN}[\\s-]?(?:free|allergy|allergic|nahi|nahin|mat|ke bina|se allergy)\\b`,
    `\\b(?:can't|cannot|can not|don't|do not)\\s+(?:eat|have|take)\\s+${ALLERGEN}\\b`,
  ];
  for (const p of patterns) for (const m of text.matchAll(new RegExp(p, "g"))) found.push(m[1]!);
  if (/\beggless\b/.test(text)) found.push("egg");
  // "allergic to X and Y": keep even words we do not know, so they are still matched against dish names.
  const list = /\ballerg(?:ic|y) to ([a-z ,&]+)/.exec(text)?.[1]?.split(/\b(?:but|so|please|order|get|i|under|with|for|give|show)\b/)[0];
  if (list) found.push(...list.split(/,|&|\band\b|\bor\b/).map((w) => w.trim()).filter((w) => w && w.split(" ").length <= 2));
  return normalizeAllergens(found);
}

function findDiet(t: string): Diet | undefined {
  if (/\bjain\b/.test(t)) return "jain";
  if (/\bnon[\s-]?veg/.test(t)) return undefined; // a preference, never a relaxation
  if (/\b(?:veg|vegetarian|shakahari|shudh)\b/.test(t)) return "veg";
  if (/\beggetarian\b/.test(t)) return "eggetarian";
  return undefined;
}

export function findQuantity(t: string): number | undefined {
  const m = /\b(?:make (?:it|that|them)|order|get(?: me)?|add|for|want|give me|mangwao|quantity(?: of)?|x)\s+(\d{1,2}|[a-z]+)\b(?!\s*(?:min|minute|mins|₹|rs|rupees))/g;
  for (const hit of t.matchAll(m)) {
    const n = /^\d+$/.test(hit[1]!) ? Number(hit[1]) : NUMBER_WORDS[hit[1]!];
    if (n) return n;
  }
  return undefined;
}

export function understand(message: string): Facts {
  const t = normalize(message);
  const eta = /\b(?:in|within|under|less than|below)\s*(\d{1,3})\s*(?:min|mins|minutes?)\b|\b(\d{1,3})\s*(?:min|mins|minutes?)\s*(?:mein|me|max|ke andar|se kam|or less)\b/.exec(t);
  const mild = /\b(?:less spicy|not (?:too )?spicy|mild|kam (?:teekha|mirchi|spicy)|no spice|not spicy|light)\b/.test(t);
  const hot = !mild && /\b(?:spicy|teekha|tikha|hot and spicy|fiery|mirchi)\b/.test(t);
  return {
    maxTotal: findBudget(t),
    dropBudget: /\b(?:no|ignore|forget|drop|remove)(?: the| my)? (?:budget|price limit|limit)\b|\bbudget (?:doesn't|does not) matter\b/.test(t) || undefined,
    allergens: findAllergens(t),
    diet: findDiet(t),
    maxEtaMinutes: eta ? Number(eta[1] ?? eta[2]) : undefined,
    minSpice: hot ? 4 : undefined,
    maxSpice: mild ? 2 : undefined,
    quantity: findQuantity(t),
  };
}

const HINDI = /[\u0900-\u097f]|\b(?:kuch|koi|mujhe|hume|chahiye|mangwao|mangao|mangwa|hai|hain|hoon|nahi|nahin|karo|kardo|kar do|kar de|teekha|tikha|meetha|halka|khana|khaana|bhook|bhookh|aur|ke|ka|ki|ko|mein|bhi|wala|wali|haan|accha|achha|acha|badhiya|andar|dikhao|bina|aaj|abhi|kya|yaar|bhai|jaldi|bhej|bhejo|chahte|thoda|zyada|sasta|kahan)\b/;
const ENGLISH = /\b(?:i|i'm|im|the|want|need|get|give|show|something|anything|for|with|without|make|it|order|under|add|my|is|are|what|which|from|please|can|you|no)\b/;

/** Undefined when the message does not tell, like "masala dosa": keep the language already in use. */
export function findLanguage(message: string): "en" | "hinglish" | undefined {
  const t = normalize(message);
  return HINDI.test(message) || HINDI.test(t) ? "hinglish" : ENGLISH.test(t) ? "en" : undefined;
}

const YES = "(?:yes|yep|yeah|yup|sure|ok|okay|confirm|confirmed|go ahead|do it|place it|place (?:the )?order|order (?:it|kar do|kardo)|please|haan|han|haanji|ha|ji|theek hai|thik hai|kar do|kardo|karo|bilkul|done|perfect|sounds good|looks good|great)";
const NO = "(?:no|nope|nah|cancel|stop|don't|do not|wait|nahi|nahin|mat karo|rehne do|not now|never mind|nevermind)";
const words = (t: string) => normalize(t).replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();

/** Letters the rules cannot read. "Yes" next to an unknown word may be "yes, but wait". */
const UNREAD = /[^\P{L}a-z]/u;

/** True only when the whole message is agreement. "Yes, but make it two" is not. */
export const isPureYes = (message: string) =>
  !/\d/.test(message) && !message.includes("?") && !UNREAD.test(normalize(message)) && new RegExp(`^${YES}(?: ${YES})*$`).test(words(message));

const PICK = "(?:(?:any|either|whichever|(?:the |your )?(?:closest|nearest|best|first|top))(?: (?:one|option|alternative|match|dish|thing))?(?: of (?:them|these|those|the two))?(?: (?:you have|you like|you think|you want|is|are|works?|fine|ok|okay|good|available|is fine|is ok|is good))*|you (?:choose|pick|decide)(?: (?:one|for me|the best one|the best|any))*|koi bhi(?: (?:ek|chalega|de do|kar do))*|(?:aap|tum) (?:hi )?(?:choose|decide|pick) (?:karo|kar do|kar lo))";
/** Leaves the choice to Genie, as in "get me the closest one" or "you choose". */
export const isAnyOfThese = (message: string) => !message.includes("?") && !UNREAD.test(normalize(message)) &&
  new RegExp(`^(?:(?:${YES}|fine|then|just) )*(?:(?:i'll|i will|i would|let's) )?(?:(?:get|give|take|have|order|add|bring|want)(?: me| us)? )?(?:(?:\\d{1,2}|${Object.keys(NUMBER_WORDS).join("|")}) of )?${PICK}(?: (?:please|then|for me|thanks|instead|${YES}))*$`)
    .test(normalize(message).replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim());

/** Wants to look before choosing: a question, or "show me". */
export const isBrowsing = (message: string) =>
  /\?|\b(?:which|what|show|list|see|options?|menu|suggest\w*|recommend\w*|any|tell|compare|open|have|kya|kaun\w*|dikhao|batao)\b/.test(normalize(message));

export const isPureNo = (message: string) => new RegExp(`^${NO}(?: ${NO}| it| the order| please| thanks)*$`).test(words(message));
