import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { adminRoute, HttpError } from "@/lib/api";
import { campaignCounts } from "@/lib/campaigns";
import { capStatus, type AnyDB } from "@/lib/queue";
import { getSettings } from "@/lib/settings";

type Ctx = { params: Promise<{ id: string }> };

export const GET = adminRoute<Ctx>(async (_req, { params }) => {
  const { id } = await params;
  const [c] = await db().select().from(schema.campaigns).where(eq(schema.campaigns.id, id)).limit(1);
  if (!c) throw new HttpError(404, "Not found");
  const [counts, settings] = await Promise.all([campaignCounts(id), getSettings()]);
  const cap = await capStatus(db() as unknown as AnyDB, settings.dailyCap);
  return NextResponse.json({ campaign: c, counts: counts[id] ?? null, cap });
});

export const DELETE = adminRoute<Ctx>(async (_req, { params }) => {
  const { id } = await params;
  const [c] = await db().select().from(schema.campaigns).where(eq(schema.campaigns.id, id)).limit(1);
  if (!c) throw new HttpError(404, "Not found");
  if (c.status === "running") throw new HttpError(409, "Pause or cancel the campaign before deleting it.");
  await db().delete(schema.campaigns).where(eq(schema.campaigns.id, id));
  return NextResponse.json({ ok: true });
});
