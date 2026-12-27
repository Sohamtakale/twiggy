import { groupMessages, sendGroupMessage } from "@/agent/group-chat";
import { requireMember } from "@/domain/group";
import { groupRoute, readJson } from "@/lib/http";
import { groupChatBody } from "@/lib/inputs";
import { enforceLimit } from "@/lib/rate-limit";
import { eventStream } from "@/lib/sse";

export const maxDuration = 60;

export const GET = groupRoute(async ({ db, groupId, secret }) => ({ messages: await groupMessages(db, groupId, secret) }));

/** One message from a friend to their own Genie. */
export const POST = groupRoute(async ({ db, groupId, secret, request }) => {
  const { input } = groupChatBody.parse(await readJson(request));
  const { me } = await requireMember(db, groupId, secret);
  // Friends need no account, so the free models are protected per person and per group.
  await enforceLimit(db, `group-chat:${me.id}`, 30, 3600);
  await enforceLimit(db, `group-chats:${groupId}`, 120, 3600);
  return eventStream(request, (send, signal) => sendGroupMessage(db, groupId, secret!, input, send, { signal }));
});
