import { desc } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db, schema } from "@/db";
import { adminRoute, HttpError, parseJson } from "@/lib/api";
import { createAndSubmitTemplate, TemplateValidationError } from "@/lib/template-service";

export const maxDuration = 60;

export const GET = adminRoute(async () => {
  const rows = await db().select().from(schema.templates).orderBy(desc(schema.templates.createdAt));
  return NextResponse.json(rows);
});

const Button = z.discriminatedUnion("type", [
  z.object({ type: z.literal("QUICK_REPLY"), text: z.string().trim().min(1).max(25) }),
  z.object({
    type: z.literal("URL"),
    text: z.string().trim().min(1).max(25),
    url: z.string().trim().url().max(2000),
    example: z.string().trim().max(2000).optional(),
  }),
]);

const Body = z.object({
  name: z.string().trim().toLowerCase(),
  language: z.string().min(2).max(10),
  category: z.enum(["MARKETING", "UTILITY"]).default("MARKETING"),
  headerFormat: z.enum(["NONE", "IMAGE", "VIDEO", "DOCUMENT"]),
  headerHandle: z.string().nullable().optional(),
  headerMediaUrl: z.string().url().nullable().optional(),
  headerStoragePath: z.string().nullable().optional(),
  headerFilename: z.string().max(200).nullable().optional(),
  bodyText: z.string().min(1).max(1024),
  bodyExamples: z.record(z.string(), z.string()).default({}),
  footerText: z.string().max(60).nullable().optional(),
  buttons: z.array(Button).max(10).default([]),
});

export const POST = adminRoute(async (req) => {
  const b = await parseJson(req, Body);
  try {
    const t = await createAndSubmitTemplate(b);
    return NextResponse.json(t, { status: 201 });
  } catch (e) {
    if (e instanceof TemplateValidationError) throw new HttpError(400, e.message, e.issues);
    throw e;
  }
});
