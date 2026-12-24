import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { getDb, type Db } from "../db/client";
import * as schema from "../db/schema";

/** The public origin: explicit setting first, then the domain Vercel assigns. */
export function appOrigin(): string {
  if (process.env.BETTER_AUTH_URL) return process.env.BETTER_AUTH_URL.replace(/\/$/, "");
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL;
  return host ? `https://${host}` : "http://localhost:3000";
}

export function createAuth(db: Db) {
  if (process.env.VERCEL && !process.env.BETTER_AUTH_SECRET) throw new Error("BETTER_AUTH_SECRET is required in deployed environments");
  return betterAuth({
    appName: "Twiggy",
    baseURL: appOrigin(),
    trustedOrigins: process.env.VERCEL_URL ? [`https://${process.env.VERCEL_URL}`] : [],
    database: drizzleAdapter(db, { provider: "pg", schema }),
    emailAndPassword: { enabled: true, minPasswordLength: 8 }, // hashed with scrypt by Better Auth
    rateLimit: {
      storage: "database",
      customRules: { "/sign-up/email": { window: 60, max: 30 } }, // guests on one Wi-Fi share an address; sign-in stays strict
    },
    telemetry: { enabled: false },
  });
}

let instance: Promise<ReturnType<typeof createAuth>> | undefined;
export const getAuth = () => (instance ??= getDb().then(createAuth));
