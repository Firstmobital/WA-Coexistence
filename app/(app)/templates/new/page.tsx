"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { MessagePreview } from "@/components/message-preview";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import type { TemplateButton } from "@/db/schema";
import { extractVariables, renderText, validateDraft, type HeaderFormat } from "@/lib/templates";

const LANGUAGES: Array<[string, string]> = [
  ["en", "English"],
  ["en_US", "English (US)"],
  ["en_GB", "English (UK)"],
  ["hi", "Hindi"],
  ["mr", "Marathi"],
  ["gu", "Gujarati"],
  ["pa", "Punjabi"],
  ["bn", "Bengali"],
  ["ta", "Tamil"],
  ["te", "Telugu"],
  ["kn", "Kannada"],
  ["ml", "Malayalam"],
  ["ur", "Urdu"],
];

const DEFAULT_BODY =
  "Dear {{guest_name}},\n\nWith great joy we invite you to the wedding of *{{couple_names}}* on {{wedding_date}} at {{venue}}.\n\nYour presence would mean the world to us. Kindly let us know if you can join.";

const ACCEPT: Record<Exclude<HeaderFormat, "NONE">, string> = {
  IMAGE: "image/jpeg,image/png",
  VIDEO: "video/mp4",
  DOCUMENT: "application/pdf",
};

