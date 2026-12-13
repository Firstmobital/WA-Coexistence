import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, HttpError, parseJson } from "@/lib/api";
import { createSignedUpload, MEDIA_RULES } from "@/lib/storage";

const Body = z.object({
  kind: z.enum(["IMAGE", "VIDEO", "DOCUMENT"]),
  fileName: z.string().min(1).max(200),
  type: z.string().min(3),
  size: z.number().int().positive(),
});

export const POST = adminRoute(async (req) => {
  const b = await parseJson(req, Body);
  const rule = MEDIA_RULES[b.kind];
  if (!(rule.types as readonly string[]).includes(b.type)) {
    throw new HttpError(400, `${b.kind} must be one of: ${rule.types.join(", ")}`);
  }
  if (b.size > rule.maxBytes) throw new HttpError(400, `${b.kind} must be under ${rule.maxBytes / 1024 / 1024} MB`);
  return NextResponse.json(await createSignedUpload(b.fileName));
});
