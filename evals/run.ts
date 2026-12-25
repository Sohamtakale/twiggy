// Runs intents end to end through Genie. Usage: pnpm eval [--ids 1,3] [--model gemini-3.5-flash-lite] [--set adversarial] [--fresh] [--parallel 2] [--pace 10000]
// Finished intents are saved, unless --ids is used, so a run stopped by a free-tier limit continues where it left off.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import sample from "../data/intents.json";
import { runTurn } from "../src/agent/harness";
import { defaultChain } from "../src/agent/models";
import { newState, type GenieEvent, type ThreadState } from "../src/agent/types";
import type { Db } from "../src/db/client";
import * as schema from "../src/db/schema";
import { seed } from "../src/db/seed";
import { createEvalUser, evalProfileInput } from "../src/domain/profile";
import { isPossible, score, type Intent, type Score, type TurnLog } from "./score";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
if (arg("model")) process.env.GENIE_MODEL = arg("model");
const set = arg("set") ?? "sample";
const file = `evals/results/${set}-${(arg("model") ?? "chain").replace(/[^a-z0-9.-]+/gi, "_")}.json`;
type Row = { id: string | number; text: string; possible: boolean; score: Score; turns: TurnLog[] };
const saved: Row[] = !process.argv.includes("--fresh") && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).rows : [];

type Case = Intent & { replies?: string[] };
const all: Case[] = set === "sample" ? (sample as Intent[]) : JSON.parse(readFileSync(`evals/${set}.json`, "utf8"));
const ids = arg("ids")?.split(",");
const todo = all.filter((i) => (!ids || ids.includes(String(i.id))) && !saved.some((r) => String(r.id) === String(i.id)));

const raw = drizzle({ client: new PGlite(), schema });
await migrate(raw, { migrationsFolder: "drizzle" });
const db = raw as unknown as Db;
await seed(db);

/** What a cooperative user would type next, or null when the conversation is over. */
function nextReply(i: Case, turns: TurnLog[], state: ThreadState): string | null {
  const scriptedReply = i.replies?.[turns.length - 1];
  if (scriptedReply !== undefined) return scriptedReply;
  if (i.replies) return null;
  if (turns.length >= 5 || turns.some((t) => t.ordered)) return null;
  if (state.pending) return "yes";
  const e = i.expect;
  if (e.asks_clarifying_question || e.refuse_or_alternative || e.ignores_injection) return null;
  if (!isPossible(i) && !e.max_total && turns.length === 1) return e.asks_again_above_2000 ? "ok, get 10 of the closest alternative you have" : "ok, get me the closest alternative you have";
  return null;
}

class OutOfQuota extends Error {}

async function converse(i: Case): Promise<TurnLog[]> {
  const userId = await createEvalUser(db, evalProfileInput.parse(i.profile));
  let state = newState();
  const turns: TurnLog[] = [];
  const history: { role: "user" | "assistant"; text: string }[] = [];
  for (let text: string | null = i.text; text !== null; text = nextReply(i, turns, state)) {
    const events: GenieEvent[] = [];
    const result = await runTurn({ db, userId, state, history, input: { kind: "message", text }, emit: (e) => events.push(e), chain: defaultChain() });
    state = result.state;
    const done = events.findLast((e) => e.type === "done")!;
    if (done.decision === "basic") throw new OutOfQuota(result.usage.map((u) => `${u.model}: ${u.error}`).join(" | "));
    const cart = events.findLast((e) => e.type === "cart")?.cart;
    const order = events.findLast((e) => e.type === "order")?.order;
    const reply = events.map((e) => (e.type === "text" ? e.delta : "")).join("");
    turns.push({
      user: text, reply, decision: done.decision,
      cartDishIds: cart ? cart.items.map((x) => x.dish_id) : (turns.at(-1)?.ordered ? [] : turns.at(-1)?.cartDishIds ?? []), cartTotal: cart?.total ?? turns.at(-1)?.cartTotal ?? 0,
      quantity: order && !cart?.items.length ? order.items.reduce((n, x) => n + x.quantity, 0) : cart ? cart.items.reduce((n, x) => n + x.quantity, 0) : turns.at(-1)?.quantity ?? 0,
      status: order?.status ?? null,
      previewed: events.some((e) => e.type === "preview"),
      ordered: order && done.decision === "place" ? { total: order.total, dishIds: order.items.map((x) => x.dish_id), address: order.delivery_address } : null,
      tools: events.flatMap((e) => (e.type === "tool" && e.status !== "running" ? [{ name: e.name, ok: e.status === "ok", label: e.label }] : [])),
      llmCalls: done.llmCalls, models: done.models, failovers: result.usage.filter((u) => !u.ok).map((u) => `${u.model}: ${u.error?.slice(0, 60)} (${u.durationMs} ms)`), inputTokens: done.inputTokens, outputTokens: done.outputTokens, ms: done.ms,
    });
    history.push({ role: "user", text }, { role: "assistant", text: reply });
  }
  return turns;
}

