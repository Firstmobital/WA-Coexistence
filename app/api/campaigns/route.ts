import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db, schema } from "@/db";
import { adminRoute, HttpError, parseJson } from "@/lib/api";
import { campaignCounts, mappingProblems } from "@/lib/campaigns";
import { MappingSchema } from "@/lib/mapping-schema";

const Audience = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("all") }),
  z.object({
    kind: z.literal("filter"),
    tag: z.string().optional(),
    side: z.string().optional(),
    group: z.string().optional(),
    rsvp: z.string().optional(),
    search: z.string().optional(),
  }),
  z.object({ kind: z.literal("ids"), ids: z.array(z.string().uuid()).max(10000) }),
]);
const Body = z.object({
  name: z.string().trim().min(1).max(200),
  templateId: z.string().uuid(),
  mapping: MappingSchema,
  audience: Audience,
  options: z.object({ skipAlreadyInvited: z.boolean().optional(), skipResponded: z.boolean().optional() }).default({}),
});

export const GET = adminRoute(async () => {
  const rows = await db()
    .select({ campaign: schema.campaigns, templateName: schema.templates.name })
    .from(schema.campaigns)
    .leftJoin(schema.templates, eq(schema.templates.id, schema.campaigns.templateId))
    .orderBy(desc(schema.campaigns.createdAt));
  const counts = await campaignCounts();
  return NextResponse.json(rows.map((r) => ({ ...r.campaign, templateName: r.templateName, counts: counts[r.campaign.id] ?? null })));
});

export const POST = adminRoute(async (req) => {
  const b = await parseJson(req, Body);
  const [t] = await db().select().from(schema.templates).where(eq(schema.templates.id, b.templateId)).limit(1);
  if (!t) throw new HttpError(400, "Template not found");
  if (t.status !== "APPROVED") throw new HttpError(400, `Template is ${t.status}; only APPROVED templates can be used.`);
  const problems = mappingProblems(t, b.mapping);
  if (problems.length) throw new HttpError(400, problems.join("; "));
  const [c] = await db().insert(schema.campaigns).values(b).returning();
  return NextResponse.json(c, { status: 201 });
});
