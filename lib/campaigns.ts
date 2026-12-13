import "server-only";
import { and, count, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { resolveAudience } from "@/lib/guests";
import { isDryRun } from "@/lib/settings";
import { extractVariables } from "@/lib/templates";

export type CampaignCounts = {
  total: number;
  queued: number;
  sending: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  cancelled: number;
};

export async function campaignCounts(campaignId?: string): Promise<Record<string, CampaignCounts>> {
  const rows = await db()
    .select({ campaignId: schema.messageJobs.campaignId, status: schema.messageJobs.status, n: count() })
    .from(schema.messageJobs)
    .where(campaignId ? eq(schema.messageJobs.campaignId, campaignId) : undefined)
    .groupBy(schema.messageJobs.campaignId, schema.messageJobs.status);
  const out: Record<string, CampaignCounts> = {};
  for (const r of rows) {
    const c = (out[r.campaignId] ??= { total: 0, queued: 0, sending: 0, sent: 0, delivered: 0, read: 0, failed: 0, cancelled: 0 });
    c[r.status] = Number(r.n);
    c.total += Number(r.n);
  }
  return out;
}

/** Validate that every template variable is mapped. */
export function mappingProblems(template: schema.Template, mapping: schema.CampaignMapping): string[] {
  const problems: string[] = [];
  for (const v of extractVariables(template.bodyText)) {
    const src = mapping.body[v];
    if (!src) problems.push(`{{${v}}} is not mapped`);
    else if (src.type === "text" && !src.value.trim()) problems.push(`{{${v}}} has empty fixed text`);
  }
  const urlBtn = template.buttons.find((b) => b.type === "URL" && extractVariables(b.url).length);
  if (urlBtn && !mapping.urlButton) problems.push(`URL button "${urlBtn.text}" needs a value for its variable`);
  if (template.headerFormat !== "NONE" && !template.headerMediaUrl && !mapping.headerMediaUrl && !mapping.headerMediaId) {
    problems.push("Header media has no public URL or media id. Set one in the campaign.");
  }
  return problems;
}

/**
 * Launch: snapshot the audience into one queued job per guest. Idempotent:
 * (campaign_id, guest_id) is unique, so relaunching never duplicates a guest.
 */
export async function launchCampaign(campaignId: string): Promise<{ created: number; skipped: number; dryRun: boolean }> {
  const [c] = await db().select().from(schema.campaigns).where(eq(schema.campaigns.id, campaignId)).limit(1);
  if (!c) throw new Error("Campaign not found");
  if (c.status !== "draft") throw new Error(`Campaign is ${c.status}; only drafts can be launched.`);
  const [t] = await db().select().from(schema.templates).where(eq(schema.templates.id, c.templateId)).limit(1);
  if (!t || t.status !== "APPROVED") throw new Error("Template is not APPROVED.");
  const problems = mappingProblems(t, c.mapping);
  if (problems.length) throw new Error(problems.join("; "));

  let guests = await resolveAudience(c.audience);
  const before = guests.length;
  if (c.options.skipResponded) guests = guests.filter((g) => g.rsvpStatus === "pending");
  if (c.options.skipAlreadyInvited && guests.length) {
    const invited = await db()
      .selectDistinct({ guestId: schema.messageJobs.guestId })
      .from(schema.messageJobs)
      .where(
        and(
          inArray(schema.messageJobs.status, ["sent", "delivered", "read"]),
          eq(schema.messageJobs.dryRun, false),
          inArray(
            schema.messageJobs.guestId,
            guests.map((g) => g.id),
          ),
        ),
      );
    const set = new Set(invited.map((r) => r.guestId));
    guests = guests.filter((g) => !set.has(g.id));
  }
  if (!guests.length) throw new Error("No guests to send to after filters.");

  const dryRun = await isDryRun();
  let created = 0;
  await db().transaction(async (tx) => {
    for (let i = 0; i < guests.length; i += 500) {
      const res = await tx
        .insert(schema.messageJobs)
        .values(guests.slice(i, i + 500).map((g) => ({ campaignId: c.id, guestId: g.id, phoneE164: g.phoneE164, dryRun })))
        .onConflictDoNothing()
        .returning({ id: schema.messageJobs.id });
      created += res.length;
    }
    await tx
      .update(schema.campaigns)
      .set({ status: "running", dryRun, launchedAt: new Date(), pausedReason: null })
      .where(eq(schema.campaigns.id, c.id));
  });
  return { created, skipped: before - guests.length, dryRun };
}

export async function controlCampaign(campaignId: string, action: "pause" | "resume" | "cancel"): Promise<schema.Campaign> {
  const [c] = await db().select().from(schema.campaigns).where(eq(schema.campaigns.id, campaignId)).limit(1);
  if (!c) throw new Error("Campaign not found");
  if (action === "pause") {
    if (c.status !== "running") throw new Error("Only running campaigns can be paused.");
    const [u] = await db().update(schema.campaigns).set({ status: "paused", pausedReason: "Paused by you" }).where(eq(schema.campaigns.id, c.id)).returning();
    return u!;
  }
  if (action === "resume") {
    if (c.status !== "paused") throw new Error("Only paused campaigns can be resumed.");
    const [u] = await db().update(schema.campaigns).set({ status: "running", pausedReason: null }).where(eq(schema.campaigns.id, c.id)).returning();
    return u!;
  }
  if (c.status === "completed" || c.status === "cancelled") throw new Error(`Campaign is already ${c.status}.`);
  return db().transaction(async (tx) => {
    // In-flight ('sending') jobs finish normally; everything still queued is cancelled.
    await tx
      .update(schema.messageJobs)
      .set({ status: "cancelled" })
      .where(and(eq(schema.messageJobs.campaignId, c.id), eq(schema.messageJobs.status, "queued")));
    const [u] = await tx
      .update(schema.campaigns)
      .set({ status: "cancelled", completedAt: new Date() })
      .where(eq(schema.campaigns.id, c.id))
      .returning();
    return u!;
  });
}

/** Put failed jobs of safe kinds back in the queue (never 131049 / not-on-WhatsApp / uncertain). */
export async function requeueFailed(campaignId: string, kinds: string[]): Promise<number> {
  if (!kinds.length) return 0;
  const res = await db()
    .update(schema.messageJobs)
    .set({
      status: "queued",
      nextAttemptAt: new Date(),
      attempts: 0,
      wamid: null,
      errorCode: null,
      errorTitle: null,
      errorMessage: null,
      errorKind: null,
      failedAt: null,
      sentAt: null,
    })
    .where(
      and(
        eq(schema.messageJobs.campaignId, campaignId),
        eq(schema.messageJobs.status, "failed"),
        inArray(schema.messageJobs.errorKind, kinds),
      ),
    )
    .returning({ id: schema.messageJobs.id });
  if (res.length) {
    await db()
      .update(schema.campaigns)
      .set({ status: sql`case when status = 'completed' then 'running'::wedding.campaign_status else status end`, completedAt: null })
      .where(eq(schema.campaigns.id, campaignId));
  }
  return res.length;
}
