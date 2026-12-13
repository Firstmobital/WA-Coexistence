import { after, NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, HttpError, parseJson } from "@/lib/api";
import { controlCampaign } from "@/lib/campaigns";
import { kickWorker } from "@/lib/kick";

type Ctx = { params: Promise<{ id: string }> };
const Body = z.object({ action: z.enum(["pause", "resume", "cancel"]) });

export const POST = adminRoute<Ctx>(async (req, { params }) => {
  const { id } = await params;
  const { action } = await parseJson(req, Body);
  try {
    const c = await controlCampaign(id, action);
    if (action === "resume") after(() => kickWorker(0));
    return NextResponse.json(c);
  } catch (e) {
    throw new HttpError(400, (e as Error).message);
  }
});
