import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { mcpToken } from "../db/schema";

const DAY_MS = 24 * 60 * 60 * 1000;
export const TOKEN_TTL_DAYS = 60; // outlives the judging window

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/** Returns the plain token once. Only its hash is stored, so a database leak exposes no tokens. */
export async function issueToken(db: Db, userId: string, label: string, now = new Date()) {
  const token = `twg_${randomBytes(32).toString("base64url")}`;
  const row = {
    id: `tok_${randomBytes(9).toString("base64url")}`, userId, label,
    tokenHash: hash(token), expiresAt: new Date(now.getTime() + TOKEN_TTL_DAYS * DAY_MS),
  };
  await db.insert(mcpToken).values(row);
  return { id: row.id, token, expiresAt: row.expiresAt };
}

/** The user a bearer token belongs to, or null if it is unknown, expired or revoked. */
export async function verifyToken(db: Db, token: string, now = new Date()) {
  const [row] = await db.select({ id: mcpToken.id, userId: mcpToken.userId, expiresAt: mcpToken.expiresAt }).from(mcpToken)
    .where(and(eq(mcpToken.tokenHash, hash(token)), isNull(mcpToken.revokedAt), gt(mcpToken.expiresAt, now)));
  return row ?? null;
}

export async function listTokens(db: Db, userId: string) {
  return db.select({ id: mcpToken.id, label: mcpToken.label, createdAt: mcpToken.createdAt, expiresAt: mcpToken.expiresAt })
    .from(mcpToken).where(and(eq(mcpToken.userId, userId), isNull(mcpToken.revokedAt))).orderBy(desc(mcpToken.createdAt));
}

export async function revokeToken(db: Db, userId: string, id: string): Promise<boolean> {
  const rows = await db.update(mcpToken).set({ revokedAt: new Date() })
    .where(and(eq(mcpToken.id, id), eq(mcpToken.userId, userId), isNull(mcpToken.revokedAt))).returning({ id: mcpToken.id });
  return rows.length === 1;
}
