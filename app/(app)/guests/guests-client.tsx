"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { JobStatusBadge, RsvpBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";

type GuestRow = {
  id: string;
  name: string;
  phoneE164: string;
  side: string | null;
  groupName: string | null;
  tags: string[];
  custom: Record<string, string>;
  rsvpStatus: "pending" | "attending" | "declined";
  notes: string | null;
  lastStatus: string | null;
  lastErrorCode: number | null;
};

type Filters = { search: string; tag: string; side: string; group: string; rsvp: string; delivery: string };
const EMPTY: Filters = { search: "", tag: "", side: "", group: "", rsvp: "", delivery: "" };

export function GuestsClient() {
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [data, setData] = useState<{ guests: GuestRow[]; tags: string[]; sides: string[]; groups: string[] } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
    return p.toString();
  }, [filters]);

  const load = useCallback(async () => {
    const r = await fetch(`/api/guests?${qs}`, { cache: "no-store" });
    if (r.ok) setData(await r.json());
  }, [qs]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 200);
    return () => clearTimeout(t);
  }, [load]);

  async function remove(g: GuestRow) {
    if (!confirm(`Delete ${g.name}? Their message history in campaigns will also be removed.`)) return;
    await fetch(`/api/guests/${g.id}`, { method: "DELETE" });
    void load();
  }

  const set = (k: keyof Filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setFilters((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Guests {data ? <span className="text-muted-foreground">({data.guests.length})</span> : null}</h1>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setAdding((a) => !a)}>
            Add guest
          </Button>
          <Button variant="outline" asChild>
            <a href={`/api/guests/export?${qs}`}>Export CSV</a>
          </Button>
          <Button asChild>
            <Link href="/guests/import">Import CSV</Link>
          </Button>
        </div>
      </div>

      {adding ? (
        <Card>
          <CardContent className="pt-5">
            <GuestForm
              onDone={() => {
                setAdding(false);
                void load();
              }}
            />
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-2 sm:grid-cols-6">
        <Input className="sm:col-span-2" placeholder="Search name, phone, notes…" value={filters.search} onChange={set("search")} />
        <Select value={filters.tag} onChange={set("tag")}>
          <option value="">All tags</option>
          {data?.tags.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </Select>
        <Select value={filters.side} onChange={set("side")}>
          <option value="">All sides</option>
          {data?.sides.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </Select>
        <Select value={filters.rsvp} onChange={set("rsvp")}>
          <option value="">Any RSVP</option>
          <option value="pending">No response</option>
          <option value="attending">Attending</option>
          <option value="declined">Declined</option>
        </Select>
        <Select value={filters.delivery} onChange={set("delivery")}>
          <option value="">Any delivery</option>
          <option value="never">Never sent</option>
          <option value="queued">Queued</option>
          <option value="sent">Sent</option>
          <option value="delivered">Delivered</option>
          <option value="read">Read</option>
          <option value="failed">Failed</option>
        </Select>
      </div>

      <Card>
        <Table>
          <THead>
            <TR>
              <TH>Name</TH>
              <TH>Phone</TH>
              <TH>Side / group</TH>
              <TH>Tags</TH>
              <TH>Last message</TH>
              <TH>RSVP</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {data?.guests.map((g) =>
              editing === g.id ? (
                <TR key={g.id}>
                  <TD colSpan={7}>
                    <GuestForm
                      guest={g}
                      onDone={() => {
                        setEditing(null);
                        void load();
                      }}
                    />
                  </TD>
                </TR>
              ) : (
                <TR key={g.id}>
                  <TD>
                    <div className="font-medium">{g.name}</div>
                    {g.notes ? <div className="max-w-xs truncate text-xs text-muted-foreground">📝 {g.notes}</div> : null}
                  </TD>
                  <TD className="font-mono text-xs">{g.phoneE164}</TD>
                  <TD className="text-xs">{[g.side, g.groupName].filter(Boolean).join(" · ") || "—"}</TD>
                  <TD className="text-xs">{g.tags.join(", ") || "—"}</TD>
                  <TD>
                    <JobStatusBadge status={g.lastStatus} />
                    {g.lastErrorCode ? <span className="ml-1 text-xs text-muted-foreground">#{g.lastErrorCode}</span> : null}
                  </TD>
                  <TD>
                    <RsvpBadge status={g.rsvpStatus} />
                  </TD>
                  <TD className="whitespace-nowrap text-right">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(g.id)}>
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => remove(g)}>
                      Delete
                    </Button>
                  </TD>
                </TR>
              ),
            )}
            {data && data.guests.length === 0 ? (
              <TR>
                <TD colSpan={7} className="py-8 text-center text-muted-foreground">
                  No guests match. <Link className="underline" href="/guests/import">Import a CSV</Link>.
                </TD>
              </TR>
            ) : null}
          </TBody>
        </Table>
      </Card>
    </div>
  );
}

function GuestForm({ guest, onDone }: { guest?: GuestRow; onDone: () => void }) {
  const [f, setF] = useState({
    name: guest?.name ?? "",
    phone: guest?.phoneE164 ?? "",
    side: guest?.side ?? "",
    groupName: guest?.groupName ?? "",
    tags: guest?.tags.join(", ") ?? "",
    notes: guest?.notes ?? "",
    rsvpStatus: guest?.rsvpStatus ?? "pending",
    custom: JSON.stringify(guest?.custom ?? {}),
  });
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    setErr(null);
    let custom: Record<string, string> = {};
    try {
      custom = JSON.parse(f.custom || "{}");
    } catch {
      return setErr("Custom fields must be valid JSON, e.g. {\"table\":\"5\"}");
    }
    const body = {
      name: f.name,
      phone: f.phone,
      side: f.side || null,
      groupName: f.groupName || null,
      tags: f.tags,
      notes: f.notes || null,
      custom,
      ...(guest ? { rsvpStatus: f.rsvpStatus } : {}),
    };
    const r = await fetch(guest ? `/api/guests/${guest.id}` : "/api/guests", {
      method: guest ? "PATCH" : "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!r.ok) return setErr(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Failed");
    onDone();
  }

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF((p) => ({ ...p, [k]: e.target.value }));

  return (
    <div className="grid gap-2 py-2 sm:grid-cols-4">
      <Input placeholder="Name" value={f.name} onChange={set("name")} />
      <Input placeholder="Phone (+91 default)" value={f.phone} onChange={set("phone")} />
      <Input placeholder="Side (bride/groom)" value={f.side} onChange={set("side")} />
      <Input placeholder="Group / family" value={f.groupName} onChange={set("groupName")} />
      <Input className="sm:col-span-2" placeholder="Tags (comma separated)" value={f.tags} onChange={set("tags")} />
      <Input className="sm:col-span-2 font-mono text-xs" placeholder='Custom fields JSON {"table":"5"}' value={f.custom} onChange={set("custom")} />
      <Textarea className="sm:col-span-3 min-h-[38px]" placeholder="Notes" value={f.notes} onChange={set("notes")} />
      {guest ? (
        <Select value={f.rsvpStatus} onChange={set("rsvpStatus")}>
          <option value="pending">No response</option>
          <option value="attending">Attending</option>
          <option value="declined">Declined</option>
        </Select>
      ) : (
        <div />
      )}
      <div className="flex items-center gap-2 sm:col-span-4">
        <Button size="sm" onClick={save}>
          Save
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        {err ? <span className="text-sm text-destructive">{err}</span> : null}
      </div>
    </div>
  );
}
