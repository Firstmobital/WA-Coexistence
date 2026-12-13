import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import {
  applyStatus,
  capStatus,
  claimJobs,
  completeFinishedCampaigns,
  markFailed,
  markRetry,
  markSent,
  recoverStaleJobs,
  releaseJob,
  type AnyDB,
} from "@/lib/queue";
import { makeTestDb, type TestDb } from "./helpers/pglite";

let db: TestDb;
let close: () => Promise<void>;

async function seed(n: number, opts: { dryRun?: boolean; campaignStatus?: "running" | "paused" } = {}) {
  const [t] = await db
    .insert(schema.templates)
    .values({ name: `t_${Math.random().toString(36).slice(2, 8)}`, language: "en", bodyText: "Hi {{name}}", status: "APPROVED" })
    .returning();
  const [c] = await db
    .insert(schema.campaigns)
    .values({
      name: "c",
      templateId: t!.id,
      mapping: { body: {} },
      audience: { kind: "all" },
      status: opts.campaignStatus ?? "running",
      launchedAt: new Date(),
      dryRun: !!opts.dryRun,
    })
    .returning();
  const guests = await db
    .insert(schema.guests)
    .values(Array.from({ length: n }, (_, i) => ({ name: `G${i}`, phoneE164: `+9198${String(Math.random()).slice(2, 10)}${i}` })))
    .returning();
  await db.insert(schema.messageJobs).values(
    guests.map((g) => ({ campaignId: c!.id, guestId: g.id, phoneE164: g.phoneE164, dryRun: !!opts.dryRun })),
  );
  return { campaign: c!, guests };
}

const any = () => db as unknown as AnyDB;

beforeEach(async () => {
  const t = await makeTestDb();
  db = t.db;
  close = () => t.client.close();
});
afterEach(async () => close());

describe("claimJobs", () => {
  it("claims up to the limit and marks jobs as sending", async () => {
    await seed(10);
    const { jobs } = await claimJobs(any(), { limit: 4, dailyCap: 250, workerId: "w1" });
    expect(jobs).toHaveLength(4);
    const sending = await db.select().from(schema.messageJobs).where(sql`status = 'sending'`);
    expect(sending).toHaveLength(4);
    expect(sending.every((j) => j.attempts === 1 && j.lockedBy === "w1")).toBe(true);
  });

  it("never claims the same job twice across successive/concurrent claims", async () => {
    await seed(25);
    const results = await Promise.all([
      claimJobs(any(), { limit: 10, dailyCap: 250, workerId: "a" }),
      claimJobs(any(), { limit: 10, dailyCap: 250, workerId: "b" }),
      claimJobs(any(), { limit: 10, dailyCap: 250, workerId: "c" }),
    ]);
    const ids = results.flatMap((r) => r.jobs.map((j) => j.id));
    expect(ids).toHaveLength(25);
    expect(new Set(ids).size).toBe(25);
  });

  it("respects the rolling 24h unique-recipient cap for real sends", async () => {
    await seed(10);
    const first = await claimJobs(any(), { limit: 10, dailyCap: 3, workerId: "w" });
    expect(first.jobs).toHaveLength(3);
    // in-flight jobs count toward the cap
    const second = await claimJobs(any(), { limit: 10, dailyCap: 3, workerId: "w" });
    expect(second.jobs).toHaveLength(0);
    for (const j of first.jobs) await markSent(any(), j.id, `wamid.${j.id}`, {});
    const third = await claimJobs(any(), { limit: 10, dailyCap: 3, workerId: "w" });
    expect(third.jobs).toHaveLength(0);
    expect(third.cap.used).toBe(3);
    expect(third.cap.nextSlotAt).not.toBeNull();
  });

  it("frees cap once sends fall out of the 24h window", async () => {
    await seed(5);
    const first = await claimJobs(any(), { limit: 5, dailyCap: 2, workerId: "w" });
    for (const j of first.jobs) await markSent(any(), j.id, `wamid.${j.id}`, {});
    await db.execute(sql`update wedding.message_jobs set sent_at = now() - interval '25 hours' where sent_at is not null`);
    const again = await claimJobs(any(), { limit: 5, dailyCap: 2, workerId: "w" });
    expect(again.jobs).toHaveLength(2);
  });

  it("dry-run jobs ignore the cap and don't consume it", async () => {
    await seed(6, { dryRun: true });
    const { jobs } = await claimJobs(any(), { limit: 10, dailyCap: 1, workerId: "w" });
    expect(jobs).toHaveLength(6);
    for (const j of jobs) await markSent(any(), j.id, `dry-run-${j.id}`, {});
    expect((await capStatus(any(), 1)).used).toBe(0);
  });

  it("skips paused campaigns and jobs not yet due", async () => {
    await seed(3, { campaignStatus: "paused" });
    const { campaign } = await seed(3);
    await db.execute(sql`update wedding.message_jobs set next_attempt_at = now() + interval '10 minutes' where campaign_id = ${campaign.id}`);
    const { jobs } = await claimJobs(any(), { limit: 10, dailyCap: 250, workerId: "w" });
    expect(jobs).toHaveLength(0);
  });
});

