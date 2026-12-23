import { trackOrder } from "@/domain/orders";
import { toSnake } from "@/lib/case";
import { userRoute } from "@/lib/http";
import { eventStream } from "@/lib/sse";

export const maxDuration = 300;

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
});

/** Pushes the order each time its status changes, until it is delivered or cancelled. */
export const GET = userRoute<{ id: string }>(async ({ db, userId, request, params }) => {
  let order = await trackOrder(db, userId, params.id);
  return eventStream(request, async (send, signal) => {
    send(toSnake(order));
    while (!signal.aborted && order.status !== "DELIVERED" && order.status !== "CANCELLED") {
      await wait(3000, signal);
      if (signal.aborted) return;
      const next = await trackOrder(db, userId, params.id);
      if (next.status !== order.status) send(toSnake(next));
      order = next;
    }
  });
});
