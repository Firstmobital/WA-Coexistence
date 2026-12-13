import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { makeTestDb, type TestDb } from "./helpers/pglite";

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/db", async () => ({ db: () => holder.db, schema: await import("@/db/schema") }));

const { processPayload, processEvent } = await import("@/lib/webhook");

let db: TestDb;
let close: () => Promise<void>;

beforeEach(async () => {
  const t = await makeTestDb();
  db = t.db;
  holder.db = db;
  close = () => t.client.close();
});
afterEach(async () => close());

async function seedSentJob() {
  const [t] = await db.insert(schema.templates).values({ name: "inv", language: "en", bodyText: "Hi {{name}} ok", status: "APPROVED", metaTemplateId: "555" }).returning();
  const [c] = await db
    .insert(schema.campaigns)
    .values({ name: "c", templateId: t!.id, mapping: { body: {} }, audience: { kind: "all" }, status: "running", launchedAt: new Date() })
    .returning();
  const [g] = await db.insert(schema.guests).values({ name: "Priya", phoneE164: "+919876543210" }).returning();
  const [j] = await db
    .insert(schema.messageJobs)
    .values({ campaignId: c!.id, guestId: g!.id, phoneE164: g!.phoneE164, status: "sent", wamid: "wamid.TEMPLATE1", sentAt: new Date() })
    .returning();
  await db.insert(schema.whatsappAccount).values({ wabaId: "WABA1", phoneNumberId: "PN1", encryptedToken: "v1:x:y:z", state: "connected", onboardedAt: new Date() });
  return { template: t!, campaign: c!, guest: g!, job: j! };
}

const wrap = (field: string, value: Record<string, unknown>, entryId = "WABA1") => ({
  object: "whatsapp_business_account",
  entry: [{ id: entryId, changes: [{ field, value }] }],
});

const buttonReply = (id: string, payload: string, text: string, ts: number) =>
  wrap("messages", {
    messaging_product: "whatsapp",
    metadata: { display_phone_number: "15550000000", phone_number_id: "PN1" },
    contacts: [{ wa_id: "919876543210", profile: { name: "Priya" } }],
    messages: [{ context: { from: "15550000000", id: "wamid.TEMPLATE1" }, from: "919876543210", id, timestamp: String(ts), type: "button", button: { payload, text } }],
  });

