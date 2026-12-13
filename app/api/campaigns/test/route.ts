import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, HttpError, parseJson } from "@/lib/api";
import { env } from "@/lib/env";
import { MappingSchema } from "@/lib/mapping-schema";
import { sendTest } from "@/lib/sender";
import { getSettings } from "@/lib/settings";

const Body = z.object({ templateId: z.string().uuid(), mapping: MappingSchema, guestId: z.string().uuid().optional() });

/** Sends a REAL message to Settings → "your own number", even when dry-run is on (unless env forces dry-run). */
export const POST = adminRoute(async (req) => {
  const b = await parseJson(req, Body);
  if (env().DRY_RUN) throw new HttpError(400, "DRY_RUN env var is set; test sends are disabled.");
  const s = await getSettings();
  if (!s.testPhone) throw new HttpError(400, "Set your own WhatsApp number in Settings first.");
  try {
    const res = await sendTest({ templateId: b.templateId, mapping: b.mapping, guestId: b.guestId, to: s.testPhone });
    return NextResponse.json({ ok: true, wamid: res.wamid, to: s.testPhone, renderedBody: res.renderedBody });
  } catch (e) {
    if (e instanceof Error && !("code" in e)) throw new HttpError(400, e.message);
    throw e;
  }
});
