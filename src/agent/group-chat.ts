/** Genie for a friend in a group order. The same chat as everyone else's, with tools that can only choose dishes. */
import type { Db } from "../db/client";
import { chatThread } from "../db/schema";
import { addMemberAllergens, requireMember } from "../domain/group";
import { messagesOf, sendMessage } from "./chat";
import type { Candidate } from "./models";
import { newState, type GenieEvent, type TurnInput } from "./types";
import { understand } from "./understand";

export async function groupMessages(db: Db, groupId: string, secret: string | null) {
  return messagesOf(db, (await requireMember(db, groupId, secret)).me.id);
}

export async function sendGroupMessage(
  db: Db, groupId: string, secret: string, input: Extract<TurnInput, { kind: "message" | "add" }>,
  onEvent: (e: GenieEvent) => void, options: { signal?: AbortSignal; chain?: Candidate[] } = {},
) {
  const { me, host } = await requireMember(db, groupId, secret);
  if (input.kind === "message" && /allerg/i.test(input.text)) {
    const { allergens } = understand(input.text);
    if (allergens.length) await addMemberAllergens(db, groupId, secret, allergens);
  }
  await db.insert(chatThread).values({ id: me.id, userId: host.userId, title: "Group order", state: newState() }).onConflictDoNothing();
  await sendMessage(db, host.userId, me.id, input, onEvent, { ...options, guest: { groupId, secret, hostId: host.userId } });
}
