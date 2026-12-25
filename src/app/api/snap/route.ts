import { MAX_PHOTO_BYTES, nameDish } from "@/agent/snap";
import { DomainError } from "@/domain/errors";
import { userRoute } from "@/lib/http";
import { enforceLimit } from "@/lib/rate-limit";

export const maxDuration = 30;

/** Takes the photo as the request body. It is read once and never stored. */
export const POST = userRoute(async ({ db, userId, request }) => {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_PHOTO_BYTES) throw new DomainError("INVALID_INPUT", "That photo is too large.", "Send a photo under 1.5 MB.");
  await enforceLimit(db, `snap:${userId}`, 10, 600);
  await enforceLimit(db, "snap:all", 100, 3600);
  return nameDish(db, new Uint8Array(await request.arrayBuffer()), undefined, request.signal);
}, { loginOnly: true });
