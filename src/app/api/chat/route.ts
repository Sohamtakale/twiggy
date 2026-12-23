import { createThread, latestThread, sendMessage } from "@/agent/chat";
import { requireProfile } from "@/domain/profile";
import { readJson, userRoute } from "@/lib/http";
import { chatBody } from "@/lib/inputs";
import { enforceLimit } from "@/lib/rate-limit";
import { eventStream } from "@/lib/sse";

export const maxDuration = 60;

export const GET = userRoute(async ({ db, userId }) => ({ thread: await latestThread(db, userId) }), { loginOnly: true });

/** Starts an empty conversation. */
export const PUT = userRoute(async ({ db, userId }) => ({ threadId: await createThread(db, userId) }), { loginOnly: true });

export const POST = userRoute(async ({ db, userId, request }) => {
  const { threadId, input } = chatBody.parse(await readJson(request));
  await requireProfile(db, userId);
  await enforceLimit(db, `chat:${userId}`, 60, 3600); // keeps one person from using up the free models
  const id = threadId ?? await createThread(db, userId);
  return eventStream(request, async (send, signal) => {
    send({ type: "thread", threadId: id });
    await sendMessage(db, userId, id, input, send, { signal });
  });
}, { loginOnly: true });
