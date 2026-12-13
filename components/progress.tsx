import type { CampaignCounts } from "@/lib/campaigns";

/** Stacked progress bar: read / delivered / sent / failed / remaining. */
export function CampaignProgress({ counts }: { counts: CampaignCounts | null }) {
  const c = counts ?? { total: 0, queued: 0, sending: 0, sent: 0, delivered: 0, read: 0, failed: 0, cancelled: 0 };
  const total = c.total || 1;
  const seg = (n: number, cls: string, label: string) =>
    n > 0 ? <div key={label} className={cls} style={{ width: `${(n / total) * 100}%` }} title={`${label}: ${n}`} /> : null;
  const done = c.sent + c.delivered + c.read + c.failed + c.cancelled;
  return (
    <div className="space-y-1">
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted">
        {seg(c.read, "bg-green-700", "read")}
        {seg(c.delivered, "bg-green-500", "delivered")}
        {seg(c.sent, "bg-sky-500", "sent")}
        {seg(c.sending, "bg-sky-300", "sending")}
        {seg(c.failed, "bg-red-500", "failed")}
        {seg(c.cancelled, "bg-gray-400", "cancelled")}
      </div>
      <div className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
        <span>{Math.round((done / total) * 100)}% processed</span>
        <span>queued {c.queued}</span>
        <span>sent {c.sent}</span>
        <span>delivered {c.delivered}</span>
        <span>read {c.read}</span>
        <span className={c.failed ? "text-red-600" : ""}>failed {c.failed}</span>
        {c.cancelled ? <span>cancelled {c.cancelled}</span> : null}
      </div>
    </div>
  );
}
