/** Everything Genie says without a model, in the two languages it speaks. */
export type Lang = "en" | "hinglish";

const en = {
  mood: "Happy to help! What are you in the mood for: something spicy, something light, a full meal or a dessert?",
  moodOptions: ["Something spicy", "Something light", "A filling meal", "A dessert"],
  emptyQuantity: (n: number) => `Happy to, but your cart is empty. Which dish would you like ${n} of?`,
  whichOne: (n: number) => `Which one should I change to ${n}?`,
  stale: "That summary is out of date. Here is the current one.",
  discarded: "Okay, I haven't ordered anything. Your cart is still here. What would you like to change?",
  emptyCart: "Your cart is empty. What would you like to eat?",
  overBudget: (n: number) => `This is above your usual budget of ₹${n}.`,
  highValue: "It is above ₹2,000, so I'll ask you twice.",
  summary: (total: number, eta: number | null) => `Total ₹${total}, arriving in about ${eta} minutes. Shall I place this order?`,
  placed: (from: string, eta: number) => `Done! Your order from ${from} is placed. It should arrive in about ${eta} minutes.`,
  askAgain: (total: number) => `Just to be sure: this order is ₹${total}, which is above ₹2,000. Do you really want to place it?`,
  changed: "Something changed since that summary, so I haven't ordered. Please check it again.",
  status: (from: string, status: string) => `Your order from ${from} is ${status}.`,
  added: (name: string, price: number, from: string) => `I added ${name} (₹${price}) from ${from}.`,
  found: "Here is what I found.",
  closest: (list: string) => `The closest I can get is ${list}. Would you like one of these?`,
  or: "or",
  confused: "Sorry, I couldn't work that out. Could you say it another way?",
  basicFound: "Here are the best matches I found. Tap one to add it.",
  basicNone: "I couldn't find anything that fits. Try a dish name like \"masala dosa\", or loosen the budget or time.",
};

const hinglish: typeof en = {
  mood: "Zaroor! Kya mood hai: kuch teekha, kuch halka, pura khana ya kuch meetha?",
  moodOptions: ["Kuch teekha", "Kuch halka", "Pura khana", "Kuch meetha"],
  emptyQuantity: (n) => `Zaroor, par cart abhi khaali hai. Kaunsi dish ${n} chahiye?`,
  whichOne: (n) => `Kaunsi dish ${n} karni hai?`,
  stale: "Woh summary purani ho gayi hai. Yeh rahi nayi.",
  discarded: "Theek hai, maine kuch order nahi kiya. Cart waisa hi hai. Kya badalna hai?",
  emptyCart: "Cart khaali hai. Kya khaoge?",
  overBudget: (n) => `Yeh aapke usual budget ₹${n} se zyada hai.`,
  highValue: "Yeh ₹2,000 se zyada hai, isliye main do baar poochunga.",
  summary: (total, eta) => `Total ₹${total}, lagbhag ${eta} minute mein aa jayega. Order kar doon?`,
  placed: (from, eta) => `Ho gaya! ${from} se order place ho gaya. Lagbhag ${eta} minute mein aa jayega.`,
  askAgain: (total) => `Ek baar aur pooch raha hoon: yeh order ₹${total} ka hai, ₹2,000 se zyada. Pakka order karna hai?`,
  changed: "Summary ke baad kuch badal gaya, isliye maine order nahi kiya. Ek baar phir dekh lijiye.",
  status: (from, status) => `${from} wala order abhi: ${status}.`,
  added: (name, price, from) => `${from} se ${name} (₹${price}) add kar diya.`,
  found: "Yeh mila.",
  closest: (list) => `Sabse kareeb yeh hai: ${list}. Inmein se koi chahiye?`,
  or: "ya",
  confused: "Maaf kijiye, samajh nahi aaya. Thoda alag tarah se bataiye?",
  basicFound: "Yeh sabse achhe options mile. Add karne ke liye tap karein.",
  basicNone: "Kuch match nahi hua. \"Masala dosa\" jaisa naam try karein, ya budget ya time badhayein.",
};

export const phrases = { en, hinglish };
