import "server-only";
import { and, asc, desc, eq, gt, lt, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { log } from "@/lib/log";
import { applyStatus, type AnyDB } from "@/lib/queue";
import { applyTemplateWebhook } from "@/lib/template-service";
import { parseRsvpPayload } from "@/lib/templates";
import { classifyError } from "@/lib/whatsapp/errors";

/* ------------------------------------------------------------------ payload types (partial) */

type WaError = { code?: number; title?: string; message?: string; error_data?: { details?: string } };
type Status = { id: string; status: string; timestamp?: string; recipient_id?: string; errors?: WaError[] };
type Contact = { wa_id?: string; user_id?: string; profile?: { name?: string } };
type InMessage = {
  id: string;
  from?: string;
  from_user_id?: string;
  timestamp?: string;
  type: string;
  context?: { id?: string; from?: string };
  text?: { body?: string };
  button?: { payload?: string; text?: string };
  interactive?: { type?: string; button_reply?: { id?: string; title?: string }; list_reply?: { id?: string; title?: string } };
  errors?: WaError[];
  [k: string]: unknown;
};
type Echo = { id: string; from?: string; to?: string; to_user_id?: string; timestamp?: string; type: string; text?: { body?: string }; [k: string]: unknown };
type HistoryChunk = {
  metadata?: { phase?: number; chunk_order?: number; progress?: number };
  threads?: Array<{ id?: string; context?: { wa_id?: string; user_id?: string }; messages?: Array<InMessage & { history_context?: { status?: string } }> }>;
  errors?: WaError[];
};
type StateSync = {
  type?: string;
  contact?: { full_name?: string; first_name?: string; phone_number?: string; user_id?: string };
  action?: "add" | "remove";
  metadata?: { timestamp?: string };
};
type Change = { field: string; value: Record<string, unknown> };
type Payload = { object?: string; entry?: Array<{ id?: string; time?: number; changes?: Change[] }> };

const toE164 = (digits?: string) => (digits ? `+${digits.replace(/\D/g, "")}` : null);
const tsDate = (s?: string | number) => (s ? new Date(Number(s) * 1000) : new Date());

function bodyText(m: { type: string; text?: { body?: string }; [k: string]: unknown }): string | null {
  if (m.type === "text") return m.text?.body ?? null;
  const inner = m[m.type] as { caption?: string; text?: string; body?: string } | undefined;
  return inner?.caption ?? inner?.text ?? inner?.body ?? null;
}

async function guestIdByPhone(phone: string | null): Promise<string | null> {
  if (!phone) return null;
  const [g] = await db().select({ id: schema.guests.id }).from(schema.guests).where(eq(schema.guests.phoneE164, phone)).limit(1);
  return g?.id ?? null;
}

/* ---------------------------------------------------------------------- handlers */

/** Returns how many statuses matched no job (possibly because markSent hasn't committed yet). */
async function handleStatuses(statuses: Status[]): Promise<number> {
  let unmatched = 0;
  for (const s of statuses) {
    const err = s.errors?.[0];
    const info = err ? classifyError(err.code) : null;
    const id = await applyStatus(db() as unknown as AnyDB, {
      wamid: s.id,
      status: s.status,
      timestamp: tsDate(s.timestamp),
      error: err
        ? {
            code: err.code ?? null,
            title: err.title ?? null,
            message: [err.message, err.error_data?.details].filter(Boolean).join(" · ") || "failed",
            kind: info!.kind,
          }
        : null,
    });
    if (!id) unmatched++;
  }
  return unmatched;
}

async function handleInbound(messages: InMessage[], contacts: Contact[]) {
  for (const m of messages) {
    const phone = toE164(m.from ?? contacts.find((c) => c.user_id === m.from_user_id)?.wa_id);
    // Prefer the template message being replied to: it identifies guest + campaign even without a phone number.
    let guestId: string | null = null;
    let campaignId: string | null = null;
    if (m.context?.id) {
      const [job] = await db()
        .select({ guestId: schema.messageJobs.guestId, campaignId: schema.messageJobs.campaignId })
        .from(schema.messageJobs)
        .where(eq(schema.messageJobs.wamid, m.context.id))
        .limit(1);
      if (job) ({ guestId, campaignId } = job);
    }
    guestId ??= await guestIdByPhone(phone);

    const text =
      m.type === "button"
        ? (m.button?.text ?? null)
        : m.type === "interactive"
          ? (m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? null)
          : bodyText(m);

    const inserted = await db()
      .insert(schema.chatMessages)
      .values({
        wamid: m.id,
        direction: "inbound",
        peerPhone: phone,
        peerUserId: m.from_user_id ?? null,
        guestId,
        type: m.type,
        text,
        contextWamid: m.context?.id ?? null,
        payload: m,
        sentAt: tsDate(m.timestamp),
      })
      .onConflictDoNothing()
      .returning({ id: schema.chatMessages.id });
    if (!inserted.length) continue; // already processed (Meta retry): idempotent
    if (!guestId) continue;

    const at = tsDate(m.timestamp);
    if (m.type === "button" || m.type === "interactive") {
      const rsvp = parseRsvpPayload(m.button?.payload ?? m.interactive?.button_reply?.id, text ?? undefined);
      if (rsvp) {
        const ref = rsvp.ref && /^[0-9a-f-]{36}$/i.test(rsvp.ref) ? rsvp.ref : campaignId;
        await db()
          .insert(schema.rsvps)
          .values({ guestId, campaignId: ref, response: rsvp.response, source: "button", wamid: m.id, rawText: text })
          .onConflictDoNothing();
        // Latest answer wins (guests change their minds), but never let an older webhook overwrite a newer one.
        await db()
          .update(schema.guests)
          .set({ rsvpStatus: rsvp.response, rsvpAt: at })
          .where(and(eq(schema.guests.id, guestId), or(sql`${schema.guests.rsvpAt} is null`, lt(schema.guests.rsvpAt, at))));
        continue;
      }
    }
    if (text) {
      const stamp = at.toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Kolkata" });
      await db()
        .update(schema.guests)
        .set({ notes: sql`trim(both E'\n' from coalesce(${schema.guests.notes}, '') || E'\n' || ${`[${stamp}] ${text}`})` })
        .where(eq(schema.guests.id, guestId));
    }
    if (m.errors?.length) log.info("inbound message with errors", { code: m.errors[0]?.code });
  }
}

async function handleEchoes(echoes: Echo[]) {
  for (const e of echoes) {
    const phone = toE164(e.to);
    await db()
      .insert(schema.chatMessages)
      .values({
        wamid: e.id,
        direction: "echo",
        peerPhone: phone,
        peerUserId: e.to_user_id ?? null,
        guestId: await guestIdByPhone(phone),
        type: e.type,
        text: bodyText(e),
        payload: e,
        sentAt: tsDate(e.timestamp),
      })
      .onConflictDoNothing();
  }
}

async function handleHistory(chunks: HistoryChunk[], wabaId: string | null) {
  for (const chunk of chunks) {
    if (chunk.errors?.some((er) => er.code === 2593109)) {
      await updateAccount(wabaId, { historySyncDeclined: true, historySyncProgress: 100 });
      continue;
    }
    const progress = chunk.metadata?.progress;
    if (typeof progress === "number") {
      await db()
        .update(schema.whatsappAccount)
        .set({ historySyncProgress: sql`greatest(coalesce(${schema.whatsappAccount.historySyncProgress}, 0), ${progress})` })
        .where(accountWhere(wabaId));
    }
    const rows: Array<typeof schema.chatMessages.$inferInsert> = [];
    for (const t of chunk.threads ?? []) {
      const peer = toE164(t.id ?? t.context?.wa_id);
      for (const m of t.messages ?? []) {
        rows.push({
          wamid: m.id,
          direction: "history",
          peerPhone: peer,
          peerUserId: t.context?.user_id ?? null,
          type: m.type,
          text: bodyText(m),
          payload: m,
          sentAt: tsDate(m.timestamp),
        });
      }
    }
    for (let i = 0; i < rows.length; i += 500) {
      await db().insert(schema.chatMessages).values(rows.slice(i, i + 500)).onConflictDoNothing();
    }
  }
}

async function handleStateSync(items: StateSync[], wabaId: string | null) {
  for (const s of items) {
    if (s.type !== "contact" || !s.contact) continue;
    const phone = toE164(s.contact.phone_number);
    const key = phone ?? s.contact.user_id;
    if (!key) continue;
    const values = {
      contactKey: key,
      phone,
      userId: s.contact.user_id ?? null,
      fullName: s.contact.full_name ?? null,
      firstName: s.contact.first_name ?? null,
      removed: s.action === "remove",
      changedAt: s.metadata?.timestamp ? Number(s.metadata.timestamp) : null,
    };
    await db()
      .insert(schema.waContacts)
      .values(values)
      .onConflictDoUpdate({
        target: schema.waContacts.contactKey,
        set: {
          ...values,
          // removals carry no names; keep the old ones
          fullName: sql`coalesce(excluded.full_name, ${schema.waContacts.fullName})`,
          firstName: sql`coalesce(excluded.first_name, ${schema.waContacts.firstName})`,
        },
      });
  }
  const [row] = await db()
    .select({ n: sql<number>`count(*)` })
    .from(schema.waContacts)
    .where(eq(schema.waContacts.removed, false));
  await updateAccount(wabaId, { contactsSyncedCount: Number(row?.n ?? 0) });
}

function accountWhere(wabaId: string | null) {
  return wabaId ? eq(schema.whatsappAccount.wabaId, wabaId) : sql`true`;
}

async function updateAccount(wabaId: string | null, set: Partial<typeof schema.whatsappAccount.$inferInsert>) {
  // Most recent row for this WABA.
  const [acct] = await db()
    .select({ id: schema.whatsappAccount.id })
    .from(schema.whatsappAccount)
    .where(accountWhere(wabaId))
    .orderBy(desc(schema.whatsappAccount.id))
    .limit(1);
  if (acct) await db().update(schema.whatsappAccount).set(set).where(eq(schema.whatsappAccount.id, acct.id));
}

async function handleAccountUpdate(v: Record<string, unknown>, entryId: string | null) {
  const event = String(v.event ?? "UNKNOWN");
  const wabaInfo = v.waba_info as { waba_id?: string } | undefined;
  const disc = v.disconnection_info as { reason?: string; initiated_by?: string } | undefined;
  // PARTNER_REMOVED entries carry the partner business id in entry.id; the WABA is in waba_info.
  const wabaId = wabaInfo?.waba_id ?? entryId;
  const set: Partial<typeof schema.whatsappAccount.$inferInsert> = { lastAccountEvent: event, lastAccountEventAt: new Date() };
  if (event === "PARTNER_REMOVED" || event === "ACCOUNT_OFFBOARDED") {
    set.state = "disconnected";
    set.disconnectionReason = disc ? `${disc.reason ?? "?"} (by ${disc.initiated_by ?? "?"})` : event;
  } else if (event === "ACCOUNT_RECONNECTED") {
    set.state = "connected";
    set.disconnectionReason = null;
  }
  const [known] = wabaId
    ? await db().select({ id: schema.whatsappAccount.id }).from(schema.whatsappAccount).where(eq(schema.whatsappAccount.wabaId, wabaId)).limit(1)
    : [];
  if (known) await updateAccount(wabaId, set);
  log.warn("account_update", { event, reason: disc?.reason });
}

/* ---------------------------------------------------------------------- dispatcher */

export async function processPayload(payload: Payload): Promise<{ fields: string[]; unmatchedStatuses: number }> {
  const fields: string[] = [];
  let unmatchedStatuses = 0;
  for (const entry of payload.entry ?? []) {
    const entryId = entry.id ?? null;
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};
      fields.push(change.field);
      switch (change.field) {
        case "messages":
          if (Array.isArray(v.statuses)) unmatchedStatuses += await handleStatuses(v.statuses as Status[]);
          if (Array.isArray(v.messages)) await handleInbound(v.messages as InMessage[], (v.contacts as Contact[]) ?? []);
          break;
        case "smb_message_echoes":
          if (Array.isArray(v.message_echoes)) await handleEchoes(v.message_echoes as Echo[]);
          break;
        case "history":
          if (Array.isArray(v.history)) await handleHistory(v.history as HistoryChunk[], entryId);
          // media-asset follow-ups arrive as history webhooks carrying message_echoes
          if (Array.isArray(v.message_echoes)) await handleEchoes(v.message_echoes as Echo[]);
          break;
        case "smb_app_state_sync":
          if (Array.isArray(v.state_sync)) await handleStateSync(v.state_sync as StateSync[], entryId);
          break;
        case "account_update":
          await handleAccountUpdate(v, entryId);
          break;
        case "message_template_status_update":
          await applyTemplateWebhook(v as Parameters<typeof applyTemplateWebhook>[0]);
          break;
        case "template_category_update":
          // Only completed changes carry previous_category; impending ones are just a heads-up.
          if (v.previous_category) await applyTemplateWebhook({ ...(v as object), new_category: String(v.new_category) });
          break;
        case "phone_number_quality_update":
          await updateAccount(entryId, {
            messagingLimitTier: String(v.max_daily_conversations_per_business ?? v.current_limit ?? "") || null,
            lastAccountEvent: `QUALITY_UPDATE:${String(v.event ?? "")}`,
            lastAccountEventAt: new Date(),
          });
          break;
        default:
          // Stored in webhook_events; nothing else to do.
          break;
      }
    }
  }
  return { fields, unmatchedStatuses };
}

