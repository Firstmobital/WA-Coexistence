import "server-only";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { log, maskPhone } from "@/lib/log";
import {
  claimJobs,
  completeFinishedCampaigns,
  markFailed,
  markRetry,
  markSent,
  readyCount,
  recoverStaleJobs,
  releaseJob,
  type AnyDB,
  type CapStatus,
  type ClaimedJob,
  type JobError,
} from "@/lib/queue";
import { getSettings } from "@/lib/settings";
import { buildSendPayload, missingValues } from "@/lib/templates";
import { getActiveAccount, graphConfigFor } from "@/lib/whatsapp/account";
import { processPendingEvents } from "@/lib/webhook";
import { backoffMs, classifyError } from "@/lib/whatsapp/errors";
import { GraphError, sendMessage, type GraphConfig } from "@/lib/whatsapp/graph";

const STALE_SENDING_SECONDS = 5 * 60;
/** Global spacing between Meta calls: ≤ ~8 msg/s, well under the 20 mps coexistence limit. */
const MIN_SEND_INTERVAL_MS = 125;

export type WorkerResult = {
  workerId: string;
  claimed: number;
  sent: number;
  dryRun: number;
  failed: number;
  retried: number;
  released: number;
  recoveredStale: number;
  completedCampaigns: number;
  pausedCampaigns: string[];
  cap: CapStatus | null;
  stoppedBecause: "empty" | "budget" | "cap" | "no_account";
  moreReady: boolean;
  elapsedMs: number;
};

type Ctx = {
  campaigns: Map<string, schema.Campaign>;
  templates: Map<string, schema.Template>;
  guests: Map<string, schema.Guest>;
  halted: Set<string>;
};

/** Simple global rate limiter shared by concurrent senders in one invocation. */
function makeLimiter(intervalMs: number) {
  let next = 0;
  return async () => {
    const now = Date.now();
    const wait = Math.max(0, next - now);
    next = Math.max(now, next) + intervalMs;
    if (wait) await new Promise((r) => setTimeout(r, wait));
  };
}

async function loadContext(jobs: ClaimedJob[], ctx: Ctx) {
  const campaignIds = [...new Set(jobs.map((j) => j.campaign_id))];
  const guestIds = [...new Set(jobs.map((j) => j.guest_id))].filter((id) => !ctx.guests.has(id));
  if (campaignIds.length) {
    // Always re-read campaigns: catches pause/cancel between batches.
    for (const c of await db().select().from(schema.campaigns).where(inArray(schema.campaigns.id, campaignIds))) {
      ctx.campaigns.set(c.id, c);
    }
    const tIds = [...new Set([...ctx.campaigns.values()].map((c) => c.templateId))].filter((id) => !ctx.templates.has(id));
    if (tIds.length) {
      for (const t of await db().select().from(schema.templates).where(inArray(schema.templates.id, tIds))) ctx.templates.set(t.id, t);
    }
  }
  if (guestIds.length) {
    for (const g of await db().select().from(schema.guests).where(inArray(schema.guests.id, guestIds))) ctx.guests.set(g.id, g);
  }
}

async function pauseCampaign(campaignId: string, reason: string) {
  await db()
    .update(schema.campaigns)
    .set({ status: "paused", pausedReason: reason })
    .where(eq(schema.campaigns.id, campaignId));
}

async function processJob(job: ClaimedJob, ctx: Ctx, cfg: GraphConfig | null, phoneNumberId: string | null, maxAttempts: number, limiter: () => Promise<void>, stats: WorkerResult) {
  const d = db() as unknown as AnyDB;
  const campaign = ctx.campaigns.get(job.campaign_id);
  if (!campaign || campaign.status !== "running" || ctx.halted.has(job.campaign_id)) {
    await releaseJob(d, job.id);
    stats.released++;
    return;
  }
  const template = ctx.templates.get(campaign.templateId);
  const guest = ctx.guests.get(job.guest_id);
  if (!template || !guest) {
    await markFailed(d, job.id, { code: null, title: null, message: "Template or guest no longer exists", kind: "other" });
    stats.failed++;
    return;
  }

  const { payload, bodyValues, renderedBody } = buildSendPayload({
    to: job.phone_e164, // snapshot taken at launch
    template,
    mapping: campaign.mapping,
    guest,
    ref: campaign.id,
  });
  const rendered = { payload, renderedBody };

  const missing = missingValues(bodyValues);
  if (missing.length) {
    await markFailed(
      d,
      job.id,
      { code: null, title: null, message: `Empty value for {{${missing.join("}}, {{")}}} for this guest`, kind: "missing_data" },
      rendered,
    );
    stats.failed++;
    return;
  }

  if (job.dry_run) {
    log.info("[dry-run] would send", { jobId: job.id, to: maskPhone(job.phone_e164), template: template.name });
    await markSent(d, job.id, `dry-run-${job.id}`, rendered);
    stats.dryRun++;
    return;
  }

  if (!cfg || !phoneNumberId) {
    await releaseJob(d, job.id);
    stats.released++;
    return;
  }

  await limiter();
  try {
    const res = await sendMessage(cfg, phoneNumberId, payload);
    const wamid = res.messages?.[0]?.id;
    if (!wamid) throw new GraphError("Meta response had no message id", 500, null, null, null, null, null, null);
    await markSent(d, job.id, wamid, rendered);
    stats.sent++;
  } catch (e) {
    const ge = e instanceof GraphError ? e : null;
    const info = classifyError(ge?.code, ge?.status);
    const err: JobError = {
      code: ge?.code ?? null,
      title: ge?.title ?? info.label,
      message: [ge?.message ?? (e as Error).message, ge?.details].filter(Boolean).join(" · "),
      kind: info.kind,
    };
    if (info.retryable && job.attempts < maxAttempts) {
      await markRetry(d, job.id, backoffMs(job.attempts), err);
      stats.retried++;
    } else {
      await markFailed(d, job.id, err, rendered);
      stats.failed++;
    }
    log.warn("send failed", { jobId: job.id, to: maskPhone(job.phone_e164), code: err.code, kind: err.kind });
    if (info.haltCampaign && !ctx.halted.has(campaign.id)) {
      ctx.halted.add(campaign.id);
      await pauseCampaign(campaign.id, `Auto-paused: ${info.label}${err.code ? ` (code ${err.code})` : ""}`);
      stats.pausedCampaigns.push(campaign.id);
    }
  }
}

