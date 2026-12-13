import { and, desc, eq, type SQL } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { adminRoute } from "@/lib/api";
import { describeJobError } from "@/lib/whatsapp/errors";

type Ctx = { params: Promise<{ id: string }> };
const STATUSES = ["queued", "sending", "sent", "delivered", "read", "failed", "cancelled"] as const;

export const GET = adminRoute<Ctx>(async (req, { params }) => {
  const { id } = await params;
  const status = new URL(req.url).searchParams.get("status");
  const conds: SQL[] = [eq(schema.messageJobs.campaignId, id)];
  if (status && (STATUSES as readonly string[]).includes(status)) {
    conds.push(eq(schema.messageJobs.status, status as (typeof STATUSES)[number]));
  }
  const rows = await db()
    .select({
      id: schema.messageJobs.id,
      status: schema.messageJobs.status,
      phoneE164: schema.messageJobs.phoneE164,
      guestName: schema.guests.name,
      rsvp: schema.guests.rsvpStatus,
      attempts: schema.messageJobs.attempts,
      errorCode: schema.messageJobs.errorCode,
      errorKind: schema.messageJobs.errorKind,
      errorMessage: schema.messageJobs.errorMessage,
      nextAttemptAt: schema.messageJobs.nextAttemptAt,
      sentAt: schema.messageJobs.sentAt,
      deliveredAt: schema.messageJobs.deliveredAt,
      readAt: schema.messageJobs.readAt,
      dryRun: schema.messageJobs.dryRun,
      rendered: schema.messageJobs.rendered,
    })
    .from(schema.messageJobs)
    .innerJoin(schema.guests, eq(schema.guests.id, schema.messageJobs.guestId))
    .where(and(...conds))
    .orderBy(desc(schema.messageJobs.updatedAt))
    .limit(1000);
  return NextResponse.json(
    rows.map((r) => ({ ...r, errorLabel: r.status === "failed" ? describeJobError(r.errorKind, r.errorCode) : null })),
  );
});
