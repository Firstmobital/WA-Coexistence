import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import * as schema from "@/db/schema";

/** Fresh in-memory Postgres with all real migrations applied. */
export async function makeTestDb() {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../../db/migrations") });
  return { db, client };
}

export type TestDb = Awaited<ReturnType<typeof makeTestDb>>["db"];
