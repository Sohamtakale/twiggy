export const LIFECYCLE = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type LiveStatus = (typeof LIFECYCLE)[number];
export type OrderStatus = LiveStatus | "CANCELLED";

/** Seconds after placement at which each status begins, at speed 1. */
const STARTS_AT: Record<LiveStatus, number> = {
  PLACED: 0, ACCEPTED: 15, PREPARING: 60, OUT_FOR_DELIVERY: 120, DELIVERED: 180,
};

/** When the simulator will deliver an order. */
export const arrivesAt = (placedAt: Date, speed = 1) => new Date(placedAt.getTime() + (STARTS_AT.DELIVERED * 1000) / speed);

/**
 * Every status reached by `now`, with the moment it began. Status depends only
 * on elapsed time, so there is no background worker to crash or fall asleep.
 */
export function timeline(placedAt: Date, now: Date, speed = 1): { status: LiveStatus; at: Date }[] {
  return LIFECYCLE
    .map((status) => ({ status, at: new Date(placedAt.getTime() + (STARTS_AT[status] * 1000) / speed) }))
    .filter((e) => e.status === "PLACED" || e.at <= now);
}

export function canCancel(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED";
}
