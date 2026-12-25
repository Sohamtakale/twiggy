import { z } from "zod";
import { MAX_SPOKEN, sayAloud } from "@/agent/voice";
import { readJson, userRoute } from "@/lib/http";
import { enforceLimit } from "@/lib/rate-limit";

export const maxDuration = 20;
const body = z.object({ text: z.string().trim().min(1).max(MAX_SPOKEN) });

/** Speech for one reply. 204 means "use the browser's voice". */
export const POST = userRoute(async ({ db, userId, request }) => {
  const { text } = body.parse(await readJson(request));
  await enforceLimit(db, `speak:${userId}`, 60, 600);
  await enforceLimit(db, "speak:all", 600, 3600);
  const audio = await sayAloud(text);
  return audio ? new Response(new Uint8Array(audio), { headers: { "content-type": "audio/wav", "cache-control": "no-store" } }) : new Response(null, { status: 204 });
}, { loginOnly: true });
