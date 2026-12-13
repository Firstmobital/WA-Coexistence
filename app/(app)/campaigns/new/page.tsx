"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { MessagePreview } from "@/components/message-preview";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import type { AudienceSpec, CampaignMapping, Template, VariableSource } from "@/db/schema";
import { BUILTIN_FIELDS, extractVariables } from "@/lib/templates";

type GuestLite = { id: string; name: string; phoneE164: string; tags: string[]; side: string | null; rsvpStatus: string; custom: Record<string, string> };

function guessSource(v: string, example: string | undefined): VariableSource {
  const k = v.toLowerCase();
  if (["guest_name", "name", "full_name", "guest"].includes(k)) return { type: "field", field: "name" };
  if (["first_name", "firstname"].includes(k)) return { type: "field", field: "first_name" };
  if (k === "side") return { type: "field", field: "side" };
  if (k === "group" || k === "family") return { type: "field", field: "group" };
  return { type: "text", value: example ?? "" };
}

export default function NewCampaignPage() {
  const router = useRouter();
  const [templates, setTemplates] = useState<Template[]>([]);
  const [guests, setGuests] = useState<GuestLite[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [sides, setSides] = useState<string[]>([]);

  const [name, setName] = useState("Wedding invites");
  const [templateId, setTemplateId] = useState("");
  const [body, setBody] = useState<Record<string, VariableSource>>({});
  const [urlButton, setUrlButton] = useState<VariableSource | undefined>();
  const [headerMediaUrl, setHeaderMediaUrl] = useState("");
  const [audKind, setAudKind] = useState<"all" | "filter" | "ids">("all");
  const [filter, setFilter] = useState({ tag: "", side: "", rsvp: "" });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [pickSearch, setPickSearch] = useState("");
  const [skipAlreadyInvited, setSkipAlreadyInvited] = useState(true);
  const [skipResponded, setSkipResponded] = useState(true);
  const [sampleGuestId, setSampleGuestId] = useState("");
  const [preview, setPreview] = useState<{
    renderedBody: string;
    audienceCount: number;
    missingCount: number;
    missingExamples: string[];
    problems: string[];
    sampleGuest: { id: string; name: string } | null;
  } | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const [t, g] = await Promise.all([fetch("/api/templates").then((r) => r.json()), fetch("/api/guests").then((r) => r.json())]);
      const approved = (t as Template[]).filter((x) => x.status === "APPROVED");
      setTemplates(approved);
      if (approved[0]) setTemplateId(approved[0].id);
      setGuests(g.guests);
      setTags(g.tags);
      setSides(g.sides);
    })();
  }, []);

  const template = templates.find((t) => t.id === templateId);
  const vars = useMemo(() => (template ? extractVariables(template.bodyText) : []), [template]);
  const urlVarButton = template?.buttons.find((b) => b.type === "URL" && extractVariables(b.url).length > 0);
  const customKeys = useMemo(() => Array.from(new Set(guests.flatMap((g) => Object.keys(g.custom ?? {})))).sort(), [guests]);

  // Reset mapping when the template changes.
  useEffect(() => {
    if (!template) return;
    setBody(Object.fromEntries(vars.map((v) => [v, guessSource(v, template.bodyExamples[v])])));
    setUrlButton(urlVarButton ? { type: "text", value: (urlVarButton.type === "URL" && urlVarButton.example) || "" } : undefined);
    setHeaderMediaUrl("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templateId]);

  const audience: AudienceSpec = useMemo(() => {
    if (audKind === "all") return { kind: "all" };
    if (audKind === "ids") return { kind: "ids", ids: [...picked] };
    return {
      kind: "filter",
      ...(filter.tag ? { tag: filter.tag } : {}),
      ...(filter.side ? { side: filter.side } : {}),
      ...(filter.rsvp ? { rsvp: filter.rsvp } : {}),
    };
  }, [audKind, picked, filter]);

  const mapping: CampaignMapping = useMemo(
    () => ({ body, ...(urlButton ? { urlButton } : {}), ...(headerMediaUrl ? { headerMediaUrl } : {}) }),
    [body, urlButton, headerMediaUrl],
  );

  // Live preview (debounced).
  useEffect(() => {
    if (!templateId) return;
    const t = setTimeout(async () => {
      const r = await fetch("/api/campaigns/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ templateId, mapping, audience, ...(sampleGuestId ? { guestId: sampleGuestId } : {}) }),
      });
      if (r.ok) setPreview(await r.json());
    }, 350);
    return () => clearTimeout(t);
  }, [templateId, mapping, audience, sampleGuestId]);

  async function sendTest() {
    setBusy("test");
    setMsg(null);
    const r = await fetch("/api/campaigns/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ templateId, mapping, ...(sampleGuestId || preview?.sampleGuest ? { guestId: sampleGuestId || preview?.sampleGuest?.id } : {}) }),
    });
    const j = (await r.json().catch(() => ({}))) as { error?: string; to?: string; graph?: { code?: number; details?: string } };
    setBusy(null);
    setMsg(
      r.ok
        ? { kind: "ok", text: `Test sent to ${j.to}. Check your phone.` }
        : { kind: "err", text: [j.error, j.graph?.details, j.graph?.code ? `(code ${j.graph.code})` : ""].filter(Boolean).join(" ") },
    );
  }

  async function save() {
    setBusy("save");
    setMsg(null);
    const r = await fetch("/api/campaigns", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, templateId, mapping, audience, options: { skipAlreadyInvited, skipResponded } }),
    });
    const j = (await r.json().catch(() => ({}))) as { id?: string; error?: string };
    setBusy(null);
    if (!r.ok || !j.id) return setMsg({ kind: "err", text: j.error ?? "Failed" });
    router.push(`/campaigns/${j.id}`);
  }

  const fieldOptions = [...BUILTIN_FIELDS, ...customKeys.map((k) => `custom.${k}`)];
  const filteredPick = guests.filter(
    (g) => !pickSearch || g.name.toLowerCase().includes(pickSearch.toLowerCase()) || g.phoneE164.includes(pickSearch),
  );

  if (templates.length === 0) {
    return (
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold">New campaign</h1>
        <p className="text-muted-foreground">You need an APPROVED template first. Create one under Templates and wait for Meta&apos;s approval.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">New campaign</h1>
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>1. Template</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <Field label="Campaign name">
                <Input value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label="Approved template">
                <Select value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.language}) · {t.category}
                    </option>
                  ))}
                </Select>
              </Field>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>2. Variables</CardTitle>
              <CardDescription>Map each variable to a guest field, or type fixed text used for everyone.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {vars.length === 0 ? <p className="text-sm text-muted-foreground">This template has no variables.</p> : null}
              {vars.map((v) => (
                <SourcePicker
                  key={v}
                  label={`{{${v}}}`}
                  value={body[v]}
                  fields={fieldOptions}
                  onChange={(s) => setBody((b) => ({ ...b, [v]: s }))}
                />
              ))}
              {urlVarButton ? (
                <SourcePicker label={`URL button "${urlVarButton.text}" suffix`} value={urlButton} fields={fieldOptions} onChange={setUrlButton} />
              ) : null}
              {template && template.headerFormat !== "NONE" ? (
                <Field
                  label="Header media URL (optional override)"
                  hint={template.headerMediaUrl ? "Leave empty to use the e-card uploaded with the template." : "Required: this template has no stored media URL."}
                >
                  <Input value={headerMediaUrl} placeholder={template.headerMediaUrl ?? "https://…"} onChange={(e) => setHeaderMediaUrl(e.target.value)} />
                </Field>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>3. Guests</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-4 text-sm">
                {(["all", "filter", "ids"] as const).map((k) => (
                  <label key={k} className="flex items-center gap-2">
                    <input type="radio" checked={audKind === k} onChange={() => setAudKind(k)} />
                    {k === "all" ? "All guests" : k === "filter" ? "Filtered" : "Hand-picked"}
                  </label>
                ))}
              </div>
              {audKind === "filter" ? (
                <div className="grid gap-2 sm:grid-cols-3">
                  <Select value={filter.tag} onChange={(e) => setFilter((f) => ({ ...f, tag: e.target.value }))}>
                    <option value="">Any tag</option>
                    {tags.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </Select>
                  <Select value={filter.side} onChange={(e) => setFilter((f) => ({ ...f, side: e.target.value }))}>
                    <option value="">Any side</option>
                    {sides.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </Select>
                  <Select value={filter.rsvp} onChange={(e) => setFilter((f) => ({ ...f, rsvp: e.target.value }))}>
                    <option value="">Any RSVP</option>
                    <option value="pending">No response</option>
                    <option value="attending">Attending</option>
                    <option value="declined">Declined</option>
                  </Select>
                </div>
              ) : null}
              {audKind === "ids" ? (
                <div className="space-y-2">
                  <div className="flex gap-2">
                    <Input placeholder="Search…" value={pickSearch} onChange={(e) => setPickSearch(e.target.value)} />
                    <Button variant="outline" size="sm" onClick={() => setPicked(new Set(filteredPick.map((g) => g.id)))}>
                      Select shown
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => setPicked(new Set())}>
                      Clear
                    </Button>
                  </div>
                  <div className="max-h-72 overflow-auto rounded border text-sm">
                    {filteredPick.map((g) => (
                      <label key={g.id} className="flex items-center gap-2 border-b px-3 py-1.5 last:border-0">
                        <input
                          type="checkbox"
                          checked={picked.has(g.id)}
                          onChange={(e) =>
                            setPicked((p) => {
                              const n = new Set(p);
                              if (e.target.checked) n.add(g.id);
                              else n.delete(g.id);
                              return n;
                            })
                          }
                        />
                        <span className="flex-1">{g.name}</span>
                        <span className="font-mono text-xs text-muted-foreground">{g.phoneE164}</span>
                      </label>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">{picked.size} selected</p>
                </div>
              ) : null}
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={skipAlreadyInvited} onChange={(e) => setSkipAlreadyInvited(e.target.checked)} />
                Skip guests already messaged in another campaign
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={skipResponded} onChange={(e) => setSkipResponded(e.target.checked)} />
                Skip guests who already RSVP&apos;d
              </label>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <Field label="Preview as guest">
            <Select value={sampleGuestId} onChange={(e) => setSampleGuestId(e.target.value)}>
              <option value="">{preview?.sampleGuest ? `First in audience (${preview.sampleGuest.name})` : "Sample guest"}</option>
              {guests.slice(0, 500).map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </Select>
          </Field>
          {template ? (
            <MessagePreview
              headerFormat={template.headerFormat}
              headerUrl={headerMediaUrl || template.headerMediaUrl}
              body={preview?.renderedBody ?? template.bodyText}
              footer={template.footerText}
              buttons={template.buttons}
            />
          ) : null}
          {preview ? (
            <div className="space-y-1 text-sm">
              <p>
                Audience before skip-filters: <b>{preview.audienceCount}</b> guests
              </p>
              {preview.missingCount ? (
                <p className="text-amber-600">
                  ⚠ {preview.missingCount} guests have an empty variable and will fail (e.g. {preview.missingExamples.join(", ")}).
                </p>
              ) : null}
              {preview.problems.map((p) => (
                <p key={p} className="text-destructive">
                  ✖ {p}
                </p>
              ))}
            </div>
          ) : null}
          {msg ? <p className={`text-sm ${msg.kind === "ok" ? "text-green-700 dark:text-green-400" : "text-destructive"}`}>{msg.text}</p> : null}
          <Button variant="outline" className="w-full" onClick={sendTest} disabled={!!busy || !!preview?.problems.length}>
            {busy === "test" ? "Sending…" : "Send real test to my number"}
          </Button>
          <Button className="w-full" onClick={save} disabled={!!busy || !!preview?.problems.length || (audKind === "ids" && picked.size === 0)}>
            {busy === "save" ? "Saving…" : "Save campaign (launch on next screen)"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function SourcePicker(props: { label: string; value: VariableSource | undefined; fields: string[]; onChange: (s: VariableSource) => void }) {
  const v = props.value ?? { type: "text", value: "" };
  return (
    <div className="grid items-end gap-2 sm:grid-cols-[180px_160px_1fr]">
      <div className="pb-2 font-mono text-sm">{props.label}</div>
      <Select
        value={v.type === "field" ? `field:${v.field}` : "text"}
        onChange={(e) => {
          const val = e.target.value;
          props.onChange(val === "text" ? { type: "text", value: "" } : { type: "field", field: val.slice(6) });
        }}
      >
        <option value="text">Fixed text</option>
        {props.fields.map((f) => (
          <option key={f} value={`field:${f}`}>
            Guest: {f}
          </option>
        ))}
      </Select>
      {v.type === "text" ? (
        <Input value={v.value} placeholder="Same for every guest" onChange={(e) => props.onChange({ type: "text", value: e.target.value })} />
      ) : (
        <div className="pb-2 text-xs text-muted-foreground">Taken from each guest&apos;s {v.field}</div>
      )}
    </div>
  );
}
