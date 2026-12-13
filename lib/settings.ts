import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { env } from "@/lib/env";

export async function getSettings(): Promise<schema.Settings> {
  const rows = await db().select().from(schema.settings).where(eq(schema.settings.id, 1)).limit(1);
  if (rows[0]) return rows[0];
  const [row] = await db().insert(schema.settings).values({ id: 1 }).onConflictDoNothing().returning();
  if (row) return row;
  const again = await db().select().from(schema.settings).where(eq(schema.settings.id, 1)).limit(1);
  return again[0]!;
}

/** Effective dry-run: env DRY_RUN=true forces it on regardless of the DB toggle. */
export async function isDryRun(): Promise<boolean> {
  if (env().DRY_RUN) return true;
  return (await getSettings()).dryRun;
}
