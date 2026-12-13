import "server-only";
import { env } from "@/lib/env";
import { log } from "@/lib/log";

export const MAX_CHAIN_DEPTH = 30;

/**
 * Fire-and-forget call to /api/worker. Used right after launch, and by the worker to chain
 * itself while jobs remain (so sending continues between cron ticks, e.g. on Vercel Hobby).
 */
export async function kickWorker(depth = 0): Promise<void> {
  if (depth > MAX_CHAIN_DEPTH) return;
  const e = env();
  try {
    await fetch(new URL("/api/worker", e.NEXT_PUBLIC_APP_URL), {
      method: "POST",
      headers: { authorization: `Bearer ${e.CRON_SECRET}`, "x-chain-depth": String(depth) },
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    }).catch(() => undefined); // the worker keeps running after we stop waiting
  } catch (err) {
    log.warn("kickWorker failed", { error: (err as Error).message });
  }
}
