"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { CsvParseResult } from "@/lib/csv";

type Preview = CsvParseResult & { existing: Record<string, string> };

export default function ImportPage() {
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [onExisting, setOnExisting] = useState<"skip" | "update">("skip");
  const [extraTags, setExtraTags] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setResult(null);
    setErr(null);
    const text = await file.text();
    setCsv(text);
    setBusy(true);
    const r = await fetch("/api/guests/import/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ csv: text }),
    });
    setBusy(false);
    if (!r.ok) return setErr(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Preview failed");
    setPreview((await r.json()) as Preview);
  }

  async function save() {
    if (!csv) return;
    setBusy(true);
    setErr(null);
    const r = await fetch("/api/guests/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ csv, onExisting, extraTags: extraTags.split(",").map((t) => t.trim()).filter(Boolean) }),
    });
    setBusy(false);
    const j = (await r.json().catch(() => ({}))) as { saved?: number; skippedExisting?: number; error?: string };
    if (!r.ok) return setErr(j.error ?? "Import failed");
    setResult(`Saved ${j.saved} guests${j.skippedExisting ? `, skipped ${j.skippedExisting} already in your list` : ""}.`);
    setPreview(null);
    setCsv(null);
  }

  const existingCount = preview ? preview.valid.filter((v) => preview.existing[v.phoneE164]).length : 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Import guests</h1>
        <Link href="/guests" className="text-sm underline">
          Back to guests
        </Link>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>1. Choose a CSV</CardTitle>
          <CardDescription>
            Required columns: <code>name</code>, <code>phone</code>. Optional: <code>side</code>, <code>group</code>,{" "}
            <code>tags</code> (separate with ; or |). Any other column becomes a custom field you can use in templates (e.g.{" "}
            <code>table</code> → <code>custom.table</code>). Numbers without a country code are treated as Indian (+91).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Input type="file" accept=".csv,text/csv" onChange={onFile} />
          {busy ? <p className="text-sm text-muted-foreground">Working…</p> : null}
          {err ? <p className="text-sm text-destructive">{err}</p> : null}
          {result ? (
            <p className="text-sm text-green-700 dark:text-green-400">
              {result} <Link href="/guests" className="underline">View guests</Link>
            </p>
          ) : null}
        </CardContent>
      </Card>

      {preview ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>2. Preview: {fileName}</CardTitle>
              <CardDescription>
                <Badge variant="success">{preview.valid.length} valid</Badge>{" "}
                <Badge variant="danger">{preview.rejected.length} rejected</Badge>{" "}
                <Badge variant="warning">{preview.duplicatesInFile.length} duplicates in file</Badge>{" "}
                <Badge variant="info">{existingCount} already in your list</Badge>
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Detected columns: name → <b>{preview.mapped.name ?? "?"}</b>, phone → <b>{preview.mapped.phone ?? "?"}</b>
                {preview.mapped.side ? <>, side → <b>{preview.mapped.side}</b></> : null}
                {preview.mapped.group ? <>, group → <b>{preview.mapped.group}</b></> : null}
                {preview.mapped.tags ? <>, tags → <b>{preview.mapped.tags}</b></> : null}
                {preview.customColumns.length ? <>; custom: {preview.customColumns.join(", ")}</> : null}
              </p>
              <div className="max-h-96 overflow-auto rounded border">
                <Table>
                  <THead>
                    <TR>
                      <TH>Line</TH>
                      <TH>Name</TH>
                      <TH>Phone (E.164)</TH>
                      <TH>Side / group</TH>
                      <TH>Tags</TH>
                      <TH>Custom</TH>
                      <TH />
                    </TR>
                  </THead>
                  <TBody>
                    {preview.valid.map((v) => (
                      <TR key={v.line}>
                        <TD className="text-xs text-muted-foreground">{v.line}</TD>
                        <TD>{v.name}</TD>
                        <TD className="font-mono text-xs">{v.phoneE164}</TD>
                        <TD className="text-xs">{[v.side, v.groupName].filter(Boolean).join(" · ")}</TD>
                        <TD className="text-xs">{v.tags.join(", ")}</TD>
                        <TD className="text-xs">
                          {Object.entries(v.custom)
                            .map(([k, val]) => `${k}=${val}`)
                            .join("; ")}
                        </TD>
                        <TD>{preview.existing[v.phoneE164] ? <Badge variant="info">exists</Badge> : null}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Guests already in your list">
                  <Select value={onExisting} onChange={(e) => setOnExisting(e.target.value as "skip" | "update")}>
                    <option value="skip">Skip them</option>
                    <option value="update">Update them (merge tags and custom fields)</option>
                  </Select>
                </Field>
                <Field label="Add tags to everyone in this file" hint="Comma separated, e.g. mehendi, bride-side">
                  <Input value={extraTags} onChange={(e) => setExtraTags(e.target.value)} />
                </Field>
              </div>
              <Button onClick={save} disabled={busy || preview.valid.length === 0}>
                Save {preview.valid.length} guests
              </Button>
            </CardContent>
          </Card>

          {preview.rejected.length || preview.duplicatesInFile.length ? (
            <Card>
              <CardHeader>
                <CardTitle>Rejected rows</CardTitle>
                <CardDescription>These will not be imported. Fix them in your spreadsheet and re-import.</CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <THead>
                    <TR>
                      <TH>Line</TH>
                      <TH>Reason</TH>
                      <TH>Row</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {preview.rejected.map((r, i) => (
                      <TR key={`r${i}`}>
                        <TD>{r.line}</TD>
                        <TD className="text-destructive">{r.reason}</TD>
                        <TD className="font-mono text-xs">{Object.values(r.raw).join(", ")}</TD>
                      </TR>
                    ))}
                    {preview.duplicatesInFile.map((d, i) => (
                      <TR key={`d${i}`}>
                        <TD>{d.line}</TD>
                        <TD className="text-amber-600">duplicate of line {d.firstLine}</TD>
                        <TD className="font-mono text-xs">{d.phoneE164}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </CardContent>
            </Card>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
