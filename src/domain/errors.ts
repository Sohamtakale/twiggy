export type ErrorCode =
  | "ALLERGEN_BLOCKED" | "DIET_BLOCKED" | "RESTAURANT_CLOSED" | "RESTAURANT_NOT_FOUND" | "DISH_NOT_FOUND"
  | "OUT_OF_DELIVERY_AREA" | "CART_RESTAURANT_CONFLICT" | "CART_EMPTY" | "NOT_IN_CART" | "QUANTITY_INVALID"
  | "BUDGET_EXCEEDED" | "CONFIRMATION_NOT_FOUND" | "CONFIRMATION_EXPIRED" | "CONFIRMATION_USED"
  | "CONFIRMATION_STALE" | "HIGH_VALUE_CONFIRMATION_REQUIRED" | "ORDER_NOT_FOUND" | "CANCEL_NOT_ALLOWED"
  | "GROUP_CLOSED" | "GROUP_FULL" | "PROFILE_MISSING" | "UNAUTHENTICATED" | "RATE_LIMITED" | "INVALID_INPUT";

/** An expected refusal. `nextStep` tells a person or a model how to recover. */
export class DomainError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly nextStep: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "DomainError";
  }
}
