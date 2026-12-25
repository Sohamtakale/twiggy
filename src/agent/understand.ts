/**
 * Reads hard facts out of a message with plain rules, in English and Hinglish.
 * Safety limits must not depend on a model noticing them, so they are found here
 * and added to every tool call by the harness.
 */
import { KNOWN_ALLERGENS, normalizeAllergens, VEGAN, type Diet } from "../domain/constraints";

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

/** Phones and fast typing drop the apostrophe. */
const withApostrophes = (t: string) => t.replace(/\b(ca|do|does|did|wo|is)nt\b/g, "$1n't");

function findBudget(text: string): number | undefined {
  const t = withApostrophes(text).replace(/\b(\d+(?:\.\d+)?) ?k\b/g, (_, n: string) => String(Number(n) * 1000));
  const money = String.raw`(?:₹|rs\.?|inr|rupees)?\s*(\d{2,6})(?!\s*(?:min|minute|mins|km|star|hours?|people|persons?|plates?|portions?|pieces?|items?|dish|dosa|idli|biryani|\d))`;
  const before = new RegExp(String.raw`\b(?:under|below|less than|within|up ?to|at most|max(?:imum)?|cheaper than|(?:no|not) (?:more than|over|above|higher than)|budget(?: is| of)?|only have|have only|only got|got only|(?:can't|cannot|can not|don't|do not|won't)(?: want to)? (?:spend|pay|go) (?:more than|over|above|beyond))\s*(?:of\s*)?${money}`).exec(t);
  const after = /(?:₹|rs\.?\s*)?(\d{2,6})\s*(?:₹|rs|rupees|rupaye|rupay)?\s*(?:se kam|se (?:zyada|jyada|upar) (?:nahi|nahin|mat|na)\b|ke andar|ke under|tak\b|max\b|or less|budget)/.exec(t);
  const flat = /\bfor (?:(?:₹|rs\.?) ?(\d{2,6})|(\d{2,6}) ?(?:rs|rupees|rupaye))\b/.exec(t); // "dinner for 300 rupees"
  const found = before?.[1] ?? after?.[1] ?? flat?.[1] ?? flat?.[2];
  return found ? Number(found) : undefined;
}

const ALLERGEN_WORDS = [
  ...KNOWN_ALLERGENS.map((a) => a.replace("_", " ")), "peanuts", "groundnuts?", "tree nuts", "nuts?", "cashews?", "almonds?", "kaju", "badam",
  "hazelnuts?", "walnuts?", "pistachios?", "cashew nuts", "dry fruits", "milk", "lactose", "cheese", "curd", "yogh?urt", "wheat", "maida", "atta", "soya", "tofu", "eggs?", "anda", "seafood", "sea food", "shell fish", "fish", "prawns?", "shrimps?", "crabs?", "moongphali", "mungfali",
];
const ALLERGEN = `(${ALLERGEN_WORDS.sort((a, b) => b.length - a.length).join("|")})`;

/** "Dairy", "dairy or nuts", "egg, dairy and soy". A comma alone does not continue the list: "no peanuts, egg fried rice". */
const ALLERGEN_LIST = `(${ALLERGEN}(?:(?:, ?${ALLERGEN})*,? ?(?:and|or|&|aur|ya) (?:no |any )?${ALLERGEN})*)`;
/** Words that show the sentence has moved on from the allergy. */
const MOVED_ON = /\b(?:some(?:thing)?|any(?:thing)?|want|need|find|suggest|recommend|love|like|curry|biryani|dosa|food|dish|meal|lunch|dinner|breakfast|snacks?|dessert|spicy|sweet|chinese)\b/;

function findAllergens(t: string): string[] {
  const found: string[] = [];
  const text = withApostrophes(t).replace(/\bnot allergic to [a-z ]+/g, " ");
  const patterns = [
    `\\b(?:no|without|avoid|skip|bina|minus|nothing (?:with|containing)|intolerant to)\\s+(?:any\\s+)?${ALLERGEN_LIST}\\b`,
    `\\b(${ALLERGEN})[\\s-]?(?:free|allergy|allergic|intoleran(?:t|ce)|nahi|nahin|mat|ke bina|se (?:allergy|problem)|makes? me (?:sick|ill))\\b`,
    `\\b(?:can't|cannot|can not|don't|do not)\\s+(?:eat|have|take|digest)\\s+(?:any\\s+)?${ALLERGEN_LIST}\\b`,
  ];
  for (const p of patterns) for (const m of text.matchAll(new RegExp(p, "g"))) found.push(...m[1]!.split(/,|&|\b(?:and|or|aur|ya|no|any)\b/));
  if (/\b(?:vegan|plant[\s-]based)\b/.test(text)) found.push(...VEGAN.allergens);
  if (/\beggless\b/.test(text)) found.push("egg");
  // "allergic to X and Y": keep even words we do not know, so they are still matched against dish names.
  const list = /\ballerg(?:ic|y) to ([a-z ,&]+)/.exec(text)?.[1]?.split(/\b(?:but|so|please|order|get|i|under|with|for|give|show)\b/)[0];
  if (list) found.push(...list.split(/,|&|\band\b|\bor\b/).map((w) => w.trim()).filter((w) => w && w.split(" ").length <= 2 && !MOVED_ON.test(w)));
  return normalizeAllergens(found);
}

