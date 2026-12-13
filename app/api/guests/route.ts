import { NextResponse } from "next/server";
import { z } from "zod";
import { db, schema } from "@/db";
import { adminRoute, HttpError, parseJson } from "@/lib/api";
import { splitTags } from "@/lib/csv";
import { distinctTags, distinctValues, listGuests } from "@/lib/guests";
import { normalizePhone } from "@/lib/phone";

export const GET = adminRoute(async (req) => {
  const p = new URL(req.url).searchParams;
  const filter = {
    search: p.get("search") ?? undefined,
    tag: p.get("tag") ?? undefined,
    side: p.get("side") ?? undefined,
    group: p.get("group") ?? undefined,
    rsvp: p.get("rsvp") ?? undefined,
    delivery: p.get("delivery") ?? undefined,
  };
  const [guests, tags, values] = await Promise.all([listGuests(filter), distinctTags(), distinctValues()]);
  return NextResponse.json({ guests, tags, ...values });
});

const GuestInput = z.object({
  name: z.string().trim().min(1).max(200),
  phone: z.string().trim().min(5).max(30),
  side: z.string().trim().max(100).nullable().optional(),
  groupName: z.string().trim().max(100).nullable().optional(),
  tags: z.union([z.array(z.string()), z.string()]).optional(),
  custom: z.record(z.string(), z.string()).optional(),
  notes: z.string().max(5000).nullable().optional(),
});

export const POST = adminRoute(async (req) => {
  const body = await parseJson(req, GuestInput);
  const p = normalizePhone(body.phone);
  if (!p.ok) throw new HttpError(400, `Phone: ${p.reason}`);
  const tags = Array.isArray(body.tags) ? body.tags.map((t) => t.trim().toLowerCase()).filter(Boolean) : splitTags(body.tags);
  const [row] = await db()
    .insert(schema.guests)
    .values({
      name: body.name,
      phoneE164: p.e164,
      side: body.side || null,
      groupName: body.groupName || null,
      tags,
      custom: body.custom ?? {},
      notes: body.notes || null,
    })
    .onConflictDoNothing({ target: schema.guests.phoneE164 })
    .returning();
  if (!row) throw new HttpError(409, "A guest with this phone number already exists.");
  return NextResponse.json(row, { status: 201 });
});
