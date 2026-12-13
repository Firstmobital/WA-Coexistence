import Papa from "papaparse";
import { normalizePhone } from "@/lib/phone";

export type ParsedGuest = {
  line: number;
  name: string;
  phoneE164: string;
  side: string | null;
  groupName: string | null;
  tags: string[];
  custom: Record<string, string>;
};

export type RejectedRow = { line: number; raw: Record<string, string>; reason: string };

export type CsvParseResult = {
  headers: string[];
  mapped: { name: string | null; phone: string | null; side: string | null; group: string | null; tags: string | null };
  customColumns: string[];
  valid: ParsedGuest[];
  rejected: RejectedRow[];
  duplicatesInFile: Array<{ line: number; phoneE164: string; firstLine: number }>;
};

const ALIASES: Record<keyof CsvParseResult["mapped"], string[]> = {
  name: ["name", "full name", "guest", "guest name", "naam"],
  phone: ["phone", "mobile", "number", "phone number", "mobile number", "whatsapp", "whatsapp number", "contact"],
  side: ["side", "bride/groom", "family side"],
  group: ["group", "family", "group name", "household"],
  tags: ["tags", "tag", "labels", "label"],
};

const norm = (h: string) => h.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");

/** Turn a header into a safe custom-field key: "Table No." -> "table_no" */
export function customKey(h: string): string {
  return (
    h
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "field"
  );
}

export function splitTags(v: string | undefined | null): string[] {
  if (!v) return [];
  return Array.from(
    new Set(
      v
        .split(/[;|,]/)
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean),
    ),
  );
}

export function parseGuestCsv(text: string): CsvParseResult {
  const res = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ""), {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim(),
  });
  const headers = (res.meta.fields ?? []).filter(Boolean);

  const mapped: CsvParseResult["mapped"] = { name: null, phone: null, side: null, group: null, tags: null };
  for (const key of Object.keys(ALIASES) as Array<keyof typeof ALIASES>) {
    mapped[key] = headers.find((h) => ALIASES[key].includes(norm(h))) ?? null;
  }
  const used = new Set(Object.values(mapped).filter(Boolean) as string[]);
  const customColumns = headers.filter((h) => !used.has(h));

  const valid: ParsedGuest[] = [];
  const rejected: RejectedRow[] = [];
  const duplicatesInFile: CsvParseResult["duplicatesInFile"] = [];
  const seen = new Map<string, number>();

  if (!mapped.name || !mapped.phone) {
    return {
      headers,
      mapped,
      customColumns,
      valid,
      rejected: [{ line: 1, raw: {}, reason: "CSV needs a 'name' column and a 'phone' column." }],
      duplicatesInFile,
    };
  }

  res.data.forEach((row, i) => {
    const line = i + 2; // header is line 1
    const name = (row[mapped.name!] ?? "").trim();
    const phoneRaw = (row[mapped.phone!] ?? "").trim();
    if (!name && !phoneRaw) return;
    if (!name) return void rejected.push({ line, raw: row, reason: "missing name" });
    const p = normalizePhone(phoneRaw);
    if (!p.ok) return void rejected.push({ line, raw: row, reason: p.reason });
    const first = seen.get(p.e164);
    if (first !== undefined) return void duplicatesInFile.push({ line, phoneE164: p.e164, firstLine: first });
    seen.set(p.e164, line);

    const custom: Record<string, string> = {};
    for (const c of customColumns) {
      const v = (row[c] ?? "").trim();
      if (v) custom[customKey(c)] = v;
    }
    valid.push({
      line,
      name: name.replace(/\s+/g, " "),
      phoneE164: p.e164,
      side: mapped.side ? (row[mapped.side] ?? "").trim() || null : null,
      groupName: mapped.group ? (row[mapped.group] ?? "").trim() || null : null,
      tags: mapped.tags ? splitTags(row[mapped.tags]) : [],
      custom,
    });
  });

  for (const e of res.errors) {
    if (e.type === "Delimiter") continue;
    rejected.push({ line: (e.row ?? 0) + 2, raw: {}, reason: `CSV error: ${e.message}` });
  }

  return { headers, mapped, customColumns, valid, rejected, duplicatesInFile };
}

/** RFC 4180 CSV with a BOM so Excel opens UTF-8 (Hindi names) correctly. */
export function toCsv(rows: Array<Record<string, unknown>>, columns?: string[]): string {
  const cols = columns ?? Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
  const esc = (v: unknown) => {
    const s = v == null ? "" : Array.isArray(v) ? v.join(";") : String(v);
    // Neutralise spreadsheet formula injection.
    const safe = /^[=+\-@\t\r]/.test(s) && !/^\+\d+$/.test(s) ? `'${s}` : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return "﻿" + [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\r\n");
}
