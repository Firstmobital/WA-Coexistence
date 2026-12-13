import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import Link from "next/link";
import { db, schema } from "@/db";
import { AutoRefresh } from "@/components/auto-refresh";
import { CampaignProgress } from "@/components/progress";
import { TagFilter } from "@/components/tag-filter";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { campaignCounts } from "@/lib/campaigns";
import { followUpList } from "@/lib/followup";
import { distinctTags } from "@/lib/guests";
import { capStatus, type AnyDB } from "@/lib/queue";
import { getSettings } from "@/lib/settings";
import { formatDateTime } from "@/lib/utils";
import { getLatestAccount } from "@/lib/whatsapp/account";

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ tag?: string }> }) {
  const { tag } = await searchParams;
  const settings = await getSettings();
  const tagCond = tag ? sql`${tag} = any(${schema.guests.tags})` : undefined;

  const [account, rsvpRows, campaigns, counts, cap, followUps, tags, replies] = await Promise.all([
    getLatestAccount(),
    db().select({ s: schema.guests.rsvpStatus, n: count() }).from(schema.guests).where(tagCond).groupBy(schema.guests.rsvpStatus),
    db()
      .select({ c: schema.campaigns, templateName: schema.templates.name })
      .from(schema.campaigns)
      .leftJoin(schema.templates, eq(schema.templates.id, schema.campaigns.templateId))
      .where(inArray(schema.campaigns.status, ["running", "paused", "completed", "cancelled"]))
      .orderBy(desc(schema.campaigns.launchedAt))
      .limit(6),
    campaignCounts(),
    capStatus(db() as unknown as AnyDB, settings.dailyCap),
    followUpList({ tag }),
    distinctTags(),
    db()
      .select({ m: schema.chatMessages, guestName: schema.guests.name })
      .from(schema.chatMessages)
      .leftJoin(schema.guests, eq(schema.guests.id, schema.chatMessages.guestId))
      .where(and(eq(schema.chatMessages.direction, "inbound")))
      .orderBy(desc(schema.chatMessages.sentAt))
      .limit(8),
  ]);

  const rsvp = { attending: 0, declined: 0, pending: 0 };
  for (const r of rsvpRows) rsvp[r.s] = Number(r.n);
  const totalGuests = rsvp.attending + rsvp.declined + rsvp.pending;
  const running = campaigns.some(({ c }) => c.status === "running");
  const followUpOpen = followUps.filter((f) => !f.manualEchoAt).length;

  return (
    <div className="space-y-6">
      <AutoRefresh active={running} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Dashboard</h1>
        <TagFilter tags={tags} value={tag ?? ""} />
      </div>

      {!account ? (
        <Card className="border-amber-300">
          <CardContent className="pt-5 text-sm">
            WhatsApp isn&apos;t connected yet. <Link className="underline" href="/connect">Connect your number</Link>.
          </CardContent>
        </Card>
      ) : account.state !== "connected" ? (
        <Card className="border-red-300">
          <CardContent className="pt-5 text-sm text-destructive">
            WhatsApp is {account.state}
            {account.disconnectionReason ? ` (${account.disconnectionReason})` : ""}. <Link className="underline" href="/connect">Reconnect</Link>.
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat title="Attending" value={rsvp.attending} sub={`of ${totalGuests} guests${tag ? ` tagged ${tag}` : ""}`} tone="green" />
        <Stat title="Can't make it" value={rsvp.declined} tone="red" />
        <Stat title="No response yet" value={rsvp.pending} />
        <Link href={`/follow-up${tag ? `?tag=${encodeURIComponent(tag)}` : ""}`}>
          <Stat title="Needs manual follow-up" value={followUpOpen} sub={`${followUps.length - followUpOpen} already sent by hand`} tone={followUpOpen ? "amber" : undefined} />
        </Link>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Campaigns</CardTitle>
            <CardDescription>
              Daily cap: {cap.used + cap.inFlight}/{cap.cap} unique recipients in the last 24h
              {cap.remaining === 0 && cap.nextSlotAt ? `, next slot ~${formatDateTime(cap.nextSlotAt)}` : ""}.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {campaigns.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No campaigns launched yet. <Link className="underline" href="/campaigns/new">Create one</Link>.
              </p>
            ) : null}
            {campaigns.map(({ c, templateName }) => (
              <Link key={c.id} href={`/campaigns/${c.id}`} className="block space-y-1">
                <div className="flex items-center justify-between text-sm">
                  <span>
                    <span className="font-medium">{c.name}</span> <span className="text-muted-foreground">· {templateName}</span>
                  </span>
                  <span className="flex gap-1">
                    {c.dryRun ? <Badge variant="warning">dry-run</Badge> : null}
                    <Badge variant={c.status === "running" ? "info" : c.status === "completed" ? "success" : c.status === "paused" ? "warning" : "secondary"}>
                      {c.status}
                    </Badge>
                  </span>
                </div>
                <CampaignProgress counts={counts[c.id] ?? null} />
              </Link>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Latest replies</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {replies.length === 0 ? <p className="text-muted-foreground">No replies yet.</p> : null}
            {replies.map(({ m, guestName }) => (
              <div key={m.id} className="border-b pb-2 last:border-0">
                <div className="flex justify-between gap-2">
                  <span className="font-medium">{guestName ?? m.peerPhone ?? "Unknown"}</span>
                  <span className="text-xs text-muted-foreground">{formatDateTime(m.sentAt)}</span>
                </div>
                <div className="text-muted-foreground">
                  {m.type === "button" ? "🔘 " : ""}
                  {m.text ?? `[${m.type}]`}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {account?.state === "connected" ? (
        <p className="text-xs text-muted-foreground">
          Reminder: open the WhatsApp Business app on your phone at least every 13 days, or Meta disconnects the API
          (PRIMARY_INACTIVITY). Connected {formatDateTime(account.onboardedAt)} · quality {account.qualityRating ?? "?"} · limit{" "}
          {account.messagingLimitTier ?? "?"}.
        </p>
      ) : null}
    </div>
  );
}

function Stat({ title, value, sub, tone }: { title: string; value: number; sub?: string; tone?: "green" | "red" | "amber" }) {
  const color = tone === "green" ? "text-green-700 dark:text-green-400" : tone === "red" ? "text-red-600" : tone === "amber" ? "text-amber-600" : "";
  return (
    <Card className="h-full">
      <CardContent className="pt-5">
        <div className="text-sm text-muted-foreground">{title}</div>
        <div className={`text-3xl font-semibold ${color}`}>{value}</div>
        {sub ? <div className="text-xs text-muted-foreground">{sub}</div> : null}
      </CardContent>
    </Card>
  );
}
