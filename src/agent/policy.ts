/**
 * Decides what to do with a message before any model is called. Pure function:
 * no database, no network, so each rule can be read and tested on its own.
 */
import { phrases, type Lang } from "./phrases";
import { findQuantity, isAnyOfThese, isPureNo, isCheckout, isPureYes, normalize } from "./understand";

export type PolicyState = {
  /** Ids and names in the cart. */
  cart: { dishId: string; name: string }[];
  /** The previous turn ended with an order summary, so this message answers it. */
  hasPendingPreview: boolean;
  /** An order that is not delivered or cancelled yet. */
  activeOrderId: string | null;
  /** We already asked something and this message is the answer. Never ask twice in a row. */
  justAsked: boolean;
  /** Dishes offered as a question in the last reply, best first. */
  offered?: string[];
  lang?: Lang;
};

export type Decision =
  | { kind: "place" }
  | { kind: "preview" }
  | { kind: "discard_preview" }
  | { kind: "track"; orderId: string }
  | { kind: "cancel"; orderId: string }
  | { kind: "set_quantity"; dishId: string; quantity: number }
  | { kind: "add_offered"; dishId: string }
  | { kind: "ask"; question: string; suggestions: string[] }
  | { kind: "act" };

/** Words that carry no hint about which food the user wants. */
const EMPTY_WORDS = new Set(
  ("a an the some something anything whatever kuch koi bhi i i'm im am we me my mujhe hume us you want wanna need would like love to eat have order get give show find bring " +
    "suggest recommend food foods khana khaana meal dish item thing stuff nice good great tasty yummy delicious best acha accha achha badhiya mast " +
    "hungry bhook bhookh lagi hai hoon hu ho please pls plz can could for of from with and or now today abhi aaj really very so just hey hi hello genie do karo mangwao mangao chahiye dikhao khilao khilado khila khane lao bhejo bhej de dena dedo mere liye yaar bhai " +
    "it that this same more order. surprise up what's what is there to eat on menu").split(" "),
);

export const contentWords = (t: string) => t.replace(/[^a-z0-9' ]+/g, " ").split(" ").filter((w) => w && !EMPTY_WORDS.has(w));

const QUANTITY_EDIT = /^(?:please |ok |okay )?(?:make|change|set)(?: (?:it|that|them|this))?(?: to)? (?:\d{1,2}|[a-z]+)(?: (?:please|instead|plates?|portions?))*$/;

/** The whole message asks to cancel. "Can I cancel?" and "cancel the drink" are left to the model. */
const CANCEL = /^(?:(?:please|pls|ok|okay|no|wait|sorry|actually|genie)[, ]+)*(?:i (?:want|need) to )?cancel(?: (?:it|that|this|(?:(?:the|my|that|this) )?(?:last )?order))?(?: (?:please|now|kar ?do|karo|kar dijiye))*$|^(?:(?:mera|yeh|ye|woh|please) )*order cancel (?:kar ?do|karo|kar dijiye|please)$/;

export function decide(message: string, s: PolicyState): Decision {
  const t = normalize(message).replace(/[.!]+$/, "");
  const say = phrases[s.lang ?? "en"];

  if (s.hasPendingPreview && isPureYes(t)) return { kind: "place" };
  if (s.hasPendingPreview && isPureNo(t)) return { kind: "discard_preview" };

  // A yes that comes late does not order: show the current summary and ask again.
  if (s.cart.length > 0 && !s.justAsked && isPureYes(t)) return { kind: "preview" };
  if (s.cart.length > 0 && isCheckout(t)) return { kind: "preview" };

  if (s.activeOrderId && /\b(?:track|status|where(?:'s| is) my (?:order|food)|kahan hai|kitna time|how long)\b/.test(t)) {
    return { kind: "track", orderId: s.activeOrderId };
  }

  // Cancelling is only possible for about a minute, so it must not depend on a model.
  if (s.activeOrderId && !s.hasPendingPreview && CANCEL.test(t)) return { kind: "cancel", orderId: s.activeOrderId };

  // We offered real dishes and the user left the choice to us. Offering again would go round in circles.
  if (s.offered?.length && isAnyOfThese(t)) return { kind: "add_offered", dishId: s.offered[0]! };

  const edit = t.replace(/,? (?:up ?to|under) (?:₹|rs\.? ?)?\d+$/, ""); // the budget part is read separately
  const quantity = findQuantity(edit);
  if (quantity && QUANTITY_EDIT.test(edit)) {
    // "Make it two" points at something. With nothing, or several things, to point at, we have to ask.
    if (s.cart.length === 1) return { kind: "set_quantity", dishId: s.cart[0]!.dishId, quantity };
    if (s.cart.length === 0) {
      return { kind: "ask", question: say.emptyQuantity(quantity), suggestions: ["Chicken biryani", "Masala dosa", "Something spicy"] };
    }
    return { kind: "ask", question: say.whichOne(quantity), suggestions: s.cart.slice(0, 4).map((c) => `Make the ${c.name} ${quantity}`) };
  }

  if (!s.justAsked && contentWords(t).length === 0) {
    return { kind: "ask", question: say.mood, suggestions: say.moodOptions };
  }
  return { kind: "act" };
}