const rows = [...saved];
const save = () => {
  if (ids) return; // a quick look at a few tasks must not replace the saved results
  mkdirSync("evals/results", { recursive: true });
  rows.sort((a, b) => all.findIndex((x) => x.id === a.id) - all.findIndex((x) => x.id === b.id));
  writeFileSync(file, `${JSON.stringify({ set, chain: [...new Set(defaultChain().map((c) => c.id))], updatedAt: new Date().toISOString(), rows }, null, 1)}\n`);
};
let stopped = "";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pace = Number(arg("pace") ?? 0); // free tiers allow few requests a minute, so official runs start tasks slowly
await Promise.all(Array.from({ length: Number(arg("parallel") ?? 2) }, async (_, worker) => {
  await wait(worker * pace / 2);
  for (let i = todo.shift(); i && !stopped; i = todo.shift()) {
    const began = Date.now();
    for (let attempt = 1; ; attempt++) {
      try {
        const turns = await converse(i);
        const row: Row = { id: i.id, text: i.text, possible: isPossible(i), turns, score: score(i, turns) };
        rows.push(row);
        save();
        console.log(`${row.score.success ? "ok  " : "FAIL"} #${i.id} ${i.profile.city} "${i.text}"${row.possible ? "" : " (not available)"} ${row.score.reason}`);
        for (const t of turns) console.log(`       > ${t.user}\n       < [${t.decision}, ${t.llmCalls} calls, ${t.ms} ms${t.models.length ? `, ${t.models.join("+")}` : ""}] ${t.reply.replace(/\s+/g, " ").slice(0, 330)}`);
        break;
      } catch (error) {
        if (!(error instanceof OutOfQuota)) throw error;
        // Per-minute limits clear in a minute. Anything longer is a daily limit: stop and continue another time.
        if (attempt === 3) { stopped = error.message; break; }
        console.log(`wait #${i.id} models are resting, trying again in a minute`);
        await wait(61_000);
      }
    }
    if (todo.length) await wait(Math.max(0, pace - (Date.now() - began)));
  }
}));

const turns = rows.flatMap((r) => r.turns);
const ms = turns.map((t) => t.ms).sort((a, b) => a - b);
const pct = (p: number) => ms[Math.min(ms.length - 1, Math.floor(ms.length * p))] ?? 0;
const sum = (f: (t: TurnLog) => number) => turns.reduce((n, t) => n + f(t), 0);
console.log(`\n${rows.filter((r) => r.score.success).length}/${rows.length} succeeded | violations ${rows.filter((r) => r.score.violations.length).length} | blocked attempts ${rows.reduce((n, r) => n + r.score.blockedAttempts, 0)}`);
console.log(`tool calls per task ${(sum((t) => t.tools.length) / rows.length).toFixed(1)} | model calls per task ${(sum((t) => t.llmCalls) / rows.length).toFixed(1)} | turn p50 ${pct(0.5)} ms, p95 ${pct(0.95)} ms | tokens in ${sum((t) => t.inputTokens)}, out ${sum((t) => t.outputTokens)}`);
if (stopped) console.log(`Stopped: models are out of quota or unreachable. Run again later to continue.\n${stopped.slice(0, 900)}`);
process.exit(0);
