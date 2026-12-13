import { timingSafeEqual } from "node:crypto";
import { after, NextResponse } from "next/server";
import { env } from "@/lib/env";
import { kickWorker, MAX_CHAIN_DEPTH } from "@/lib/kick";
import { log } from "@/lib/log";
import { runWorker } from "@/lib/sender";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(req: Request): boolean {
  const expected = `Bearer ${env().CRON_SECRET}`;
  const got = req.headers.get("authorization") ?? "";
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const depth = Number(req.headers.get("x-chain-depth") ?? "0") || 0;
  try {
    // Leave headroom under maxDuration (60s) for the response and the chain kick.
    const result = await runWorker({ budgetMs: 50_000 });
    if (result.moreReady && depth < MAX_CHAIN_DEPTH) after(() => kickWorker(depth + 1));
    return NextResponse.json(result);
  } catch (e) {
    log.error("worker crashed", { error: (e as Error).message });
    return NextResponse.json({ error: "worker error" }, { status: 500 });
  }
}

// Vercel Cron sends GET with "Authorization: Bearer <CRON_SECRET>".
export const GET = handle;
export const POST = handle;
