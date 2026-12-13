"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import type { Settings } from "@/db/schema";

export function SettingsForm({ initial, dryRunForced }: { initial: Settings; dryRunForced: boolean }) {
  const router = useRouter();
  const [s, setS] = useState({
    dailyCap: initial.dailyCap,
    dryRun: initial.dryRun,
    sendConcurrency: initial.sendConcurrency,
    workerBatchSize: initial.workerBatchSize,
    testPhone: initial.testPhone ?? "",
    followupHours: initial.followupHours,
    maxAttempts: initial.maxAttempts,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setMsg(null);
    const r = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...s, testPhone: s.testPhone.trim() || null }),
    });
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    setMsg(r.ok ? "Saved" : (j.error ?? "Failed"));
    if (r.ok) router.refresh();
  }

  const num = (k: keyof typeof s) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setS((p) => ({ ...p, [k]: Number(e.target.value) }));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Sending</CardTitle>
        <CardDescription>Applies to all campaigns.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={s.dryRun || dryRunForced}
            disabled={dryRunForced}
            onChange={(e) => setS((p) => ({ ...p, dryRun: e.target.checked }))}
          />
          <span>
            <b>Dry-run mode</b>: render and log messages without calling Meta. New campaigns take this setting when launched.
            {dryRunForced ? <span className="block text-amber-600">Forced on by the DRY_RUN env var.</span> : null}
          </span>
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Daily cap (unique recipients / rolling 24h)" hint="Set this to your Meta messaging limit (e.g. 250, 2000).">
            <Input type="number" min={1} value={s.dailyCap} onChange={num("dailyCap")} />
          </Field>
          <Field label="Your own WhatsApp number (for test sends)" hint="Must be a different number from the business number.">
            <Input value={s.testPhone} placeholder="+91 98xxx xxxxx" onChange={(e) => setS((p) => ({ ...p, testPhone: e.target.value }))} />
          </Field>
          <Field label="Parallel sends" hint="Kept far below the 20 msg/s coexistence limit.">
            <Input type="number" min={1} max={15} value={s.sendConcurrency} onChange={num("sendConcurrency")} />
          </Field>
          <Field label="Jobs per worker run">
            <Input type="number" min={1} max={500} value={s.workerBatchSize} onChange={num("workerBatchSize")} />
          </Field>
          <Field label="Needs follow-up after (hours undelivered)">
            <Input type="number" min={1} value={s.followupHours} onChange={num("followupHours")} />
          </Field>
          <Field label="Max attempts for retryable errors">
            <Input type="number" min={1} max={10} value={s.maxAttempts} onChange={num("maxAttempts")} />
          </Field>
        </div>
        <div className="flex items-center gap-3">
          <Button onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
          {msg ? <span className="text-sm text-muted-foreground">{msg}</span> : null}
        </div>
      </CardContent>
    </Card>
  );
}