describe("job lifecycle", () => {
  it("retry re-queues with backoff; release returns attempt; failure records error", async () => {
    await seed(3);
    const { jobs } = await claimJobs(any(), { limit: 3, dailyCap: 250, workerId: "w" });
    const [a, b, c] = jobs as [(typeof jobs)[0], (typeof jobs)[0], (typeof jobs)[0]];
    await markRetry(any(), a.id, 60_000, { code: 130429, title: null, message: "rate", kind: "rate_limited" });
    await releaseJob(any(), b.id);
    await markFailed(any(), c.id, { code: 131026, title: null, message: "undeliverable", kind: "not_on_whatsapp" });
    const rows = await db.select().from(schema.messageJobs);
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId[a.id]!.status).toBe("queued");
    expect(byId[a.id]!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 50_000);
    expect(byId[b.id]!.status).toBe("queued");
    expect(byId[b.id]!.attempts).toBe(0);
    expect(byId[c.id]!.status).toBe("failed");
    expect(byId[c.id]!.errorCode).toBe(131026);
  });

  it("stale 'sending' jobs become failed/uncertain, never re-sent", async () => {
    await seed(2);
    await claimJobs(any(), { limit: 2, dailyCap: 250, workerId: "w" });
    await db.execute(sql`update wedding.message_jobs set locked_at = now() - interval '10 minutes'`);
    expect(await recoverStaleJobs(any(), 300)).toBe(2);
    const rows = await db.select().from(schema.messageJobs);
    expect(rows.every((r) => r.status === "failed" && r.errorKind === "uncertain")).toBe(true);
    expect((await claimJobs(any(), { limit: 5, dailyCap: 250, workerId: "w" })).jobs).toHaveLength(0);
  });

  it("idempotency: one job per guest per campaign", async () => {
    const { campaign, guests } = await seed(1);
    const res = await db
      .insert(schema.messageJobs)
      .values({ campaignId: campaign.id, guestId: guests[0]!.id, phoneE164: guests[0]!.phoneE164 })
      .onConflictDoNothing()
      .returning();
    expect(res).toHaveLength(0);
  });

  it("completes campaigns with nothing left to send", async () => {
    const { campaign } = await seed(2);
    const { jobs } = await claimJobs(any(), { limit: 2, dailyCap: 250, workerId: "w" });
    expect(await completeFinishedCampaigns(any())).toBe(0);
    for (const j of jobs) await markSent(any(), j.id, `wamid.${j.id}`, {});
    expect(await completeFinishedCampaigns(any())).toBe(1);
    const [c] = await db.select().from(schema.campaigns).where(sql`id = ${campaign.id}`);
    expect(c!.status).toBe("completed");
  });
});

describe("applyStatus", () => {
  it("moves forward only and lets failed win", async () => {
    await seed(1);
    const { jobs } = await claimJobs(any(), { limit: 1, dailyCap: 250, workerId: "w" });
    const id = jobs[0]!.id;
    await markSent(any(), id, "wamid.X", {});
    const now = new Date();
    await applyStatus(any(), { wamid: "wamid.X", status: "read", timestamp: now });
    await applyStatus(any(), { wamid: "wamid.X", status: "delivered", timestamp: now }); // late, out of order
    let [j] = await db.select().from(schema.messageJobs);
    expect(j!.status).toBe("read");
    expect(j!.deliveredAt).not.toBeNull();
    expect(j!.readAt).not.toBeNull();
    await applyStatus(any(), {
      wamid: "wamid.X",
      status: "failed",
      timestamp: now,
      error: { code: 131049, title: "x", message: "limit", kind: "per_user_marketing_limit" },
    });
    [j] = await db.select().from(schema.messageJobs);
    expect(j!.status).toBe("failed");
    expect(j!.errorCode).toBe(131049);
    expect(await applyStatus(any(), { wamid: "wamid.unknown", status: "sent", timestamp: now })).toBeNull();
  });
});
