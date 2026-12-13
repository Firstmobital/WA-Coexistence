"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/utils";
import type { AccountStatus } from "@/lib/whatsapp/status";

export function SyncStatusCard({ status, onChanged }: { status: AccountStatus; onChanged: () => void }) {
  const a = status.account!;
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const windowOpen = a.syncWindowEndsAt ? new Date(a.syncWindowEndsAt).getTime() > Date.now() : false;

  async function retry(type: "smb_app_state_sync" | "history") {
    setBusy(type);
    setErr(null);
    const r = await fetch("/api/onboarding/sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type }),
    });
    const j = (await r.json().catch(() => ({}))) as { detail?: string; error?: string };
    if (!r.ok) setErr(j.detail ?? j.error ?? "Failed");
    setBusy(null);
    onChanged();
  }

  const historyLabel = a.history.declined
    ? "You chose not to share chat history (that's fine)"
    : a.history.requestId
      ? a.history.progress != null && a.history.progress >= 100
        ? "Complete"
        : `In progress${a.history.progress != null ? ` · ${a.history.progress}%` : ""}`
      : a.history.error
        ? "Failed to start"
        : "Not started";

  return (
    <Card>
      <CardHeader>
        <CardTitle>Coexistence sync</CardTitle>
        <CardDescription>
          Meta allows each sync once, within 24 hours of connecting.
          {a.syncWindowEndsAt ? ` Window ${windowOpen ? "closes" : "closed"} ${formatDateTime(a.syncWindowEndsAt)}.` : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <Row
          label="Contacts sync"
          value={
            a.contacts.requestId
              ? `Requested · ${a.contacts.count} contacts received`
              : a.contacts.error
                ? "Failed to start"
                : "Not started"
          }
          ok={!!a.contacts.requestId}
          error={a.contacts.requestId ? null : a.contacts.error}
          action={
            !a.contacts.requestId && windowOpen && status.connected ? (
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => retry("smb_app_state_sync")}>
                {busy === "smb_app_state_sync" ? "Starting…" : "Start contacts sync"}
              </Button>
            ) : null
          }
        />
        <Row
          label="Chat history sync"
          value={historyLabel}
          ok={!!a.history.requestId || a.history.declined}
          error={a.history.requestId ? null : a.history.error}
          action={
            !a.history.requestId && windowOpen && status.connected ? (
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => retry("history")}>
                {busy === "history" ? "Starting…" : "Start history sync"}
              </Button>
            ) : null
          }
        />
        {err ? <p className="text-destructive">{err}</p> : null}
      </CardContent>
    </Card>
  );
}

function Row(props: { label: string; value: string; ok: boolean; error: string | null; action: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 last:border-0">
      <div>
        <div className="font-medium">{props.label}</div>
        <div className="text-muted-foreground">
          <Badge variant={props.ok ? "success" : props.error ? "danger" : "secondary"} className="mr-2">
            {props.ok ? "OK" : props.error ? "Error" : "Pending"}
          </Badge>
          {props.value}
        </div>
        {props.error ? <div className="text-xs text-destructive">{props.error}</div> : null}
      </div>
      {props.action}
    </div>
  );
}