/**
 * One worker invocation: recover stale jobs, then claim → send in batches until the queue is
 * empty, the daily cap is reached, or the time budget is spent (stays under the function limit).
 */
export async function runWorker(opts: { budgetMs: number }): Promise<WorkerResult> {
  const started = Date.now();
  const workerId = randomUUID().slice(0, 8);
  const d = db() as unknown as AnyDB;
  const settings = await getSettings();
  const stats: WorkerResult = {
    workerId,
    claimed: 0,
    sent: 0,
    dryRun: 0,
    failed: 0,
    retried: 0,
    released: 0,
    recoveredStale: await recoverStaleJobs(d, STALE_SENDING_SECONDS),
    completedCampaigns: 0,
    pausedCampaigns: [],
    cap: null,
    stoppedBecause: "empty",
    moreReady: false,
    elapsedMs: 0,
  };

  const account = await getActiveAccount();
  const cfg = account?.state === "connected" ? graphConfigFor(account) : null;
  const ctx: Ctx = { campaigns: new Map(), templates: new Map(), guests: new Map(), halted: new Set() };
  const limiter = makeLimiter(MIN_SEND_INTERVAL_MS);
  const concurrency = Math.max(1, Math.min(settings.sendConcurrency, 15));
  // Reserve time for the slowest in-flight request (~10s) plus bookkeeping.
  const deadline = started + opts.budgetMs;

  while (Date.now() < deadline - 12_000) {
    const { jobs, cap } = await claimJobs(d, {
      limit: settings.workerBatchSize,
      dailyCap: settings.dailyCap,
      workerId,
    });
    stats.cap = cap;
    if (!jobs.length) {
      stats.stoppedBecause = cap.remaining === 0 ? "cap" : "empty";
      break;
    }
    stats.claimed += jobs.length;
    if (!cfg && jobs.some((j) => !j.dry_run)) stats.stoppedBecause = "no_account";
    await loadContext(jobs, ctx);

    // Bounded-concurrency pool over this batch.
    let i = 0;
    const runners = Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
      while (i < jobs.length) {
        const job = jobs[i++]!;
        if (Date.now() > deadline - 10_000) {
          await releaseJob(d, job.id);
          stats.released++;
          continue;
        }
        await processJob(job, ctx, cfg, account?.phoneNumberId ?? null, settings.maxAttempts, limiter, stats);
      }
    });
    await Promise.all(runners);
    if (stats.stoppedBecause === "no_account") break;
    if (Date.now() >= deadline - 12_000) stats.stoppedBecause = "budget";
  }

  // Safety net for webhook events whose after() processing didn't finish (or were deferred).
  await processPendingEvents(100).catch((e) => log.error("pending webhooks", { error: (e as Error).message }));
  stats.completedCampaigns = await completeFinishedCampaigns(d);
  const ready = await readyCount(d);
  const capLeft = stats.cap ? stats.cap.remaining > 0 : true;
  stats.moreReady = ready.dry > 0 || (ready.real > 0 && capLeft && !!cfg);
  stats.elapsedMs = Date.now() - started;
  log.info("worker run", { ...stats, cap: stats.cap ? { used: stats.cap.used, remaining: stats.cap.remaining } : null });
  return stats;
}

/** Send one message right now to the admin's own number (bypasses the queue, never dry-run). */
export async function sendTest(args: {
  templateId: string;
  mapping: schema.Campaign["mapping"];
  guestId?: string | null;
  to: string;
}): Promise<{ wamid: string; renderedBody: string; payload: Record<string, unknown> }> {
  const account = await getActiveAccount();
  if (!account || account.state !== "connected") throw new Error("WhatsApp is not connected.");
  const [template] = await db().select().from(schema.templates).where(eq(schema.templates.id, args.templateId)).limit(1);
  if (!template) throw new Error("Template not found");
  if (template.status !== "APPROVED") throw new Error(`Template is ${template.status}, not APPROVED.`);
  let guest: schema.Guest | undefined;
  if (args.guestId) [guest] = await db().select().from(schema.guests).where(eq(schema.guests.id, args.guestId)).limit(1);
  const sample = guest ?? { name: "Test Guest", phoneE164: args.to, side: "", groupName: "", tags: [], custom: {} };
  const { payload, renderedBody, bodyValues } = buildSendPayload({ to: args.to, template, mapping: args.mapping, guest: sample, ref: "test" });
  const missing = missingValues(bodyValues);
  if (missing.length) throw new Error(`Empty value for {{${missing.join("}}, {{")}}}`);
  const res = await sendMessage(graphConfigFor(account), account.phoneNumberId, payload);
  return { wamid: res.messages[0]?.id ?? "", renderedBody, payload };
}
