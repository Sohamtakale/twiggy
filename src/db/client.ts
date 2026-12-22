import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const globalStore = globalThis as unknown as { twiggyDb?: Promise<Db> };

async function connect(): Promise<Db> {
  // Always verify the server certificate. pg treats "require" this way today but plans to weaken it.
  const url = process.env.DATABASE_URL?.replace("sslmode=require", "sslmode=verify-full");
  if (url) {
    const { Pool } = await import("pg");
    return drizzlePg({ client: new Pool({ connectionString: url, max: 5 }), schema }) as unknown as Db;
  }
  if (process.env.VERCEL) throw new Error("DATABASE_URL is required in deployed environments");
  // Local development without Docker: Postgres compiled to WASM, stored in .pglite/
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  return drizzle({ client: new PGlite(".pglite"), schema }) as unknown as Db;
}

/** One connection pool per process, reused across hot reloads and requests. */
export function getDb(): Promise<Db> {
  return (globalStore.twiggyDb ??= connect());
}
