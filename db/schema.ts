import { sql } from "drizzle-orm";
import {
  bigserial,
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgSchema,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/** All app tables live in their own Postgres schema, kept apart from anything else in the database. */
export const wedding = pgSchema("wedding");

const ts = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => ts("created_at").notNull().defaultNow();
const updatedAt = () =>
  ts("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/* ------------------------------------------------------------------ settings */

export const settings = wedding.table("settings", {
  id: integer("id").primaryKey().default(1),
  /** Max unique recipients in a rolling 24h window (match your Meta messaging limit tier). */
  dailyCap: integer("daily_cap").notNull().default(250),
  /** When true, the worker renders + logs payloads but never calls Meta. Safe default. */
  dryRun: boolean("dry_run").notNull().default(true),
  sendConcurrency: integer("send_concurrency").notNull().default(5),
  workerBatchSize: integer("worker_batch_size").notNull().default(40),
  /** Your own WhatsApp number (E.164) for "send test". */
  testPhone: text("test_phone"),
  /** Undelivered after this many hours => "needs manual follow-up". */
  followupHours: integer("followup_hours").notNull().default(24),
  maxAttempts: integer("max_attempts").notNull().default(5),
  updatedAt: updatedAt(),
});

/* ---------------------------------------------------------- whatsapp account */

export const accountState = wedding.enum("account_state", ["pending", "connected", "disconnected"]);

export const whatsappAccount = wedding.table("whatsapp_account", {
  id: serial("id").primaryKey(),
  wabaId: text("waba_id").notNull(),
  phoneNumberId: text("phone_number_id").notNull(),
  businessId: text("business_id"),
  displayPhoneNumber: text("display_phone_number"),
  verifiedName: text("verified_name"),
  encryptedToken: text("encrypted_token").notNull(),
  isOnBizApp: boolean("is_on_biz_app"),
  state: accountState("state").notNull().default("pending"),
  /** Raw session-info `data` from Embedded Signup (asset ids only, no secrets). */
  sessionInfo: jsonb("session_info"),
  subscribedAt: ts("subscribed_at"),
  contactsSyncRequestId: text("contacts_sync_request_id"),
  contactsSyncRequestedAt: ts("contacts_sync_requested_at"),
  contactsSyncError: text("contacts_sync_error"),
  contactsSyncedCount: integer("contacts_synced_count").notNull().default(0),
  historySyncRequestId: text("history_sync_request_id"),
  historySyncRequestedAt: ts("history_sync_requested_at"),
  historySyncError: text("history_sync_error"),
  historySyncProgress: integer("history_sync_progress"),
  historySyncDeclined: boolean("history_sync_declined").notNull().default(false),
  lastAccountEvent: text("last_account_event"),
  lastAccountEventAt: ts("last_account_event_at"),
  disconnectionReason: text("disconnection_reason"),
  qualityRating: text("quality_rating"),
  messagingLimitTier: text("messaging_limit_tier"),
  onboardedAt: ts("onboarded_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/* -------------------------------------------------------------------- guests */

export const rsvpStatus = wedding.enum("rsvp_status", ["pending", "attending", "declined"]);

export const guests = wedding.table(
  "guests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    phoneE164: text("phone_e164").notNull(),
    side: text("side"),
    groupName: text("group_name"),
    tags: text("tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    custom: jsonb("custom").$type<Record<string, string>>().notNull().default({}),
    rsvpStatus: rsvpStatus("rsvp_status").notNull().default("pending"),
    rsvpAt: ts("rsvp_at"),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("guests_phone_uq").on(t.phoneE164), index("guests_rsvp_idx").on(t.rsvpStatus)],
);

/* ----------------------------------------------------------------- templates */

export type TemplateButton =
  | { type: "QUICK_REPLY"; text: string }
  | { type: "URL"; text: string; url: string; example?: string };

export const templates = wedding.table(
  "templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    language: text("language").notNull(),
    categoryRequested: text("category_requested").notNull().default("MARKETING"),
    /** Category Meta actually assigned (may differ from requested). */
    category: text("category"),
    status: text("status").notNull().default("DRAFT"),
    metaTemplateId: text("meta_template_id"),
    rejectedReason: text("rejected_reason"),
    headerFormat: text("header_format").notNull().default("NONE"), // NONE | IMAGE | VIDEO | DOCUMENT
    headerHandle: text("header_handle"),
    /** Public URL of the e-card used at send time. */
    headerMediaUrl: text("header_media_url"),
    headerStoragePath: text("header_storage_path"),
    headerFilename: text("header_filename"),
    bodyText: text("body_text").notNull(),
    parameterFormat: text("parameter_format").notNull().default("NAMED"), // NAMED | POSITIONAL
    /** Example values keyed by variable name (NAMED) or "1","2"... (POSITIONAL). */
    bodyExamples: jsonb("body_examples").$type<Record<string, string>>().notNull().default({}),
    footerText: text("footer_text"),
    buttons: jsonb("buttons").$type<TemplateButton[]>().notNull().default([]),
    /** Exact components payload submitted to Meta. */
    submittedComponents: jsonb("submitted_components"),
    lastSyncedAt: ts("last_synced_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("templates_name_lang_uq").on(t.name, t.language)],
);

/* ----------------------------------------------------------------- campaigns */

export const campaignStatus = wedding.enum("campaign_status", [
  "draft",
  "running",
  "paused",
  "completed",
  "cancelled",
]);

export type VariableSource = { type: "field"; field: string } | { type: "text"; value: string };

export type CampaignMapping = {
  /** Body variables keyed by name (NAMED) or "1","2"... (POSITIONAL). */
  body: Record<string, VariableSource>;
  /** Optional dynamic suffix for a URL button with {{1}} in its URL. */
  urlButton?: VariableSource;
  /** Override the template's header media for this campaign. */
  headerMediaUrl?: string;
  headerMediaId?: string;
};

export type AudienceSpec =
  | { kind: "all" }
  | { kind: "filter"; tag?: string; side?: string; group?: string; rsvp?: string; search?: string }
  | { kind: "ids"; ids: string[] };

export type CampaignOptions = {
  /** Skip guests who already got a message (sent/delivered/read) in any other campaign. */
  skipAlreadyInvited?: boolean;
  /** Skip guests who already RSVP'd. */
  skipResponded?: boolean;
};

export const campaigns = wedding.table("campaigns", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  templateId: uuid("template_id")
    .notNull()
    .references(() => templates.id, { onDelete: "restrict" }),
  mapping: jsonb("mapping").$type<CampaignMapping>().notNull(),
  audience: jsonb("audience").$type<AudienceSpec>().notNull(),
  options: jsonb("options").$type<CampaignOptions>().notNull().default({}),
  /** Why the system paused it (e.g. template paused, payment issue). */
  pausedReason: text("paused_reason"),
  status: campaignStatus("status").notNull().default("draft"),
  /** Snapshot of dry-run at launch time; jobs inherit it. */
  dryRun: boolean("dry_run").notNull().default(false),
  launchedAt: ts("launched_at"),
  completedAt: ts("completed_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/* -------------------------------------------------------------- message jobs */

export const jobStatus = wedding.enum("job_status", [
  "queued",
  "sending",
  "sent",
  "delivered",
  "read",
  "failed",
  "cancelled",
]);

export const messageJobs = wedding.table(
  "message_jobs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    guestId: uuid("guest_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    /** Snapshot at launch so later guest edits don't change in-flight sends. */
    phoneE164: text("phone_e164").notNull(),
    status: jobStatus("status").notNull().default("queued"),
    wamid: text("wamid"),
    dryRun: boolean("dry_run").notNull().default(false),
    errorCode: integer("error_code"),
    errorTitle: text("error_title"),
    errorMessage: text("error_message"),
    /** Our classification, see lib/whatsapp/errors.ts */
    errorKind: text("error_kind"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: ts("next_attempt_at").notNull().defaultNow(),
    lockedAt: ts("locked_at"),
    lockedBy: text("locked_by"),
    /** Rendered request body (for dry-run and debugging). */
    rendered: jsonb("rendered"),
    sentAt: ts("sent_at"),
    deliveredAt: ts("delivered_at"),
    readAt: ts("read_at"),
    failedAt: ts("failed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("jobs_campaign_guest_uq").on(t.campaignId, t.guestId),
    uniqueIndex("jobs_wamid_uq").on(t.wamid),
    index("jobs_claim_idx").on(t.status, t.nextAttemptAt),
    index("jobs_sent_at_idx").on(t.sentAt),
  ],
);

/* ------------------------------------------------------------ webhook events */

export const webhookEvents = wedding.table(
  "webhook_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    /** sha256 of the raw body; Meta retries deliver identical bodies. */
    dedupeKey: text("dedupe_key").notNull(),
    fields: text("fields").array().notNull().default(sql`'{}'::text[]`),
    payload: jsonb("payload").notNull(),
    processed: boolean("processed").notNull().default(false),
    processedAt: ts("processed_at"),
    error: text("error"),
    receivedAt: ts("received_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("webhook_events_dedupe_uq").on(t.dedupeKey),
    index("webhook_events_unprocessed_idx").on(t.processed, t.receivedAt),
  ],
);

/* --------------------------------------------------------------------- rsvps */

export const rsvps = wedding.table(
  "rsvps",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    guestId: uuid("guest_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    response: rsvpStatus("response").notNull(),
    source: text("source").notNull(), // button | manual
    wamid: text("wamid"),
    rawText: text("raw_text"),
    receivedAt: ts("received_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("rsvps_wamid_uq").on(t.wamid), index("rsvps_guest_idx").on(t.guestId)],
);

/* ------------------------------------------------------ chat / coexistence log */

/**
 * Every message we learn about outside of our own campaign sends:
 *  - inbound: guest -> you (messages webhook)
 *  - echo: you -> guest from the Business app (smb_message_echoes)
 *  - history: synced chat history (history webhook)
 */
export const chatMessages = wedding.table(
  "chat_messages",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    wamid: text("wamid").notNull(),
    direction: text("direction").notNull(), // inbound | echo | history
    peerPhone: text("peer_phone"),
    peerUserId: text("peer_user_id"),
    guestId: uuid("guest_id").references(() => guests.id, { onDelete: "set null" }),
    type: text("type").notNull(),
    text: text("text"),
    contextWamid: text("context_wamid"),
    payload: jsonb("payload").notNull(),
    sentAt: ts("sent_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("chat_wamid_dir_uq").on(t.wamid, t.direction),
    index("chat_guest_idx").on(t.guestId),
  ],
);

/** Contacts from the Business app address book (smb_app_state_sync). */
export const waContacts = wedding.table(
  "wa_contacts",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    /** phone number when available, otherwise the business-scoped user id. */
    contactKey: text("contact_key").notNull(),
    phone: text("phone"),
    userId: text("user_id"),
    fullName: text("full_name"),
    firstName: text("first_name"),
    removed: boolean("removed").notNull().default(false),
    changedAt: bigint("changed_at", { mode: "number" }),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("wa_contacts_key_uq").on(t.contactKey)],
);

export type Guest = typeof guests.$inferSelect;
export type NewGuest = typeof guests.$inferInsert;
export type Template = typeof templates.$inferSelect;
export type Campaign = typeof campaigns.$inferSelect;
export type MessageJob = typeof messageJobs.$inferSelect;
export type Settings = typeof settings.$inferSelect;
export type WhatsappAccount = typeof whatsappAccount.$inferSelect;
