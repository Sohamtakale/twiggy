/** Stores conversations and runs turns for signed-in users. */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, exists, not } from "drizzle-orm";
import type { Db } from "../db/client";
import { chatMessage, chatThread, groupMember, llmUsage } from "../db/schema";
import { DomainError } from "../domain/errors";
import { currentMoment } from "../domain/moment";
import type { Guest } from "../mcp/group-server";
import { runTurn } from "./harness";
import type { Candidate } from "./models";
import { newState, type GenieEvent, type ThreadState, type ToolEvent, type TurnInput } from "./types";

/** A friend's chat in a group order is kept under the host, with the friend's id. It is private: the host's own chats never include it. */
const friendsChat = (db: Db) => exists(db.select({ id: groupMember.id }).from(groupMember).where(eq(groupMember.id, chatThread.id)));

async function ownThread(db: Db, userId: string, threadId: string, isGuest = false) {
  const [row] = await db.select().from(chatThread).where(and(eq(chatThread.id, threadId), eq(chatThread.userId, userId), isGuest ? friendsChat(db) : not(friendsChat(db))));
  if (!row) throw new DomainError("INVALID_INPUT", "That chat does not exist.", "Start a new chat.");
  return row;
}

export async function latestThread(db: Db, userId: string) {
  const [thread] = await db.select().from(chatThread).where(and(eq(chatThread.userId, userId), not(friendsChat(db)))).orderBy(desc(chatThread.updatedAt)).limit(1);
  if (!thread) return null;
  const state = thread.state as ThreadState;
  return {
    threadId: thread.id, pendingConfirmationId: state.pending?.confirmationId ?? null,
    messages: await messagesOf(db, thread.id),
  };
}

export async function messagesOf(db: Db, threadId: string) {
  const messages = await db.select().from(chatMessage).where(eq(chatMessage.threadId, threadId)).orderBy(asc(chatMessage.turn), asc(chatMessage.createdAt));
  return messages.map((m) => ({ id: m.id, role: m.role, text: m.text, events: m.events as GenieEvent[] }));
}

export async function createThread(db: Db, userId: string): Promise<string> {
  const id = randomUUID();
  await db.insert(chatThread).values({ id, userId, title: "New chat", state: newState() });
  return id;
}

/** Keeps the last status of each tool call, and drops what is only useful while streaming. */
function toStore(events: GenieEvent[]): GenieEvent[] {
  const lastTool = new Map(events.filter((e): e is ToolEvent => e.type === "tool").map((e) => [e.id, e]));
  return events.filter((e) => (e.type === "tool" ? e.status === "running" && lastTool.has(e.id) : e.type !== "text" && e.type !== "cart"))
    .map((e) => (e.type === "tool" ? lastTool.get(e.id)! : e));
}

const BUTTON_TEXT = { confirm: "Yes, place the order", add: "Add this one", checkout: "Check out my cart" };
const shownText = (input: TurnInput) => (input.kind === "message" ? input.text : BUTTON_TEXT[input.kind]);

export async function sendMessage(db: Db, userId: string, threadId: string, input: TurnInput, onEvent: (e: GenieEvent) => void, options: { signal?: AbortSignal; chain?: Candidate[]; guest?: Guest } = {}) {
  const thread = await ownThread(db, userId, threadId, options.guest !== undefined);
  const recent = await db.select({ role: chatMessage.role, text: chatMessage.text }).from(chatMessage)
    .where(eq(chatMessage.threadId, threadId)).orderBy(desc(chatMessage.turn), desc(chatMessage.createdAt)).limit(6);
  const events: GenieEvent[] = [];
  const receivedAt = new Date();
  const { state, usage } = await runTurn({
    db, userId, input, state: thread.state as ThreadState, history: recent.reverse(),
    emit: (e) => { events.push(e); onEvent(e); }, moment: async (city) => (await currentMoment(city)).line, ...options,
  });
  const reply = events.map((e) => (e.type === "text" ? e.delta : "")).join("");
  await db.transaction(async (tx) => {
    await tx.insert(chatMessage).values([
      { id: randomUUID(), threadId, turn: state.turn, role: "user", text: shownText(input), events: [], createdAt: receivedAt },
      { id: randomUUID(), threadId, turn: state.turn, role: "assistant", text: reply || "…", events: toStore(events), createdAt: new Date() },
    ]);
    await tx.update(chatThread).set({
      state, updatedAt: new Date(), ...(state.turn === 1 ? { title: shownText(input).slice(0, 60) } : {}),
    }).where(eq(chatThread.id, threadId));
    if (usage.length) {
      await tx.insert(llmUsage).values(usage.map((u) => ({ id: randomUUID(), userId, ...u })));
    }
  });
}
