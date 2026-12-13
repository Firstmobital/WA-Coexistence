import "server-only";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "@/lib/env";
import * as schema from "./schema";

export type DB = PostgresJsDatabase<typeof schema>;

declare global {
  // eslint-disable-next-line no-var
  var __db: DB | undefined;
}

/**
 * Supabase's transaction pooler (port 6543) does not support prepared statements,
 * so `prepare: false`. Keep the pool small: serverless functions are short-lived.
 */
export function db(): DB {
  if (!globalThis.__db) {
    const client = postgres(env().DATABASE_URL, { prepare: false, max: env().DATABASE_POOL_MAX, idle_timeout: 20 });
    globalThis.__db = drizzle(client, { schema });
  }
  return globalThis.__db;
}

export { schema };