export default function NewTemplatePage() {
  const router = useRouter();
  const [name, setName] = useState("wedding_invite_v1");
  const [language, setLanguage] = useState("en");
  const [category, setCategory] = useState("MARKETING");
  const [headerFormat, setHeaderFormat] = useState<HeaderFormat>("IMAGE");
  const [media, setMedia] = useState<{ handle: string; publicUrl: string; path: string; fileName: string } | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [bodyText, setBodyText] = useState(DEFAULT_BODY);
  const [examples, setExamples] = useState<Record<string, string>>({
    guest_name: "Priya",
    couple_names: "Aarav & Meera",
    wedding_date: "Saturday, 14 February 2027",
    venue: "The Leela Palace, Udaipur",
  });
  const [footer, setFooter] = useState("Tap a button below to RSVP");
  const [qrYes, setQrYes] = useState("Attending 🎉");
  const [qrNo, setQrNo] = useState("Can't make it");
  const [urlEnabled, setUrlEnabled] = useState(true);
  const [urlText, setUrlText] = useState("Venue on Maps");
  const [url, setUrl] = useState("https://maps.google.com/?q=The+Leela+Palace+Udaipur");
  const [urlExample, setUrlExample] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const vars = useMemo(() => extractVariables(bodyText), [bodyText]);
  const buttons: TemplateButton[] = useMemo(() => {
    const b: TemplateButton[] = [
      { type: "QUICK_REPLY", text: qrYes },
      { type: "QUICK_REPLY", text: qrNo },
    ];
    if (urlEnabled) b.push({ type: "URL", text: urlText, url, ...(urlExample ? { example: urlExample } : {}) });
    return b;
  }, [qrYes, qrNo, urlEnabled, urlText, url, urlExample]);

  const draft = {
    name,
    language,
    category,
    headerFormat,
    headerHandle: headerFormat === "NONE" ? null : (media?.handle ?? null),
    bodyText,
    bodyExamples: Object.fromEntries(vars.map((v) => [v, examples[v] ?? ""])),
    footerText: footer,
    buttons,
  };
  const issues = validateDraft(draft);
  const errors = issues.filter((i) => i.level === "error");

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || headerFormat === "NONE") return;
    setError(null);
    setMedia(null);
    try {
      setUploading("Preparing upload…");
      const s = await fetch("/api/media/sign", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: headerFormat, fileName: file.name, type: file.type, size: file.size }),
      });
      const sj = (await s.json()) as { path?: string; signedUrl?: string; error?: string };
      if (!s.ok || !sj.signedUrl) throw new Error(sj.error ?? "Could not start upload");

      setUploading("Uploading to storage…");
      const put = await fetch(sj.signedUrl, {
        method: "PUT",
        headers: { "content-type": file.type, "x-upsert": "false", "cache-control": "max-age=31536000" },
        body: file,
      });
      if (!put.ok) throw new Error(`Storage upload failed (${put.status})`);

      setUploading("Sending to Meta (Resumable Upload API)…");
      const f = await fetch("/api/media/finalize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: headerFormat, path: sj.path, fileName: file.name }),
      });
      const fj = (await f.json()) as { handle?: string; publicUrl?: string; path?: string; error?: string };
      if (!f.ok || !fj.handle) throw new Error(fj.error ?? "Meta upload failed");
      setMedia({ handle: fj.handle, publicUrl: fj.publicUrl!, path: fj.path!, fileName: file.name });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(null);
    }
  }

  async function submit() {
    setSubmitting(true);
    setError(null);
    const r = await fetch("/api/templates", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...draft,
        headerMediaUrl: media?.publicUrl ?? null,
        headerStoragePath: media?.path ?? null,
        headerFilename: media?.fileName ?? null,
      }),
    });
    setSubmitting(false);
    const j = (await r.json().catch(() => ({}))) as { error?: string; details?: unknown; graph?: { code?: number; details?: string; title?: string } };
    if (!r.ok) {
      setError([j.error, j.graph?.title, j.graph?.details, j.graph?.code ? `(Meta code ${j.graph.code})` : null].filter(Boolean).join(" · "));
      return;
    }
    router.push("/templates");
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">New template</h1>
        <Link className="text-sm underline" href="/templates">
          Back
        </Link>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Basics</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-3">
              <Field label="Name" hint="lowercase_with_underscores">
                <Input value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_"))} />
              </Field>
              <Field label="Language">
                <Select value={language} onChange={(e) => setLanguage(e.target.value)}>
                  {LANGUAGES.map(([code, label]) => (
                    <option key={code} value={code}>
                      {label} ({code})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Category" hint="Meta may re-categorise; the assigned category is shown after submission.">
                <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="MARKETING">MARKETING</option>
                  <option value="UTILITY">UTILITY</option>
                </Select>
              </Field>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Header (e-card)</CardTitle>
              <CardDescription>
                Image: JPEG/PNG ≤ 5 MB · Video: MP4 ≤ 16 MB · Document: PDF ≤ 100 MB. The same file is used at send time from
                your public storage bucket.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <Select
                value={headerFormat}
                onChange={(e) => {
                  setHeaderFormat(e.target.value as HeaderFormat);
                  setMedia(null);
                }}
              >
                <option value="IMAGE">Image</option>
                <option value="VIDEO">Video</option>
                <option value="DOCUMENT">Document (PDF)</option>
                <option value="NONE">No header</option>
              </Select>
              {headerFormat !== "NONE" ? (
                <>
                  <Input type="file" accept={ACCEPT[headerFormat]} onChange={onFile} disabled={!!uploading} />
                  {uploading ? <p className="text-sm text-muted-foreground">{uploading}</p> : null}
                  {media ? <p className="text-sm text-green-700 dark:text-green-400">✅ Uploaded {media.fileName}</p> : null}
                </>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Body</CardTitle>
              <CardDescription>
                Use named variables like <code>{"{{guest_name}}"}</code> (lowercase + underscores). *bold*, _italic_ work.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <Textarea rows={8} value={bodyText} onChange={(e) => setBodyText(e.target.value)} />
              <p className="text-xs text-muted-foreground">{bodyText.length}/1024</p>
              {vars.length ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  {vars.map((v) => (
                    <Field key={v} label={`Example for {{${v}}}`}>
                      <Input value={examples[v] ?? ""} onChange={(e) => setExamples((x) => ({ ...x, [v]: e.target.value }))} />
                    </Field>
                  ))}
                </div>
              ) : null}
              <Field label="Footer (optional, ≤ 60 chars)">
                <Input value={footer} maxLength={60} onChange={(e) => setFooter(e.target.value)} />
              </Field>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Buttons</CardTitle>
              <CardDescription>
                The first quick reply records <b>attending</b>, the second records <b>declined</b>.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Quick reply 1 (attending)">
                  <Input value={qrYes} maxLength={25} onChange={(e) => setQrYes(e.target.value)} />
                </Field>
                <Field label="Quick reply 2 (declined)">
                  <Input value={qrNo} maxLength={25} onChange={(e) => setQrNo(e.target.value)} />
                </Field>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={urlEnabled} onChange={(e) => setUrlEnabled(e.target.checked)} /> URL button
                (Google Maps / wedding website)
              </label>
              {urlEnabled ? (
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Label">
                    <Input value={urlText} maxLength={25} onChange={(e) => setUrlText(e.target.value)} />
                  </Field>
                  <Field label="URL" hint="Optional: end with {{1}} for a per-guest suffix">
                    <Input value={url} onChange={(e) => setUrl(e.target.value)} />
                  </Field>
                  {extractVariables(url).length ? (
                    <Field label="Example suffix">
                      <Input value={urlExample} onChange={(e) => setUrlExample(e.target.value)} />
                    </Field>
                  ) : null}
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4 lg:sticky lg:top-4 lg:self-start">
          <MessagePreview
            headerFormat={headerFormat}
            headerUrl={media?.publicUrl}
            body={renderText(bodyText, examples)}
            footer={footer}
            buttons={buttons}
          />
          {issues.length ? (
            <ul className="space-y-1 text-sm">
              {issues.map((i, k) => (
                <li key={k} className={i.level === "error" ? "text-destructive" : "text-amber-600"}>
                  {i.level === "error" ? "✖" : "⚠"} {i.message}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-green-700 dark:text-green-400">Looks good.</p>
          )}
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <Button className="w-full" disabled={errors.length > 0 || submitting || !!uploading} onClick={submit}>
            {submitting ? "Submitting to Meta…" : "Submit for review"}
          </Button>
        </div>
      </div>
    </div>
  );
}
