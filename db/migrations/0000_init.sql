CREATE SCHEMA "wedding";
--> statement-breakpoint
CREATE TYPE "wedding"."account_state" AS ENUM('pending', 'connected', 'disconnected');--> statement-breakpoint
CREATE TYPE "wedding"."campaign_status" AS ENUM('draft', 'running', 'paused', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "wedding"."job_status" AS ENUM('queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "wedding"."rsvp_status" AS ENUM('pending', 'attending', 'declined');--> statement-breakpoint
CREATE TABLE "wedding"."campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"template_id" uuid NOT NULL,
	"mapping" jsonb NOT NULL,
	"audience" jsonb NOT NULL,
	"options" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"paused_reason" text,
	"status" "wedding"."campaign_status" DEFAULT 'draft' NOT NULL,
	"dry_run" boolean DEFAULT false NOT NULL,
	"launched_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wedding"."chat_messages" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"wamid" text NOT NULL,
	"direction" text NOT NULL,
	"peer_phone" text,
	"peer_user_id" text,
	"guest_id" uuid,
	"type" text NOT NULL,
	"text" text,
	"context_wamid" text,
	"payload" jsonb NOT NULL,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wedding"."guests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"phone_e164" text NOT NULL,
	"side" text,
	"group_name" text,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"custom" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"rsvp_status" "wedding"."rsvp_status" DEFAULT 'pending' NOT NULL,
	"rsvp_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wedding"."message_jobs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"campaign_id" uuid NOT NULL,
	"guest_id" uuid NOT NULL,
	"phone_e164" text NOT NULL,
	"status" "wedding"."job_status" DEFAULT 'queued' NOT NULL,
	"wamid" text,
	"dry_run" boolean DEFAULT false NOT NULL,
	"error_code" integer,
	"error_title" text,
	"error_message" text,
	"error_kind" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_at" timestamp with time zone,
	"locked_by" text,
	"rendered" jsonb,
	"sent_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"read_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wedding"."rsvps" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"guest_id" uuid NOT NULL,
	"campaign_id" uuid,
	"response" "wedding"."rsvp_status" NOT NULL,
	"source" text NOT NULL,
	"wamid" text,
	"raw_text" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wedding"."settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"daily_cap" integer DEFAULT 250 NOT NULL,
	"dry_run" boolean DEFAULT true NOT NULL,
	"send_concurrency" integer DEFAULT 5 NOT NULL,
	"worker_batch_size" integer DEFAULT 40 NOT NULL,
	"test_phone" text,
	"followup_hours" integer DEFAULT 24 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wedding"."templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"language" text NOT NULL,
	"category_requested" text DEFAULT 'MARKETING' NOT NULL,
	"category" text,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"meta_template_id" text,
	"rejected_reason" text,
	"header_format" text DEFAULT 'NONE' NOT NULL,
	"header_handle" text,
	"header_media_url" text,
	"header_storage_path" text,
	"header_filename" text,
	"body_text" text NOT NULL,
	"parameter_format" text DEFAULT 'NAMED' NOT NULL,
	"body_examples" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"footer_text" text,
	"buttons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"submitted_components" jsonb,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wedding"."wa_contacts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"contact_key" text NOT NULL,
	"phone" text,
	"user_id" text,
	"full_name" text,
	"first_name" text,
	"removed" boolean DEFAULT false NOT NULL,
	"changed_at" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wedding"."webhook_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"dedupe_key" text NOT NULL,
	"fields" text[] DEFAULT '{}'::text[] NOT NULL,
	"payload" jsonb NOT NULL,
	"processed" boolean DEFAULT false NOT NULL,
	"processed_at" timestamp with time zone,
	"error" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wedding"."whatsapp_account" (
	"id" serial PRIMARY KEY NOT NULL,
	"waba_id" text NOT NULL,
	"phone_number_id" text NOT NULL,
	"business_id" text,
	"display_phone_number" text,
	"verified_name" text,
	"encrypted_token" text NOT NULL,
	"is_on_biz_app" boolean,
	"state" "wedding"."account_state" DEFAULT 'pending' NOT NULL,
	"session_info" jsonb,
	"subscribed_at" timestamp with time zone,
	"contacts_sync_request_id" text,
	"contacts_sync_requested_at" timestamp with time zone,
	"contacts_sync_error" text,
	"contacts_synced_count" integer DEFAULT 0 NOT NULL,
	"history_sync_request_id" text,
	"history_sync_requested_at" timestamp with time zone,
	"history_sync_error" text,
	"history_sync_progress" integer,
	"history_sync_declined" boolean DEFAULT false NOT NULL,
	"last_account_event" text,
	"last_account_event_at" timestamp with time zone,
	"disconnection_reason" text,
	"quality_rating" text,
	"messaging_limit_tier" text,
	"onboarded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "wedding"."campaigns" ADD CONSTRAINT "campaigns_template_id_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "wedding"."templates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wedding"."chat_messages" ADD CONSTRAINT "chat_messages_guest_id_guests_id_fk" FOREIGN KEY ("guest_id") REFERENCES "wedding"."guests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wedding"."message_jobs" ADD CONSTRAINT "message_jobs_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "wedding"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wedding"."message_jobs" ADD CONSTRAINT "message_jobs_guest_id_guests_id_fk" FOREIGN KEY ("guest_id") REFERENCES "wedding"."guests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wedding"."rsvps" ADD CONSTRAINT "rsvps_guest_id_guests_id_fk" FOREIGN KEY ("guest_id") REFERENCES "wedding"."guests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wedding"."rsvps" ADD CONSTRAINT "rsvps_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "wedding"."campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_wamid_dir_uq" ON "wedding"."chat_messages" USING btree ("wamid","direction");--> statement-breakpoint
CREATE INDEX "chat_guest_idx" ON "wedding"."chat_messages" USING btree ("guest_id");--> statement-breakpoint
CREATE UNIQUE INDEX "guests_phone_uq" ON "wedding"."guests" USING btree ("phone_e164");--> statement-breakpoint
CREATE INDEX "guests_rsvp_idx" ON "wedding"."guests" USING btree ("rsvp_status");--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_campaign_guest_uq" ON "wedding"."message_jobs" USING btree ("campaign_id","guest_id");--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_wamid_uq" ON "wedding"."message_jobs" USING btree ("wamid");--> statement-breakpoint
CREATE INDEX "jobs_claim_idx" ON "wedding"."message_jobs" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "jobs_sent_at_idx" ON "wedding"."message_jobs" USING btree ("sent_at");--> statement-breakpoint
CREATE UNIQUE INDEX "rsvps_wamid_uq" ON "wedding"."rsvps" USING btree ("wamid");--> statement-breakpoint
CREATE INDEX "rsvps_guest_idx" ON "wedding"."rsvps" USING btree ("guest_id");--> statement-breakpoint
CREATE UNIQUE INDEX "templates_name_lang_uq" ON "wedding"."templates" USING btree ("name","language");--> statement-breakpoint
CREATE UNIQUE INDEX "wa_contacts_key_uq" ON "wedding"."wa_contacts" USING btree ("contact_key");--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_events_dedupe_uq" ON "wedding"."webhook_events" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "webhook_events_unprocessed_idx" ON "wedding"."webhook_events" USING btree ("processed","received_at");