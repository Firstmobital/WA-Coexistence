"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useState } from "react";
import { CampaignProgress } from "@/components/progress";
import { JobStatusBadge, RsvpBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { Campaign } from "@/db/schema";
import type { CampaignCounts } from "@/lib/campaigns";
import type { CapStatus } from "@/lib/queue";
import { formatDateTime } from "@/lib/utils";

type Job = {
  id: number;
  status: string;
  phoneE164: string;
  guestName: string;
  rsvp: string;
  attempts: number;
  errorCode: number | null;
  errorKind: string | null;
  errorMessage: string | null;
  errorLabel: string | null;
  nextAttemptAt: string;
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  dryRun: boolean;
  rendered: { renderedBody?: string } | null;
};

export default function CampaignDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [data, setData] = useState<{ campaign: Campaign; counts: CampaignCounts | null; cap: CapStatus } | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);

  const load = useCallback(async () => {
    const [c, j] = await Promise.all([
      fetch(`/api/campaigns/${id}`, { cache: "no-store" }),
      fetch(`/api/campaigns/${id}/jobs${statusFilter ? `?status=${statusFilter}` : ""}`, { cache: "no-store" }),
    ]);
    if (c.ok) setData(await c.json());
    if (j.ok) setJobs(await j.json());
  }, [id, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll while running.
  useEffect(() => {
    if (data?.campaign.status !== "running") return;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [data?.campaign.status, load]);

  async function post(path: string, body?: unknown, confirmText?: string) {
    if (confirmText && !confirm(confirmText)) return;
    setBusy(path);
    setMsg(null);
    const r = await fetch(`/api/campaigns/${id}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    const j = (await r.json().catch(() => ({}))) as { error?: string; created?: number; skipped?: number; requeued?: number; dryRun?: boolean };
    setBusy(null);
    if (!r.ok) setMsg({ kind: "err", text: j.error ?? "Failed" });
    else if (j.created !== undefined)
      setMsg({ kind: "ok", text: `Queued ${j.created} messages${j.skipped ? ` (${j.skipped} skipped by filters)` : ""}${j.dryRun ? " in DRY-RUN mode" : ""}.` });
    else if (j.requeued !== undefined) setMsg({ kind: "ok", text: `Requeued ${j.requeued} jobs.` });
    void load();
  }

  async function remove() {
    if (!confirm("Delete this campaign and its message history?")) return;
    const r = await fetch(`/api/campaigns/${id}`, { method: "DELETE" });
    if (r.ok) router.push("/campaigns");
    else setMsg({ kind: "err", text: ((await r.json()) as { error?: string }).error ?? "Failed" });
  }

  if (!data) return <p className="text-muted-foreground">Loading…</p>;
  const { campaign: c, counts, cap } = data;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href="/campaigns" className="text-sm text-muted-foreground underline">
            Campaigns
          </Link>
          <h1 className="text-2xl font-semibold">
            {c.name}{" "}
            <Badge variant={c.status === "running" ? "info" : c.status === "completed" ? "success" : c.status === "paused" ? "warning" : "secondary"}>
              {c.status}
            </Badge>{" "}
            {c.dryRun ? <Badge variant="warning">dry-run</Badge> : null}
          </h1>
          {c.pausedReason ? <p className="text-sm text-amber-600">{c.pausedReason}</p> : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {c.status === "draft" ? (
            <Button onClick={() => post("/launch", undefined, "Launch this campaign now? Messages start sending immediately.")} disabled={!!busy}>
              {busy === "/launch" ? "Launching…" : "Launch"}
            </Button>
          ) : null}
          {c.status === "running" ? (
            <Button variant="outline" onClick={() => post("/control", { action: "pause" })} disabled={!!busy}>
              Pause
            </Button>
          ) : null}
          {c.status === "paused" ? (
            <Button onClick={() => post("/control", { action: "resume" })} disabled={!!busy}>
              Resume
            </Button>
          ) : null}
          {c.status === "running" || c.status === "paused" ? (
            <Button variant="destructive" onClick={() => post("/control", { action: "cancel" }, "Cancel? All still-queued messages will be dropped.")} disabled={!!busy}>
              Cancel
            </Button>
          ) : null}
          {c.status !== "running" ? (
            <Button variant="ghost" onClick={remove}>
              Delete
            </Button>
          ) : null}
        </div>
      </div>

      {msg ? <p className={`text-sm ${msg.kind === "ok" ? "text-green-700 dark:text-green-400" : "text-destructive"}`}>{msg.text}</p> : null}

      {c.status !== "draft" ? (
        <Card>
          <CardContent className="space-y-3 pt-5">
            <CampaignProgress counts={counts} />
            <p className="text-xs text-muted-foreground">
              Daily cap: {cap.used + cap.inFlight}/{cap.cap} unique recipients in the last 24h.
              {cap.remaining === 0 && cap.nextSlotAt ? ` Cap reached: sending resumes around ${formatDateTime(cap.nextSlotAt)}.` : ""}
              {" "}Launched {formatDateTime(c.launchedAt)}
              {c.completedAt ? ` · finished ${formatDateTime(c.completedAt)}` : ""}
            </p>
            {counts?.failed ? (
              <Button
                size="sm"
                variant="outline"
                disabled={!!busy}
                onClick={() =>
                  post(
                    "/requeue",
                    {},
                    "Requeue failed jobs whose cause may now be fixed (server errors, template/payment/auth problems, missing data)? Per-user-limit (131049), not-on-WhatsApp and interrupted sends are never requeued.",
                  )
                }
              >
                Requeue fixable failures
              </Button>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Ready to launch</CardTitle>
            <CardDescription>
              Launching creates one message per guest and starts sending right away (about 8 per second, within your daily cap).
              Dry-run mode in Settings is applied at launch.
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Messages</CardTitle>
          <div className="w-44">
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All statuses</option>
              {["queued", "sending", "sent", "delivered", "read", "failed", "cancelled"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
          </div>
        </CardHeader>
        <Table>
          <THead>
            <TR>
              <TH>Guest</TH>
              <TH>Status</TH>
              <TH>Details</TH>
              <TH>RSVP</TH>
              <TH>Updated</TH>
            </TR>
          </THead>
          <TBody>
            {jobs.map((j) => (
              <Fragment key={j.id}>
                <TR className="cursor-pointer" onClick={() => setExpanded(expanded === j.id ? null : j.id)}>
                  <TD>
                    <div>{j.guestName}</div>
                    <div className="font-mono text-xs text-muted-foreground">{j.phoneE164}</div>
                  </TD>
                  <TD>
                    <JobStatusBadge status={j.status} />
                    {j.dryRun ? <span className="ml-1 text-xs text-amber-600">dry</span> : null}
                  </TD>
                  <TD className="max-w-md text-xs">
                    {j.status === "failed" ? (
                      <>
                        <div className={j.errorCode === 131049 ? "font-medium text-amber-700" : "text-destructive"}>
                          {j.errorCode ? `#${j.errorCode} ` : ""}
                          {j.errorLabel}
                        </div>
                        <div className="truncate text-muted-foreground">{j.errorMessage}</div>
                      </>
                    ) : j.status === "queued" && j.attempts > 0 ? (
                      <span className="text-muted-foreground">
                        retry {j.attempts} at {formatDateTime(j.nextAttemptAt)} · {j.errorMessage}
                      </span>
                    ) : null}
                  </TD>
                  <TD>
                    <RsvpBadge status={j.rsvp} />
                  </TD>
                  <TD className="text-xs text-muted-foreground">{formatDateTime(j.readAt ?? j.deliveredAt ?? j.sentAt)}</TD>
                </TR>
                {expanded === j.id && j.rendered?.renderedBody ? (
                  <TR>
                    <TD colSpan={5}>
                      <pre className="whitespace-pre-wrap rounded bg-muted p-3 text-xs">{j.rendered.renderedBody}</pre>
                    </TD>
                  </TR>
                ) : null}
              </Fragment>
            ))}
            {jobs.length === 0 ? (
              <TR>
                <TD colSpan={5} className="py-6 text-center text-muted-foreground">
                  {c.status === "draft" ? "Not launched yet." : "No messages with this status."}
                </TD>
              </TR>
            ) : null}
          </TBody>
        </Table>
      </Card>
    </div>
  );
}
