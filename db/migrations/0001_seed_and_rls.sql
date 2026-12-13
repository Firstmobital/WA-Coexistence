-- Singleton settings row
INSERT INTO "wedding"."settings" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
-- On Supabase the "wedding" schema is not exposed through the REST API. As a second layer, the
-- public API roles get no access to it, and RLS (with no policies) is enabled on every table.
-- The app connects as the database owner (DATABASE_URL), so neither affects it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON SCHEMA "wedding" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON SCHEMA "wedding" FROM authenticated;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "wedding"."settings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "wedding"."whatsapp_account" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "wedding"."guests" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "wedding"."templates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "wedding"."campaigns" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "wedding"."message_jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "wedding"."webhook_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "wedding"."rsvps" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "wedding"."chat_messages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "wedding"."wa_contacts" ENABLE ROW LEVEL SECURITY;
