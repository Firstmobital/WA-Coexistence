import { after, NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, parseJson } from "@/lib/api";
import { requeueFailed } from "@/lib/campaigns";
import { kickWorker } from "@/lib/kick";
import { REQUEUEABLE_KINDS } from "@/lib/whatsapp/errors";

type Ctx = { params: Promise<{ id: string }> };
const Body = z.object({ kinds: z.array(z.string()).optional() });

export const POST = adminRoute<Ctx>(async (req, { params }) => {
  const { id } = await params;
  const { kinds } = await parseJson(req, Body);
  const allowed = (kinds ?? [...REQUEUEABLE_KINDS]).filter((k) => REQUEUEABLE_KINDS.has(k));
  const n = await requeueFailed(id, allowed);
  if (n) after(() => kickWorker(0));
  return NextResponse.json({ requeued: n });
});
