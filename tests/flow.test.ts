/**
 * End-to-end flow against a real (in-process) Postgres: the query functions the pages and API
 * routes call, plus launch → dry-run worker → webhook status/RSVP → dashboard counts → follow-up.
 */
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { makeTestDb, type TestDb } from "./helpers/pglite";

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/db", async () => ({ db: () => holder.db, schema: await import("@/db/schema") }));
vi.mock("@/lib/env", () => ({ env: () => ({ DRY_RUN: false, GRAPH_API_VERSION: "v27.0" }) }));

const { listGuests, distinctTags, distinctValues, resolveAudience } = await import("@/lib/guests");
const { launchCampaign, campaignCounts, controlCampaign } = await import("@/lib/campaigns");
const { runWorker } = await import("@/lib/sender");
const { followUpList } = await import("@/lib/followup");
const { processPayload } = await import("@/lib/webhook");

let db: TestDb;
let close: () => Promise<void>;

beforeEach(async () => {
  const t = await makeTestDb();
  db = t.db;
  holder.db = db;
  close = () => t.client.close();
});
afterEach(async () => close());

async function seed() {
  const guests = await db
    .insert(schema.guests)
    .values([
      { name: "Asha", phoneE164: "+919876543210", tags: ["family"], side: "bride" },
      { name: "Ravi", phoneE164: "+919812345678", tags: ["friends"], side: "groom", groupName: "college" },
      { name: "Meera", phoneE164: "+919900112233", tags: ["family", "close"], side: "bride" },
    ])
    .returning();
  const [t] = await db
    .insert(schema.templates)
    .values({
      name: "wedding_invite",
      language: "en",
      bodyText: "Dear {{name}}, you are invited!",
      parameterFormat: "NAMED",
      status: "APPROVED",
      metaTemplateId: "999",
      buttons: [
        { type: "QUICK_REPLY", text: "Attending" },
        { type: "QUICK_REPLY", text: "Can't make it" },
      ],
    })
    .returning();
  const [c] = await db
    .insert(schema.campaigns)
    .values({ name: "Invites", templateId: t!.id, mapping: { body: { name: { type: "field", field: "first_name" } } }, audience: { kind: "all" } })
    .returning();
  return { guests, template: t!, campaign: c! };
}

describe("app flow (dry run)", () => {
  it("guest list queries work and the latest-status subquery is correlated to each guest", async () => {
    const { guests } = await seed();
    const rows = await listGuests({});
    expect(rows.map((r) => r.name)).toEqual(["Asha", "Meera", "Ravi"]);
    expect(rows.every((r) => r.lastStatus === null)).toBe(true);
    expect(await listGuests({ tag: "family" })).toHaveLength(2);
    expect(await listGuests({ search: "rav" })).toHaveLength(1);
    expect(await distinctTags()).toEqual(["close", "family", "friends"]);
    expect((await distinctValues()).groups).toEqual(["college"]);
    expect(await resolveAudience({ kind: "filter", tag: "friends" })).toHaveLength(1);
    expect(guests).toHaveLength(3);
  });

  it("launch → worker (dry run) → webhook → counts and follow-up", async () => {
    const { guests, campaign } = await seed();

    const launch = await launchCampaign(campaign.id);
    expect(launch).toEqual({ created: 3, skipped: 0, dryRun: true }); // settings.dryRun defaults to true
    await expect(launchCampaign(campaign.id)).rejects.toThrow(/only drafts/);

    const res = await runWorker({ budgetMs: 30_000 });
    expect(res.dryRun).toBe(3);
    expect(res.sent).toBe(0);
    expect(res.completedCampaigns).toBe(1);

    const jobs = await db.select().from(schema.messageJobs);
    expect(jobs.every((j) => j.status === "sent" && j.wamid?.startsWith("dry-run-"))).toBe(true);
    const asha = jobs.find((j) => j.guestId === guests[0]!.id)!;
    expect((asha.rendered as { renderedBody?: string } | null)?.renderedBody).toBe("Dear Asha, you are invited!");

    // Guest list now shows each guest's own latest status.
    const rows = await listGuests({});
    expect(rows.every((r) => r.lastStatus === "sent")).toBe(true);

    // A delivered status and an RSVP button for Asha's message.
    const now = Math.floor(Date.now() / 1000);
    await processPayload({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "WABA1",
          changes: [
            {
              field: "messages",
              value: {
                statuses: [{ id: asha.wamid, status: "delivered", timestamp: String(now), recipient_id: "919876543210" }],
                messages: [
                  {
                    context: { id: asha.wamid },
                    from: "919876543210",
                    id: "wamid.IN1",
                    timestamp: String(now),
                    type: "button",
                    button: { payload: `rsvp:yes:${campaign.id}`, text: "Attending" },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const counts = (await campaignCounts())[campaign.id]!;
    expect(counts).toMatchObject({ total: 3, sent: 2, delivered: 1 });
    const [g] = await db.select().from(schema.guests).where(eq(schema.guests.id, guests[0]!.id));
    expect(g!.rsvpStatus).toBe("attending");

    // Dry-run jobs never land on the manual follow-up list.
    expect(await followUpList()).toEqual([]);
  });

  it("follow-up lists real 131049 failures with a manual-send reason; cancel stops queued jobs", async () => {
    const { guests, campaign } = await seed();
    await db.update(schema.settings).set({ dryRun: false }).where(eq(schema.settings.id, 1));
    await launchCampaign(campaign.id);
    // No connected account: the worker must not "send" real jobs.
    const res = await runWorker({ budgetMs: 30_000 });
    expect(res.sent + res.dryRun).toBe(0);
    expect(res.stoppedBecause).toBe("no_account");

    await db
      .update(schema.messageJobs)
      .set({ status: "failed", errorCode: 131049, errorKind: "per_user_marketing_limit", failedAt: new Date() })
      .where(eq(schema.messageJobs.guestId, guests[1]!.id));
    const list = await followUpList();
    expect(list).toHaveLength(1);
    expect(list[0]!.guestName).toBe("Ravi");
    expect(list[0]!.reason).toMatch(/send manually/i);

    await controlCampaign(campaign.id, "cancel");
    const left = await db.select().from(schema.messageJobs).where(eq(schema.messageJobs.status, "queued"));
    expect(left).toHaveLength(0);
  });
});
