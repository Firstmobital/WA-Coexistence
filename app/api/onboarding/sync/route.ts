import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, HttpError, parseJson } from "@/lib/api";
import { getActiveAccount, startSync } from "@/lib/whatsapp/account";

const Body = z.object({ type: z.enum(["smb_app_state_sync", "history"]) });

/** Manual retry for a sync whose first attempt FAILED. Never re-sends a successful one. */
export const POST = adminRoute(async (req) => {
  const { type } = await parseJson(req, Body);
  const account = await getActiveAccount();
  if (!account) throw new HttpError(400, "Not connected");
  const result = await startSync(account.id, type);
  return NextResponse.json(result, { status: result.ok ? 200 : 409 });
});
