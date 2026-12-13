import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { rowsOf } from "@/lib/queue";
import { getSettings } from "@/lib/settings";
import { describeJobError } from "@/lib/whatsapp/errors";

export type FollowUpRow = {
  jobId: number;
  guestId: string;
  guestName: string;
  phoneE164: string;
  tags: string[];
  campaignName: string;
  status: string;
  reason: string;
  errorCode: number | null;
  sentAt: string | null;
  failedAt: string | null;
  renderedBody: string | null;
  manualEchoAt: string | null;
};

/** Kinds where sending by hand from the phone is the right next step. */
const MANUAL_KINDS = [
  "per_user_marketing_limit",
  "not_on_whatsapp",
  "marketing_opt_out",
  "outside_window",
  "uncertain",
  "invalid_number",
  "account_restricted",
  "other",
];

/**
 * Latest real (non-dry-run) job per guest that either failed for a manual-fixable reason, or was
 * accepted by Meta but not delivered within `followupHours`. Guests who already RSVP'd are excluded.
 * `manualEchoAt` = you messaged them from the Business app afterwards (smb_message_echoes).
 */
export async function followUpList(opts: { tag?: string } = {}): Promise<FollowUpRow[]> {
  const { followupHours } = await getSettings();
  const res = await db().execute(sql`
    with latest as (
      select distinct on (j.guest_id) j.*
        from wedding.message_jobs j
       where j.dry_run = false and j.status not in ('cancelled', 'queued', 'sending')
       order by j.guest_id, j.created_at desc
    )
    select l.id as job_id, g.id as guest_id, g.name as guest_name, l.phone_e164, g.tags,
           c.name as campaign_name, l.status::text as status, l.error_code, l.error_kind,
           l.sent_at, l.failed_at, l.rendered->>'renderedBody' as rendered_body,
           (select max(m.sent_at) from wedding.chat_messages m
             where m.direction = 'echo' and m.guest_id = g.id
               and m.sent_at > coalesce(l.failed_at, l.sent_at)) as manual_echo_at
      from latest l
      join wedding.guests g on g.id = l.guest_id
      join wedding.campaigns c on c.id = l.campaign_id
     where g.rsvp_status = 'pending'
       and (
         (l.status = 'failed' and l.error_kind in (${sql.join(MANUAL_KINDS.map((k) => sql`${k}`), sql`, `)}))
         or (l.status = 'sent' and l.sent_at < now() - make_interval(hours => ${followupHours}))
       )
       ${opts.tag ? sql`and ${opts.tag} = any(g.tags)` : sql``}
     order by manual_echo_at nulls first, g.name
  `);
  type Raw = {
    job_id: number; guest_id: string; guest_name: string; phone_e164: string; tags: string[]; campaign_name: string;
    status: string; error_code: number | null; error_kind: string | null; sent_at: string | Date | null;
    failed_at: string | Date | null; rendered_body: string | null; manual_echo_at: string | Date | null;
  };
  const iso = (d: string | Date | null) => (d ? new Date(d).toISOString() : null);
  return rowsOf<Raw>(res).map((r) => ({
    jobId: Number(r.job_id),
    guestId: r.guest_id,
    guestName: r.guest_name,
    phoneE164: r.phone_e164,
    tags: r.tags ?? [],
    campaignName: r.campaign_name,
    status: r.status,
    reason:
      r.status === "failed"
        ? describeJobError(r.error_kind, r.error_code)
        : `Accepted by Meta but not delivered after ${followupHours}h (phone off, or not on WhatsApp).`,
    errorCode: r.error_code,
    sentAt: iso(r.sent_at),
    failedAt: iso(r.failed_at),
    renderedBody: r.rendered_body,
    manualEchoAt: iso(r.manual_echo_at),
  }));
}
