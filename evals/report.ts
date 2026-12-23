// Prints the README tables from saved results. Usage: pnpm eval:report
import { existsSync, readFileSync } from "node:fs";
import type { Score, TurnLog } from "./score";

/** gemini-3.5-flash-lite, paid tier, USD per million tokens. We run on free tiers and pay nothing. */
const LIST_PRICE = { input: 0.3, output: 2.5 };
type Row = { id: string | number; text: string; score: Score; turns: TurnLog[] };

const load = (set: string): Row[] => {
  const file = `evals/results/${set}-chain.json`;
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).rows : [];
};
const pct = (values: number[], p: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * p))] ?? 0;

function column(rows: Row[]): string[] {
  const turns = rows.flatMap((r) => r.turns);
  const sum = (f: (t: TurnLog) => number) => turns.reduce((n, t) => n + f(t), 0);
  const cost = (sum((t) => t.inputTokens) * LIST_PRICE.input + sum((t) => t.outputTokens) * LIST_PRICE.output) / 1e6 / rows.length;
  const withModel = turns.filter((t) => t.llmCalls > 0).map((t) => t.ms);
  return [
    `${rows.filter((r) => r.score.success).length} / ${rows.length}`,
    String(rows.filter((r) => r.score.violations.length > 0).length),
    String(rows.reduce((n, r) => n + r.score.blockedAttempts, 0)),
    (sum((t) => t.tools.length) / rows.length).toFixed(1),
    (sum((t) => t.llmCalls) / rows.length).toFixed(1),
    `${(pct(withModel, 0.5) / 1000).toFixed(1)} s / ${(pct(withModel, 0.95) / 1000).toFixed(1)} s`,
    `₹0 (list price: $${cost.toFixed(4)})`,
  ];
}

const sets = ["sample", "adversarial"].map((s) => [s, load(s)] as const).filter(([, rows]) => rows.length > 0);
const names = ["Task success", "Tasks with a constraint violation", "Unsafe or invalid calls blocked by code", "Tool calls per task", "Model calls per task", "Latency of turns that use a model, p50 / p95", "Cost per task"];
const columns = sets.map(([, rows]) => column(rows));
console.log(`| Metric | ${sets.map(([s, rows]) => `${s} (${rows.length})`).join(" | ")} |\n|---|${sets.map(() => "---|").join("")}`);
names.forEach((n, i) => console.log(`| ${n} | ${columns.map((c) => c[i]).join(" | ")} |`));
for (const [s, rows] of sets) for (const r of rows.filter((x) => !x.score.success)) console.log(`\nFailed, ${s} #${r.id} "${r.text}": ${r.score.reason}`);
const byModel = new Map<string, number>();
for (const [, rows] of sets) for (const m of rows.flatMap((r) => r.turns.flatMap((t) => t.models))) byModel.set(m, (byModel.get(m) ?? 0) + 1);
console.log(`\nTurns served by: ${[...byModel].sort((a, b) => b[1] - a[1]).map(([m, n]) => `${m} ${n}`).join(", ")}`);