describe("webhook processing", () => {
  it("records an RSVP from a quick-reply button, idempotently", async () => {
    const { guest, campaign } = await seedSentJob();
    const now = Math.floor(Date.now() / 1000);
    const p = buttonReply("wamid.IN1", `rsvp:yes:${campaign.id}`, "Attending 🎉", now);
    await processPayload(p);
    await processPayload(p); // Meta retry
    const [g] = await db.select().from(schema.guests).where(eq(schema.guests.id, guest.id));
    expect(g!.rsvpStatus).toBe("attending");
    const rs = await db.select().from(schema.rsvps);
    expect(rs).toHaveLength(1);
    expect(rs[0]).toMatchObject({ response: "attending", source: "button", campaignId: campaign.id });
  });

  it("latest answer wins; an older webhook never overwrites a newer one", async () => {
    const { guest, campaign } = await seedSentJob();
    const now = Math.floor(Date.now() / 1000);
    await processPayload(buttonReply("wamid.B", `rsvp:no:${campaign.id}`, "Can't make it", now));
    await processPayload(buttonReply("wamid.A", `rsvp:yes:${campaign.id}`, "Attending 🎉", now - 60)); // late delivery
    let [g] = await db.select().from(schema.guests).where(eq(schema.guests.id, guest.id));
    expect(g!.rsvpStatus).toBe("declined");
    await processPayload(buttonReply("wamid.C", `rsvp:yes:${campaign.id}`, "Attending 🎉", now + 60)); // changed mind
    [g] = await db.select().from(schema.guests).where(eq(schema.guests.id, guest.id));
    expect(g!.rsvpStatus).toBe("attending");
  });

  it("saves free text as a guest note once", async () => {
    const { guest } = await seedSentJob();
    const p = wrap("messages", {
      contacts: [{ wa_id: "919876543210" }],
      messages: [{ from: "919876543210", id: "wamid.T1", timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "We'll come with kids!" } }],
    });
    await processPayload(p);
    await processPayload(p);
    const [g] = await db.select().from(schema.guests).where(eq(schema.guests.id, guest.id));
    expect(g!.notes).toMatch(/We'll come with kids!$/);
    expect(g!.notes!.match(/kids/g)).toHaveLength(1);
    expect(g!.rsvpStatus).toBe("pending");
  });

  it("applies delivery statuses and classifies 131049 failures", async () => {
    const { job } = await seedSentJob();
    const ts = String(Math.floor(Date.now() / 1000));
    await processPayload(wrap("messages", { statuses: [{ id: "wamid.TEMPLATE1", status: "delivered", timestamp: ts, recipient_id: "919876543210" }] }));
    let [j] = await db.select().from(schema.messageJobs).where(eq(schema.messageJobs.id, job.id));
    expect(j!.status).toBe("delivered");
    await processPayload(
      wrap("messages", {
        statuses: [{ id: "wamid.TEMPLATE1", status: "failed", timestamp: ts, errors: [{ code: 131049, title: "healthy ecosystem", message: "not delivered" }] }],
      }),
    );
    [j] = await db.select().from(schema.messageJobs).where(eq(schema.messageJobs.id, job.id));
    expect(j).toMatchObject({ status: "failed", errorCode: 131049, errorKind: "per_user_marketing_limit" });
  });

  it("defers events whose statuses match no job yet, then completes them", async () => {
    await seedSentJob();
    const payload = wrap("messages", { statuses: [{ id: "wamid.NOT_YET", status: "sent", timestamp: String(Math.floor(Date.now() / 1000)) }] });
    const [ev] = await db.insert(schema.webhookEvents).values({ dedupeKey: "k1", payload, fields: ["messages"] }).returning();
    await processEvent(ev!.id);
    let [row] = await db.select().from(schema.webhookEvents).where(eq(schema.webhookEvents.id, ev!.id));
    expect(row!.processed).toBe(false);
    expect(row!.error).toMatch(/deferred/);
    await db.execute(sql`update wedding.webhook_events set received_at = now() - interval '11 minutes'`);
    await processEvent(ev!.id);
    [row] = await db.select().from(schema.webhookEvents).where(eq(schema.webhookEvents.id, ev!.id));
    expect(row!.processed).toBe(true);
  });

  it("handles coexistence events: echoes, contacts, history, decline, disconnect", async () => {
    const { guest } = await seedSentJob();
    const ts = String(Math.floor(Date.now() / 1000));
    await processPayload(
      wrap("smb_message_echoes", {
        message_echoes: [{ from: "15550000000", to: "919876543210", id: "wamid.ECHO1", timestamp: ts, type: "text", text: { body: "Sent by hand" } }],
      }),
    );
    const [echo] = await db.select().from(schema.chatMessages).where(eq(schema.chatMessages.direction, "echo"));
    expect(echo).toMatchObject({ guestId: guest.id, text: "Sent by hand" });

    await processPayload(
      wrap("smb_app_state_sync", {
        state_sync: [
          { type: "contact", contact: { full_name: "Priya Sharma", first_name: "Priya", phone_number: "919876543210" }, action: "add", metadata: { timestamp: ts } },
          { type: "contact", contact: { phone_number: "919800000001" }, action: "remove", metadata: { timestamp: ts } },
        ],
      }),
    );
    let [acct] = await db.select().from(schema.whatsappAccount);
    expect(acct!.contactsSyncedCount).toBe(1);

    await processPayload(
      wrap("history", {
        history: [
          {
            metadata: { phase: 0, chunk_order: 1, progress: 55 },
            threads: [{ id: "919876543210", messages: [{ from: "919876543210", id: "wamid.H1", timestamp: ts, type: "text", text: { body: "old msg" }, history_context: { status: "read" } }] }],
          },
        ],
      }),
    );
    [acct] = await db.select().from(schema.whatsappAccount);
    expect(acct!.historySyncProgress).toBe(55);
    expect(await db.select().from(schema.chatMessages).where(eq(schema.chatMessages.direction, "history"))).toHaveLength(1);

    await processPayload(wrap("history", { history: [{ errors: [{ code: 2593109, title: "History sync is turned off" }] }] }));
    [acct] = await db.select().from(schema.whatsappAccount);
    expect(acct!.historySyncDeclined).toBe(true);

    await processPayload(
      wrap(
        "account_update",
        { event: "PARTNER_REMOVED", waba_info: { waba_id: "WABA1", owner_business_id: "B1" }, disconnection_info: { reason: "PRIMARY_INACTIVITY", initiated_by: "SYSTEM" } },
        "PARTNER_BIZ",
      ),
    );
    [acct] = await db.select().from(schema.whatsappAccount);
    expect(acct!.state).toBe("disconnected");
    expect(acct!.disconnectionReason).toMatch(/PRIMARY_INACTIVITY/);
  });

  it("applies template status updates", async () => {
    const { template } = await seedSentJob();
    await processPayload(
      wrap("message_template_status_update", {
        event: "REJECTED",
        message_template_id: 555,
        message_template_name: "inv",
        message_template_language: "en",
        reason: "INVALID_FORMAT",
        message_template_category: "MARKETING",
      }),
    );
    const [t] = await db.select().from(schema.templates).where(eq(schema.templates.id, template.id));
    expect(t).toMatchObject({ status: "REJECTED", category: "MARKETING", rejectedReason: "INVALID_FORMAT" });
  });
});
