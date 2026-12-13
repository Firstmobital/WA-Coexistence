/**
 * DB-backed job queue. Pure SQL via drizzle, no server-only imports, so it runs against
 * Postgres (postgres-js) in production and PGlite in unit tests.
 */
import { sql, type SQL } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyDB = PgDatabase<PgQueryResultHKT, any, any>;

/** postgres-js returns an array; PGlite/node-postgres return { rows }. */
export function rowsOf<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  const r = (res as { rows?: T[] } | null)?.rows;
  return Array.isArray(r) ? r : [];
}

async function q<T>(db: AnyDB, query: SQL): Promise<T[]> {
  return rowsOf<T>(await db.execute(query));
}

export type ClaimedJob = {
  id: number;
  campaign_id: string;
  guest_id: string;
  phone_e164: string;
  dry_run: boolean;
  attempts: number;
};

export type CapStatus = { cap: number; used: number; inFlight: number; remaining: number; nextSlotAt: Date | null };

const CLAIM_LOCK_KEY = 727_001; // arbitrary constant for pg_advisory_xact_lock

/**
 * Unique real recipients in the rolling 24h window + real jobs currently in flight.
 * Dry-run jobs never count toward the cap.
 */
export async function capStatus(db: AnyDB, cap: number): Promise<CapStatus> {
  const [row] = await q<{ used: number | string; in_flight: number | string; oldest: Date | string | null }>(
    db,
    sql`
      select
        (select count(distinct phone_e164) from wedding.message_jobs
           where dry_run = false and sent_at is not null and sent_at > now() - interval '24 hours') as used,
        (select count(*) from wedding.message_jobs where dry_run = false and status = 'sending') as in_flight,
        (select min(sent_at) from wedding.message_jobs
           where dry_run = false and sent_at is not null and sent_at > now() - interval '24 hours') as oldest
    `,
  );
  const used = Number(row?.used ?? 0);
  const inFlight = Number(row?.in_flight ?? 0);
  const oldest = row?.oldest ? new Date(row.oldest) : null;
  const remaining = Math.max(0, cap - used - inFlight);
  return {
    cap,
    used,
    inFlight,
    remaining,
    nextSlotAt: remaining === 0 && oldest ? new Date(oldest.getTime() + 24 * 3600 * 1000) : null,
  };
}

/**
 * Jobs stuck in `sending` (worker died mid-request) are NOT retried: we can't know whether
 * Meta accepted them, and the rule is never to double-send. They become failed/uncertain
 * and show up in the manual follow-up list.
 */
export async function recoverStaleJobs(db: AnyDB, staleAfterSeconds: number): Promise<number> {
  const rows = await q<{ id: number }>(
    db,
    sql`
      update wedding.message_jobs
         set status = 'failed',
             error_kind = 'uncertain',
             error_message = 'Send was interrupted; it may or may not have been delivered. Check the chat before resending.',
             failed_at = now(),
             locked_at = null,
             locked_by = null,
             updated_at = now()
       where status = 'sending'
         and wamid is null
         and locked_at < now() - make_interval(secs => ${staleAfterSeconds})
      returning id
    `,
  );
  return rows.length;
}

/**
 * Atomically claim up to `limit` due jobs from running campaigns.
 * - FOR UPDATE SKIP LOCKED: concurrent workers never claim the same row.
 * - A transaction-scoped advisory lock serialises the cap computation, so two workers
 *   can't both see "10 remaining" and send 20.
 * - Real (non-dry-run) jobs are limited by the rolling 24h cap; dry-run jobs are not.
 */
