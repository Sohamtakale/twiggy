import { eq } from "drizzle-orm";
import { beforeAll, expect, it } from "vitest";
import type { Db } from "../src/db/client";
import { mcpToken } from "../src/db/schema";
import { addToCart } from "../src/domain/cart";
import { cancelOrder, placeOrder, previewOrder } from "../src/domain/orders";
import { createEvalUser, evalProfileInput, getPreferences, profileInput, requireProfile, saveProfile } from "../src/domain/profile";
import { issueToken, listTokens, revokeToken, TOKEN_TTL_DAYS, verifyToken } from "../src/domain/tokens";
import { enforceLimit } from "../src/lib/rate-limit";
import { testDb, testUser } from "./helpers";

let db: Db;
beforeAll(async () => { db = await testDb(); }, 60_000);

it("creates a fresh user per eval profile and normalises the wording", async () => {
  const input = evalProfileInput.parse({ diet: "Vegetarian", allergens: ["Peanuts", "milk"], city: "bangalore", budget: 500 });
  const [a, b] = [await createEvalUser(db, input), await createEvalUser(db, input)];
  expect(a).not.toBe(b);
  expect(await requireProfile(db, a)).toMatchObject({ diet: "veg", allergens: ["dairy", "peanut"], city: "Bengaluru", budget: 500, isEval: true });
  expect(evalProfileInput.safeParse({ diet: "veg", city: "Paris" }).success).toBe(false);
});

it("stores only token hashes and honours expiry, revocation and ownership", async () => {
  const [u, other] = [await testUser(db), await testUser(db)];
  const { id, token } = await issueToken(db, u, "test");
  const [row] = await db.select().from(mcpToken).where(eq(mcpToken.id, id));
  expect(JSON.stringify(row)).not.toContain(token);
  expect((await verifyToken(db, token))?.userId).toBe(u);
  expect(await verifyToken(db, `${token}x`)).toBeNull();
  expect(await verifyToken(db, token, new Date(Date.now() + (TOKEN_TTL_DAYS + 1) * 86_400_000))).toBeNull();
  expect(await revokeToken(db, other, id)).toBe(false);
  expect(await revokeToken(db, u, id)).toBe(true);
  expect(await verifyToken(db, token)).toBeNull();
  expect(await listTokens(db, u)).toHaveLength(0);
});

it("rejects a location outside the chosen city", async () => {
  const u = await testUser(db);
  const input = profileInput.parse({ diet: "veg", allergens: [], city: "Pune", addressLine: "FC Road", lat: 12.97, lng: 77.59 });
  await expect(saveProfile(db, u, input)).rejects.toMatchObject({ code: "INVALID_INPUT" });
});

it("learns usuals from kept orders and drops what is no longer safe", async () => {
  const u = await testUser(db);
  const buy = async (dishId: string) => {
    await addToCart(db, u, { dishId, quantity: 1, replaceCart: true });
    return placeOrder(db, u, (await previewOrder(db, u)).confirmationId);
  };
  await buy("D0001");
  await buy("D0001");
  await buy("D0002"); // chicken
  await cancelOrder(db, u, (await buy("D0151")).orderId);
  const usuals = async () => (await getPreferences(db, u)).usuals.map((x) => [x.dishId, x.timesOrdered]);
  expect(await usuals()).toEqual([["D0001", 2], ["D0002", 1]]);
  await saveProfile(db, u, profileInput.parse({ diet: "veg", allergens: [], city: "Bengaluru", addressLine: "1 MG Road" }));
  expect(await usuals()).toEqual([["D0001", 2]]);
});

it("limits requests per key", async () => {
  for (let i = 0; i < 3; i++) await enforceLimit(db, "k", 3, 60);
  await expect(enforceLimit(db, "k", 3, 60)).rejects.toMatchObject({ code: "RATE_LIMITED" });
  await enforceLimit(db, "other", 3, 60);
});
