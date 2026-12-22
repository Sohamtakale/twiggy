import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { Db } from "../src/db/client";
import * as schema from "../src/db/schema";
import { seed } from "../src/db/seed";

/** A fresh in-memory Postgres with the real migrations and dataset. */
export async function testDb(): Promise<Db> {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  await seed(db as unknown as Db);
  return db as unknown as Db;
}

let userCount = 0;
/** A user with a profile at the centre of Bengaluru unless told otherwise. */
export async function testUser(db: Db, over: Partial<typeof schema.profile.$inferInsert> = {}): Promise<string> {
  const id = `user_${++userCount}`;
  await db.insert(schema.user).values({ id, name: "Test", email: `${id}@example.test` });
  await db.insert(schema.profile).values({
    userId: id, diet: "nonveg", allergens: [], city: "Bengaluru", addressLine: "1 MG Road", lat: 12.9716, lng: 77.5946, ...over,
  });
  return id;
}
