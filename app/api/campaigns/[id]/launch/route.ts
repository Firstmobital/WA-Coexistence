import { after, NextResponse } from "next/server";
import { adminRoute, HttpError } from "@/lib/api";
import { launchCampaign } from "@/lib/campaigns";
import { kickWorker } from "@/lib/kick";

type Ctx = { params: Promise<{ id: string }> };

export const POST = adminRoute<Ctx>(async (_req, { params }) => {
  const { id } = await params;
  try {
    const res = await launchCampaign(id);
    after(() => kickWorker(0)); // start sending now instead of waiting for the next cron tick
    return NextResponse.json(res);
  } catch (e) {
    throw new HttpError(400, (e as Error).message);
  }
});