export async function claimJobs(
  db: AnyDB,
  opts: { limit: number; dailyCap: number; workerId: string },
): Promise<{ jobs: ClaimedJob[]; cap: CapStatus }> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${CLAIM_LOCK_KEY})`);
    const cap = await capStatus(tx as unknown as AnyDB, opts.dailyCap);
    const realLimit = Math.min(opts.limit, cap.remaining);

    const real =
      realLimit > 0
        ? await q<{ id: number }>(
            tx as unknown as AnyDB,
            sql`
              select j.id from wedding.message_jobs j
                join wedding.campaigns c on c.id = j.campaign_id
               where j.status = 'queued' and j.next_attempt_at <= now()
                 and c.status = 'running' and j.dry_run = false
               order by j.next_attempt_at, j.id
               limit ${realLimit}
               for update of j skip locked
            `,
          )
        : [];
    const dryLimit = opts.limit - real.length;
    const dry =
      dryLimit > 0
        ? await q<{ id: number }>(
            tx as unknown as AnyDB,
            sql`
              select j.id from wedding.message_jobs j
                join wedding.campaigns c on c.id = j.campaign_id
               where j.status = 'queued' and j.next_attempt_at <= now()
                 and c.status = 'running' and j.dry_run = true
               order by j.next_attempt_at, j.id
               limit ${dryLimit}
               for update of j skip locked
            `,
          )
        : [];

    const ids = [...real, ...dry].map((r) => Number(r.id));
    if (!ids.length) return { jobs: [], cap };

    const jobs = await q<ClaimedJob>(
      tx as unknown as AnyDB,
      sql`
        update wedding.message_jobs
           set status = 'sending', locked_at = now(), locked_by = ${opts.workerId},
               attempts = attempts + 1, updated_at = now()
         where id in (${sql.join(
           ids.map((id) => sql`${id}`),
           sql`, `,
         )})
        returning id, campaign_id, guest_id, phone_e164, dry_run, attempts
      `,
    );
    return { jobs: jobs.map((j) => ({ ...j, id: Number(j.id) })), cap };
  });
}

export async function markSent(db: AnyDB, jobId: number, wamid: string, rendered: unknown): Promise<void> {
  await db.execute(sql`
    update wedding.message_jobs
       set status = 'sent', wamid = ${wamid}, sent_at = now(), rendered = ${JSON.stringify(rendered)}::jsonb,
           locked_at = null, locked_by = null, error_code = null, error_title = null,
           error_message = null, error_kind = null, updated_at = now()
     where id = ${jobId} and status = 'sending'
  `);
}

export type JobError = { code: number | null; title: string | null; message: string; kind: string };

export async function markFailed(db: AnyDB, jobId: number, err: JobError, rendered?: unknown): Promise<void> {
  await db.execute(sql`
    update wedding.message_jobs
       set status = 'failed', error_code = ${err.code}, error_title = ${err.title},
           error_message = ${err.message}, error_kind = ${err.kind}, failed_at = now(),
           rendered = coalesce(${rendered === undefined ? null : JSON.stringify(rendered)}::jsonb, rendered),
           locked_at = null, locked_by = null, updated_at = now()
     where id = ${jobId} and status = 'sending'
  `);
}

export async function markRetry(db: AnyDB, jobId: number, delayMs: number, err: JobError): Promise<void> {
  await db.execute(sql`
    update wedding.message_jobs
       set status = 'queued', next_attempt_at = now() + make_interval(secs => ${delayMs / 1000}),
           error_code = ${err.code}, error_title = ${err.title}, error_message = ${err.message},
           error_kind = ${err.kind}, locked_at = null, locked_by = null, updated_at = now()
     where id = ${jobId} and status = 'sending'
  `);
}

/** Give a claimed job back untouched (e.g. its campaign was paused mid-batch). */
export async function releaseJob(db: AnyDB, jobId: number): Promise<void> {
  await db.execute(sql`
    update wedding.message_jobs
       set status = 'queued', attempts = greatest(attempts - 1, 0), locked_at = null, locked_by = null, updated_at = now()
     where id = ${jobId} and status = 'sending'
  `);
}

/** Running campaigns with nothing left queued or in flight become completed. */
export async function completeFinishedCampaigns(db: AnyDB): Promise<number> {
  const rows = await q<{ id: string }>(
    db,
    sql`
      update wedding.campaigns c
         set status = 'completed', completed_at = now(), updated_at = now()
       where c.status = 'running'
         and c.launched_at is not null
         and not exists (select 1 from wedding.message_jobs j where j.campaign_id = c.id and j.status in ('queued', 'sending'))
      returning id
    `,
  );
  return rows.length;
}

/** Are there jobs that could be claimed right now (ignoring the cap for dry-run)? */
export async function readyCount(db: AnyDB): Promise<{ real: number; dry: number }> {
  const [row] = await q<{ real: number | string; dry: number | string }>(
    db,
    sql`
      select
        count(*) filter (where j.dry_run = false) as real,
        count(*) filter (where j.dry_run = true) as dry
        from wedding.message_jobs j join wedding.campaigns c on c.id = j.campaign_id
       where j.status = 'queued' and j.next_attempt_at <= now() and c.status = 'running'
    `,
  );
  return { real: Number(row?.real ?? 0), dry: Number(row?.dry ?? 0) };
}

/* ------------------------------------------------------------------ statuses */

const RANK: Record<string, number> = { queued: 0, sending: 1, sent: 2, delivered: 3, read: 4 };

/**
 * Apply a Meta status webhook to a job, monotonically: sent → delivered → read never moves
 * backwards (webhooks can arrive out of order), and `failed` always wins.
 * Returns the job id if one matched.
 */
export async function applyStatus(
  db: AnyDB,
  s: { wamid: string; status: string; timestamp: Date; error?: JobError | null },
): Promise<number | null> {
  if (s.status === "failed") {
    const rows = await q<{ id: number }>(
      db,
      sql`
        update wedding.message_jobs
           set status = 'failed', failed_at = ${s.timestamp.toISOString()}::timestamptz,
               error_code = ${s.error?.code ?? null}, error_title = ${s.error?.title ?? null},
               error_message = ${s.error?.message ?? null}, error_kind = ${s.error?.kind ?? null},
               updated_at = now()
         where wamid = ${s.wamid}
        returning id
      `,
    );
    return rows[0] ? Number(rows[0].id) : null;
  }
  const rank = RANK[s.status];
  if (rank === undefined) return null;
  const ts = s.timestamp.toISOString();
  const isDelivered = s.status === "delivered" || s.status === "read";
  const isRead = s.status === "read";
  const rows = await q<{ id: number }>(
    db,
    sql`
      update wedding.message_jobs
         set status = case
               when status = 'failed' then status
               when (case status::text when 'queued' then 0 when 'sending' then 1 when 'sent' then 2
                                        when 'delivered' then 3 when 'read' then 4 else 0 end) < ${rank}
                 then ${s.status}::wedding.job_status
               else status end,
             sent_at = coalesce(sent_at, ${ts}::timestamptz),
             delivered_at = case when ${isDelivered} then coalesce(delivered_at, ${ts}::timestamptz) else delivered_at end,
             read_at = case when ${isRead} then coalesce(read_at, ${ts}::timestamptz) else read_at end,
             updated_at = now()
       where wamid = ${s.wamid}
      returning id
    `,
  );
  return rows[0] ? Number(rows[0].id) : null;
}
