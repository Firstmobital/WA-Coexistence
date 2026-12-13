import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db, schema } from "@/db";
import { adminRoute, parseJson } from "@/lib/api";
import { env } from "@/lib/env";
import { normalizePhone } from "@/lib/phone";
import { getSettings } from "@/lib/settings";

const Body = z.object({
  dailyCap: z.number().int().min(1).max(1_000_000).optional(),
  dryRun: z.boolean().optional(),
  sendConcurrency: z.number().int().min(1).max(15).optional(),
  workerBatchSize: z.number().int().min(1).max(500).optional(),
  testPhone: z.string().max(30).nullable().optional(),
  followupHours: z.number().int().min(1).max(24 * 14).optional(),
  maxAttempts: z.number().int().min(1).max(10).optional(),
});

export const GET = adminRoute(async () => {
  return NextResponse.json({ ...(await getSettings()), dryRunForcedByEnv: env().DRY_RUN });
});

export const PATCH = adminRoute(async (req) => {
  const body = await parseJson(req, Body);
  let testPhone = body.testPhone;
  if (testPhone) {
    const n = normalizePhone(testPhone);
    if (!n.ok) return NextResponse.json({ error: `Test phone: ${n.reason}` }, { status: 400 });
    testPhone = n.e164;
  }
  await getSettings();
  const [row] = await db()
    .update(schema.settings)
    .set({ ...body, ...(body.testPhone !== undefined ? { testPhone: testPhone || null } : {}) })
    .where(eq(schema.settings.id, 1))
    .returning();
  return NextResponse.json(row);
});
