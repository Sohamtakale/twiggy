// Applies migrations, then loads the dataset. Usage: pnpm db:setup
import { existsSync } from "node:fs";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { getDb } from "./client";
import { seed } from "./seed";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
// Migrations need a direct connection: Neon's pooler can hand each statement a different session.
if (process.env.DATABASE_URL_UNPOOLED) process.env.DATABASE_URL = process.env.DATABASE_URL_UNPOOLED;

const db = await getDb();
const config = { migrationsFolder: "drizzle" };
if (process.env.DATABASE_URL) await migratePg(db as never, config);
else await migratePglite(db as never, config);

const counts = await seed(db);
console.log(`Seeded ${counts.restaurants} restaurants and ${counts.dishes} dishes`);
process.exit(0);
