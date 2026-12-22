import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { profile } from "../db/schema";
import { DomainError } from "./errors";

export type Profile = typeof profile.$inferSelect;

export async function requireProfile(db: Db, userId: string): Promise<Profile> {
  const [row] = await db.select().from(profile).where(eq(profile.userId, userId));
  if (!row) {
    throw new DomainError("PROFILE_MISSING", "This account has no delivery profile yet.",
      "Ask the user to finish their profile in the Twiggy web app.");
  }
  return row;
}
