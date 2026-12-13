import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db, schema } from "@/db";
import { adminRoute, HttpError, parseJson } from "@/lib/api";
import { mappingProblems } from "@/lib/campaigns";
import { resolveAudience } from "@/lib/guests";
import { MappingSchema } from "@/lib/mapping-schema";
import { buildSendPayload, missingValues } from "@/lib/templates";

const Body = z.object({
  templateId: z.string().uuid(),
  mapping: MappingSchema,
  guestId: z.string().uuid().optional(),
  audience: z.any().optional(),
});

/** Render for one sample guest + count the audience and guests with empty values. */
export const POST = adminRoute(async (req) => {
  const b = await parseJson(req, Body);
  const [t] = await db().select().from(schema.templates).where(eq(schema.templates.id, b.templateId)).limit(1);
  if (!t) throw new HttpError(404, "Template not found");
  const audience = b.audience ? await resolveAudience(b.audience) : [];
  let guest: schema.Guest | undefined = audience.find((g) => g.id === b.guestId);
  if (!guest && b.guestId) [guest] = await db().select().from(schema.guests).where(eq(schema.guests.id, b.guestId)).limit(1);
  guest ??= audience[0];
  const sample = guest ?? { name: "Sample Guest", phoneE164: "+919800000000", side: "", groupName: "", tags: [], custom: {} };
  const { payload, renderedBody, bodyValues } = buildSendPayload({ to: sample.phoneE164, template: t, mapping: b.mapping, guest: sample, ref: "preview" });
  const withMissing = audience.filter(
    (g) => missingValues(buildSendPayload({ to: g.phoneE164, template: t, mapping: b.mapping, guest: g, ref: "x" }).bodyValues).length > 0,
  );
  return NextResponse.json({
    renderedBody,
    payload,
    bodyValues,
    sampleGuest: guest ? { id: guest.id, name: guest.name } : null,
    audienceCount: audience.length,
    missingCount: withMissing.length,
    missingExamples: withMissing.slice(0, 10).map((g) => g.name),
    problems: mappingProblems(t, b.mapping),
  });
});
