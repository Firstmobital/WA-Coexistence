import { inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db, schema } from "@/db";
import { adminRoute, parseJson } from "@/lib/api";
import { parseGuestCsv } from "@/lib/csv";

const Body = z.object({ csv: z.string().min(1).max(5_000_000) });

export const POST = adminRoute(async (req) => {
  const { csv } = await parseJson(req, Body);
  const parsed = parseGuestCsv(csv);
  const phones = parsed.valid.map((v) => v.phoneE164);
  const existing = phones.length
    ? await db()
        .select({ phoneE164: schema.guests.phoneE164, name: schema.guests.name })
        .from(schema.guests)
        .where(inArray(schema.guests.phoneE164, phones))
    : [];
  const existingMap = Object.fromEntries(existing.map((e) => [e.phoneE164, e.name]));
  return NextResponse.json({ ...parsed, existing: existingMap });
});
