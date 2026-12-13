import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, HttpError, parseJson } from "@/lib/api";
import { completeOnboarding } from "@/lib/whatsapp/account";
import { extractAssets, SessionInfoSchema } from "@/lib/whatsapp/session-info";

export const maxDuration = 60;

const Body = z.object({
  code: z.string().min(10),
  sessionInfo: z.unknown().optional(),
});

export const POST = adminRoute(async (req) => {
  const { code, sessionInfo } = await parseJson(req, Body);
  let assets = { wabaId: null, phoneNumberId: null, businessId: null, isOnBizApp: null, event: "UNKNOWN" } as ReturnType<
    typeof extractAssets
  >;
  if (sessionInfo !== undefined) {
    const parsed = SessionInfoSchema.safeParse(sessionInfo);
    if (!parsed.success) throw new HttpError(400, "Unrecognised session-info payload", parsed.error.issues);
    if (parsed.data.event === "CANCEL" || parsed.data.event === "ERROR") {
      throw new HttpError(400, `Embedded Signup did not finish (${parsed.data.event})`, parsed.data.data);
    }
    assets = extractAssets(parsed.data);
  }
  const result = await completeOnboarding(code, assets, sessionInfo ?? null);
  return NextResponse.json(result);
});
