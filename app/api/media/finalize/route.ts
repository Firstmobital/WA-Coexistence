import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, HttpError, parseJson } from "@/lib/api";
import { env } from "@/lib/env";
import { downloadObject, MEDIA_RULES, publicUrl } from "@/lib/storage";
import { requireAccount } from "@/lib/whatsapp/account";
import { resumableUpload } from "@/lib/whatsapp/graph";

export const maxDuration = 60;

const Body = z.object({
  kind: z.enum(["IMAGE", "VIDEO", "DOCUMENT"]),
  path: z.string().regex(/^ecards\/[a-z0-9._-]+$/i),
  fileName: z.string().min(1).max(200),
});

/**
 * After the browser uploaded the e-card to Supabase Storage:
 *  - pull it server-side and push it to Meta via the Resumable Upload API -> header_handle (for template review)
 *  - return the public URL (used as header `link` at send time)
 */
export const POST = adminRoute(async (req) => {
  const b = await parseJson(req, Body);
  const { cfg } = await requireAccount();
  const obj = await downloadObject(b.path);
  const rule = MEDIA_RULES[b.kind];
  const type = (rule.types as readonly string[]).includes(obj.type) ? obj.type : rule.types[0];
  if (obj.data.byteLength > rule.maxBytes) throw new HttpError(400, "File too large for this header type");
  const { handle } = await resumableUpload(cfg, { appId: env().META_APP_ID, fileName: b.fileName, fileType: type, data: obj.data });
  return NextResponse.json({ handle, publicUrl: publicUrl(b.path), path: b.path, type });
});
