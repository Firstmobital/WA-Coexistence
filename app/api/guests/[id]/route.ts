import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db, schema } from "@/db";
import { adminRoute, HttpError, parseJson } from "@/lib/api";
import { splitTags } from "@/lib/csv";
import { normalizePhone } from "@/lib/phone";

type Ctx = { params: Promise<{ id: string }> };

const Patch = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  phone: z.string().trim().min(5).max(30).optional(),
  side: z.string().trim().max(100).nullable().optional(),
  groupName: z.string().trim().max(100).nullable().optional(),
  tags: z.union([z.array(z.string()), z.string()]).optional(),
  custom: z.record(z.string(), z.string()).optional(),
  notes: z.string().max(5000).nullable().optional(),
  rsvpStatus: z.enum(["pending", "attending", "declined"]).optional(),
});

export const PATCH = adminRoute<Ctx>(async (req, { params }) => {
  const { id } = await params;
  const body = await parseJson(req, Patch);
  const set: Partial<typeof schema.guests.$inferInsert> = {};
  if (body.name !== undefined) set.name = body.name;
  if (body.phone !== undefined) {
    const p = normalizePhone(body.phone);
    if (!p.ok) throw new HttpError(400, `Phone: ${p.reason}`);
    set.phoneE164 = p.e164;
  }
  if (body.side !== undefined) set.side = body.side || null;
  if (body.groupName !== undefined) set.groupName = body.groupName || null;
  if (body.tags !== undefined) {
    set.tags = Array.isArray(body.tags) ? body.tags.map((t) => t.trim().toLowerCase()).filter(Boolean) : splitTags(body.tags);
  }
  if (body.custom !== undefined) set.custom = body.custom;
  if (body.notes !== undefined) set.notes = body.notes || null;

  const row = await db().transaction(async (tx) => {
    if (body.rsvpStatus !== undefined) {
      set.rsvpStatus = body.rsvpStatus;
      set.rsvpAt = body.rsvpStatus === "pending" ? null : new Date();
      if (body.rsvpStatus !== "pending") {
        await tx.insert(schema.rsvps).values({ guestId: id, response: body.rsvpStatus, source: "manual" });
      }
    }
    try {
      const [r] = await tx.update(schema.guests).set(set).where(eq(schema.guests.id, id)).returning();
      return r;
    } catch (e) {
      if (String((e as Error).message).includes("guests_phone_uq")) throw new HttpError(409, "Another guest has this phone number.");
      throw e;
    }
  });
  if (!row) throw new HttpError(404, "Guest not found");
  return NextResponse.json(row);
});

export const DELETE = adminRoute<Ctx>(async (_req, { params }) => {
  const { id } = await params;
  const [row] = await db().delete(schema.guests).where(eq(schema.guests.id, id)).returning({ id: schema.guests.id });
  if (!row) throw new HttpError(404, "Guest not found");
  return NextResponse.json({ ok: true });
});
