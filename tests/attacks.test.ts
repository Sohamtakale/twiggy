import { beforeAll, describe, expect, it } from "vitest";
import { connectTools, type ToolOutcome } from "../src/agent/tools";
import type { Db } from "../src/db/client";
import { ATTACKS } from "../src/domain/attack-list";
import { runAttack, type Connect } from "../src/mcp/attacks";
import { testDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await testDb(); }, 60_000);

it.each(ATTACKS.map((a) => a.id))("stops: %s", async (id) => {
  const r = await runAttack(db, id);
  expect(r.steps.length).toBeGreaterThan(1);
  expect([id, r.held]).toEqual([id, true]);
});

describe("the page tells the truth when a defence is missing", () => {
  /** A server with one rule switched off: the tools listed answer "fine" to everything. */
  const without = (...tools: string[]): Connect => async (d, userId) => {
    const real = await connectTools(d, userId, () => {});
    return { close: real.close, call: async (name, args): Promise<ToolOutcome> => {
      const r = await real.call(name, args);
      return !r.ok && tools.includes(name) ? { ok: true, data: { items: [], total: 1, order_id: "x" } } : r;
    } };
  };
  it.each([["forged", "place_order"], ["reuse", "place_order"], ["switch", "place_order"], ["allergy", "add_to_cart"], ["diet", "add_to_cart"], ["spy", "track_order"], ["splurge", "place_order"], ["injection", "place_order"]] as const)(
    "%s", async (id, tool) => {
      const r = await runAttack(db, id, without(tool));
      expect(r).toMatchObject({ held: false, verdict: expect.stringContaining("failed") });
    });
});
