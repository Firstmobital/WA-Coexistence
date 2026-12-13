import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db, schema } from "@/db";
import { adminRoute, HttpError, parseJson } from "@/lib/api";
import { parseGuestCsv } from "@/lib/csv";

const Body = z.object({
  csv: z.string().min(1).max(5_000_000),
  onExisting: z.enum(["skip", "update"]).default("skip"),
  extraTags: z.array(z.string()).optional(),
});

/** Re-parses the same CSV the preview showed (server is the source of truth) and saves valid rows. */
export const POST = adminRoute(async (req) => {
  const { csv, onExisting, extraTags } = await parseJson(req, Body);
  const parsed = parseGuestCsv(csv);
  if (!parsed.valid.length) throw new HttpError(400, "No valid rows to import.");
  const extra = (extraTags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean);

  const values = parsed.valid.map((v) => ({
    name: v.name,
    phoneE164: v.phoneE164,
    side: v.side,
    groupName: v.groupName,
    tags: Array.from(new Set([...v.tags, ...extra])),
    custom: v.custom,
  }));

  let affected = 0;
  await db().transaction(async (tx) => {
    for (let i = 0; i < values.length; i += 500) {
      const chunk = values.slice(i, i + 500);
      const q = tx.insert(schema.guests).values(chunk);
      const res =
        onExisting === "update"
          ? await q
              .onConflictDoUpdate({
                target: schema.guests.phoneE164,
                set: {
                  name: sql`excluded.name`,
                  side: sql`coalesce(excluded.side, ${schema.guests.side})`,
                  groupName: sql`coalesce(excluded.group_name, ${schema.guests.groupName})`,
                  tags: sql`(select array(select distinct unnest(${schema.guests.tags} || excluded.tags)))`,
                  custom: sql`${schema.guests.custom} || excluded.custom`,
                  updatedAt: sql`now()`,
                },
              })
              .returning({ id: schema.guests.id })
          : await q.onConflictDoNothing({ target: schema.guests.phoneE164 }).returning({ id: schema.guests.id });
      affected += res.length;
    }
  });

  return NextResponse.json({
    saved: affected,
    skippedExisting: onExisting === "skip" ? parsed.valid.length - affected : 0,
    rejected: parsed.rejected.length,
    duplicatesInFile: parsed.duplicatesInFile.length,
  });
});
