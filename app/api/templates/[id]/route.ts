import { count, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { adminRoute, HttpError } from "@/lib/api";

type Ctx = { params: Promise<{ id: string }> };

export const GET = adminRoute<Ctx>(async (_req, { params }) => {
  const { id } = await params;
  const [t] = await db().select().from(schema.templates).where(eq(schema.templates.id, id)).limit(1);
  if (!t) throw new HttpError(404, "Not found");
  return NextResponse.json(t);
});

/** Removes the local copy only. Delete on Meta from WhatsApp Manager if you want it gone there too. */
export const DELETE = adminRoute<Ctx>(async (_req, { params }) => {
  const { id } = await params;
  const [used] = await db().select({ n: count() }).from(schema.campaigns).where(eq(schema.campaigns.templateId, id));
  if ((used?.n ?? 0) > 0) throw new HttpError(409, "Template is used by a campaign; delete the campaign first.");
  await db().delete(schema.templates).where(eq(schema.templates.id, id));
  return NextResponse.json({ ok: true });
});