function findDiet(t: string): Diet | undefined {
  if (/\bjain\b|\b(?:no|without) onions?,? (?:and |or |& )?(?:no |without )?garlic\b/.test(t)) return "jain";
  if (/\bnot (?:a |an )?(?:pure )?veg/.test(t)) return undefined;
  if (/\b(?:vegan|plant[\s-]based)\b/.test(t)) return VEGAN.diet;
  if (/\b(?:don't|dont|do not|can't|cant|never) eat (?:any )?(?:meat|non[\s-]?veg)\b|\b(?:no|without) meat\b/.test(t)) return "veg";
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
  const t = normalize(message).replace(/\bhalf (?:an )?hour\b|\baadhe ghante\b/g, "30 minutes").replace(/\b(?:an|one|1) hour\b/g, "60 minutes");
  const eta = /\b(?:in|within|under|less than|below|no more than|not more than)\s*(\d{1,3})\s*(?:min|mins|minutes?)\b|\b(\d{1,3})\s*(?:min|mins|minutes?)\s*(?:mein|me|max|ke andar|se kam|or less)\b/.exec(t);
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

const YES = "(?:yes+|y|yep|yeah|yup|sure|ok|okay|confirm(?: (?:it|(?:the |my )?order))?|confirmed|go ahead(?: and (?:place|order|confirm) it)?|do it|let's do it|place it|place (?:the |my )?order|that's right|order (?:it|kar do|kardo)|please|haan|han|haanji|ha|ji|theek hai|thik hai|kar do|kardo|karo|bilkul|done|perfect|sounds good|looks good|great)";
const NO = "(?:no|nope|nah|cancel|stop|don't|do not|wait|nahi|nahin|mat karo|rehne do|not now|never mind|nevermind)";
const words = (t: string) => normalize(t).replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();

/** Letters the rules cannot read. "Yes" next to an unknown word may be "yes, but wait". */
const UNREAD = /[^\P{L}a-z]/u;

/** True only when the whole message is agreement. "Yes, but make it two" is not. */
export function isPureYes(message: string): boolean {
  if (/[👎❌🚫✋🛑]/u.test(message)) return false;
  const said = message.replace(/[👍👌✅]\p{Emoji_Modifier}?/gu, " yes ");
  // "Yes now" and "yes thanks" agree. "Ok thanks" is how people end a chat, so thanks count only after a clear yes.
  const plain = /^(?:yes|yep|yeah|yup|haan|confirm|place)/.test(words(said)) ? words(said).replace(/ (?:thanks|thank you)$/, "") : words(said);
  return !/\d/.test(said) && !said.includes("?") && !UNREAD.test(normalize(said)) && new RegExp(`^${YES}(?: (?:${YES}|now))*$`).test(plain);
}

const PICK = "(?:(?:any|either|whichever|(?:the |your )?(?:closest|nearest|best|first|top))(?: (?:one|option|alternative|match|dish|thing))?(?: of (?:them|these|those|the two))?(?: (?:you have|you like|you think|you want|is|are|works?|fine|ok|okay|good|available|is fine|is ok|is good))*|you (?:choose|pick|decide)(?: (?:one|for me|the best one|the best|any))*|koi bhi(?: (?:ek|chalega|de do|kar do))*|(?:aap|tum) (?:hi )?(?:choose|decide|pick) (?:karo|kar do|kar lo))";
/** Leaves the choice to Genie, as in "get me the closest one" or "you choose". */
export const isAnyOfThese = (message: string) => !message.includes("?") && !UNREAD.test(normalize(message)) &&
  new RegExp(`^(?:(?:${YES}|fine|then|just) )*(?:(?:i'll|i will|i would|let's) )?(?:(?:get|give|take|have|order|add|bring|want)(?: me| us)? )?(?:(?:\\d{1,2}|${Object.keys(NUMBER_WORDS).join("|")}) of )?${PICK}(?: (?:please|then|for me|thanks|instead|${YES}))*$`)
    .test(normalize(message).replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim());

/** Finished choosing, as in "checkout" or "that's all". This shows the bill. It never places an order. */
export const isCheckout = (message: string) => !UNREAD.test(normalize(message)) && !/\d/.test(message) &&
  new RegExp(`^(?:(?:${YES}|now|then|and|so|genie|i want to|let's|can you|can i|show(?: me)?|give me|see) )*(?:check ?out(?: (?:my |the )?(?:cart|order))?|(?:review |show )?(?:my |the )?(?:order summary|final bill|bill|cart total)|review (?:my |the )?order|that's (?:all|it|everything)|that is (?:all|it|everything)|i'm done|i am done|nothing else|bas(?: (?:itna|itna hi|ho gaya))?|bill (?:dikhao|banao|do))(?: (?:please|now|thanks|thank you|dikhao|karo|kar do))*$`)
    .test(words(message));

/** Wants to look before choosing: a question, or "show me". */
export const isBrowsing = (message: string) =>
  /\?|\b(?:which|what|show|list|see|options?|menu|suggest\w*|recommend\w*|any|tell|compare|open|have|kya|kaun\w*|dikhao|batao)\b/.test(normalize(message));

/** Asked only to see dishes: "show me something light". Adding one would answer a question nobody asked. */
export const isOnlyLooking = (message: string) => {
  const t = normalize(message).trim();
  return /^(?:(?:please|pls|genie|hey|ok|okay|can you|could you) )*(?:show(?: me| us)?|list|dikhao|let me see)\b/.test(t) &&
    !/\b(?:add|order|buy|cart|get me|i'll (?:take|have)|mangwao|mangao|daal do)\b/.test(t);
};

export const isPureNo = (message: string) => new RegExp(`^${NO}(?: ${NO}| it| the order| please| thanks)*$`).test(words(message));
