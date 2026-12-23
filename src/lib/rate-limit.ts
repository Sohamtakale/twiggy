import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { requestCounter } from "../db/schema";
import { DomainError } from "../domain/errors";

/** Allows `max` hits per key per window. One atomic statement, so parallel requests cannot slip past. */
export async function enforceLimit(db: Db, key: string, max: number, windowSeconds: number) {
  const expired = sql`${requestCounter.windowStart} < now() - make_interval(secs => ${windowSeconds})`;
  const [row] = await db.insert(requestCounter).values({ key, count: 1, windowStart: sql`now()` })
    .onConflictDoUpdate({
      target: requestCounter.key,
      set: {
        count: sql`case when ${expired} then 1 else ${requestCounter.count} + 1 end`,
        windowStart: sql`case when ${expired} then now() else ${requestCounter.windowStart} end`,
      },
    }).returning({ count: requestCounter.count });
  if (row!.count > max) throw new DomainError("RATE_LIMITED", "Too many requests.", "Wait a minute and try again.");
}
