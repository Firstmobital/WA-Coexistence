import { after, NextResponse } from "next/server";
import { db, schema } from "@/db";
import { env } from "@/lib/env";
import { log } from "@/lib/log";
import { processEvent } from "@/lib/webhook";
import { sha256Hex, verifyHubSignature } from "@/lib/webhook-signature";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Verification handshake from App Dashboard > WhatsApp > Configuration. */
export async function GET(req: Request) {
  const p = new URL(req.url).searchParams;
  if (p.get("hub.mode") === "subscribe" && p.get("hub.verify_token") === env().WEBHOOK_VERIFY_TOKEN) {
    return new Response(p.get("hub.challenge") ?? "", { status: 200, headers: { "content-type": "text/plain" } });
  }
  return new Response("forbidden", { status: 403 });
}

/**
 * Verify signature on the RAW body, persist, ack 200 fast, process after the response.
 * Idempotent: identical retries hash to the same dedupe_key and are ignored.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyHubSignature(raw, req.headers.get("x-hub-signature-256"), env().META_APP_SECRET)) {
    log.warn("webhook signature mismatch");
    return new Response("invalid signature", { status: 401 });
  }
  let payload: { entry?: Array<{ changes?: Array<{ field?: string }> }> };
  try {
    payload = JSON.parse(raw);
  } catch {
    return new Response("bad json", { status: 400 });
  }
  const fields = Array.from(new Set((payload.entry ?? []).flatMap((e) => (e.changes ?? []).map((c) => c.field ?? "?"))));
  const [row] = await db()
    .insert(schema.webhookEvents)
    .values({ dedupeKey: sha256Hex(raw), fields, payload })
    .onConflictDoNothing({ target: schema.webhookEvents.dedupeKey })
    .returning({ id: schema.webhookEvents.id });
  if (row) after(() => processEvent(row.id));
  return NextResponse.json({ ok: true });
}
