import { adminRoute } from "@/lib/api";
import { toCsv } from "@/lib/csv";
import { listGuests } from "@/lib/guests";

export const GET = adminRoute(async (req) => {
  const p = new URL(req.url).searchParams;
  const guests = await listGuests({
    search: p.get("search") ?? undefined,
    tag: p.get("tag") ?? undefined,
    side: p.get("side") ?? undefined,
    group: p.get("group") ?? undefined,
    rsvp: p.get("rsvp") ?? undefined,
    delivery: p.get("delivery") ?? undefined,
  });
  const customKeys = Array.from(new Set(guests.flatMap((g) => Object.keys(g.custom ?? {})))).sort();
  const rows = guests.map((g) => ({
    name: g.name,
    phone: g.phoneE164,
    side: g.side,
    group: g.groupName,
    tags: g.tags,
    rsvp: g.rsvpStatus,
    rsvp_at: g.rsvpAt?.toISOString() ?? "",
    last_message_status: g.lastStatus ?? "",
    notes: g.notes,
    ...Object.fromEntries(customKeys.map((k) => [k, g.custom?.[k] ?? ""])),
  }));
  const cols = ["name", "phone", "side", "group", "tags", "rsvp", "rsvp_at", "last_message_status", "notes", ...customKeys];
  return new Response(toCsv(rows, cols), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="guests-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
});