const DEFER_UNMATCHED_MS = 10 * 60_000;

/** Process one stored event; safe to call more than once. */
export async function processEvent(id: number): Promise<void> {
  const [ev] = await db().select().from(schema.webhookEvents).where(eq(schema.webhookEvents.id, id)).limit(1);
  if (!ev || ev.processed) return;
  try {
    const { unmatchedStatuses } = await processPayload(ev.payload as Payload);
    // A "sent" status can beat our own markSent() commit. Leave the event unprocessed so the
    // worker retries it (all handlers are idempotent). After 10 minutes, give up: it's a status
    // for something we didn't send (test send, Business app message).
    if (unmatchedStatuses > 0 && Date.now() - ev.receivedAt.getTime() < DEFER_UNMATCHED_MS) {
      await db().update(schema.webhookEvents).set({ error: "deferred: status for unknown wamid" }).where(eq(schema.webhookEvents.id, id));
      return;
    }
    await db().update(schema.webhookEvents).set({ processed: true, processedAt: new Date(), error: null }).where(eq(schema.webhookEvents.id, id));
  } catch (e) {
    log.error("webhook processing failed", { id, error: (e as Error).message });
    await db().update(schema.webhookEvents).set({ error: (e as Error).message.slice(0, 1000) }).where(eq(schema.webhookEvents.id, id));
  }
}

/** Safety net, run by the worker: anything after() didn't finish. */
export async function processPendingEvents(limit = 100): Promise<number> {
  const rows = await db()
    .select({ id: schema.webhookEvents.id })
    .from(schema.webhookEvents)
    .where(
      and(
        eq(schema.webhookEvents.processed, false),
        lt(schema.webhookEvents.receivedAt, new Date(Date.now() - 30_000)),
        gt(schema.webhookEvents.receivedAt, new Date(Date.now() - 24 * 3600_000)),
      ),
    )
    .orderBy(asc(schema.webhookEvents.id))
    .limit(limit);
  for (const r of rows) await processEvent(r.id);
  return rows.length;
}

