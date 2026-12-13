"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { Template } from "@/db/schema";
import { formatDateTime } from "@/lib/utils";

const STATUS: Record<string, BadgeProps["variant"]> = {
  APPROVED: "success",
  PENDING: "warning",
  IN_APPEAL: "warning",
  REJECTED: "danger",
  PAUSED: "danger",
  DISABLED: "danger",
  SUBMIT_FAILED: "danger",
  DRAFT: "secondary",
};

export function TemplatesTable({ initial }: { initial: Template[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function call(url: string, method = "POST", key = url) {
    setBusy(key);
    setMsg(null);
    const r = await fetch(url, { method });
    const j = (await r.json().catch(() => ({}))) as { error?: string; updated?: number; imported?: number };
    setBusy(null);
    if (!r.ok) setMsg(j.error ?? "Failed");
    else if (j.updated !== undefined) setMsg(`Synced: ${j.updated} updated, ${j.imported} imported from Meta.`);
    router.refresh();
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3">
        <Button variant="outline" size="sm" disabled={!!busy} onClick={() => call("/api/templates/sync")}>
          {busy === "/api/templates/sync" ? "Syncing…" : "Sync all from Meta"}
        </Button>
        {msg ? <span className="text-sm text-muted-foreground">{msg}</span> : null}
      </div>
      <Card>
        <Table>
          <THead>
            <TR>
              <TH>Name</TH>
              <TH>Language</TH>
              <TH>Header</TH>
              <TH>Category (requested → assigned)</TH>
              <TH>Status</TH>
              <TH>Updated</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {initial.map((t) => (
              <TR key={t.id}>
                <TD>
                  <div className="font-mono text-sm">{t.name}</div>
                  <div className="max-w-sm truncate text-xs text-muted-foreground">{t.bodyText}</div>
                  {t.rejectedReason ? <div className="text-xs text-destructive">{t.rejectedReason}</div> : null}
                </TD>
                <TD>{t.language}</TD>
                <TD>{t.headerFormat === "NONE" ? "—" : t.headerFormat.toLowerCase()}</TD>
                <TD className="text-xs">
                  {t.categoryRequested} → <b>{t.category ?? "?"}</b>
                  {t.category && t.category !== t.categoryRequested ? (
                    <Badge variant="warning" className="ml-1">
                      changed by Meta
                    </Badge>
                  ) : null}
                </TD>
                <TD>
                  <Badge variant={STATUS[t.status] ?? "secondary"}>{t.status}</Badge>
                </TD>
                <TD className="text-xs text-muted-foreground">{formatDateTime(t.lastSyncedAt ?? t.updatedAt)}</TD>
                <TD className="whitespace-nowrap text-right">
                  <Button size="sm" variant="ghost" disabled={!!busy || !t.metaTemplateId} onClick={() => call(`/api/templates/${t.id}/refresh`)}>
                    {busy === `/api/templates/${t.id}/refresh` ? "…" : "Refresh"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!!busy}
                    onClick={() => confirm("Remove the local copy? (It stays on Meta.)") && call(`/api/templates/${t.id}`, "DELETE")}
                  >
                    Remove
                  </Button>
                </TD>
              </TR>
            ))}
            {initial.length === 0 ? (
              <TR>
                <TD colSpan={7} className="py-8 text-center text-muted-foreground">
                  No templates yet.
                </TD>
              </TR>
            ) : null}
          </TBody>
        </Table>
      </Card>
    </div>
  );
}
