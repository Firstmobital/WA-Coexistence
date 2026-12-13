import "server-only";
import { and, arrayContains, asc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import type { AudienceSpec } from "@/db/schema";
import { rowsOf } from "@/lib/queue";

export type GuestFilter = { search?: string; tag?: string; side?: string; group?: string; rsvp?: string; delivery?: string };

export function guestWhere(f: GuestFilter): SQL | undefined {
  const g = schema.guests;
  const conds: SQL[] = [];
  if (f.search?.trim()) {
    const q = `%${f.search.trim()}%`;
    conds.push(or(ilike(g.name, q), ilike(g.phoneE164, q), ilike(g.notes, q))!);
  }
  if (f.tag) conds.push(arrayContains(g.tags, [f.tag.toLowerCase()]));
  if (f.side) conds.push(eq(g.side, f.side));
  if (f.group) conds.push(eq(g.groupName, f.group));
  if (f.rsvp && ["pending", "attending", "declined"].includes(f.rsvp)) {
    conds.push(eq(g.rsvpStatus, f.rsvp as "pending" | "attending" | "declined"));
  }
  if (f.delivery) {
    // Latest job status for this guest across campaigns.
    const latest = sql`(select j.status::text from wedding.message_jobs j where j.guest_id = "guests"."id" order by j.created_at desc limit 1)`;
    if (f.delivery === "never") conds.push(sql`${latest} is null`);
    else conds.push(sql`${latest} = ${f.delivery}`);
  }
  return conds.length ? and(...conds) : undefined;
}

export async function listGuests(f: GuestFilter, limit = 5000) {
  const g = schema.guests;
  return db()
    .select({
      id: g.id,
      name: g.name,
      phoneE164: g.phoneE164,
      side: g.side,
      groupName: g.groupName,
      tags: g.tags,
      custom: g.custom,
      rsvpStatus: g.rsvpStatus,
      rsvpAt: g.rsvpAt,
      notes: g.notes,
      createdAt: g.createdAt,
      lastStatus: sql<string | null>`(select j.status::text from wedding.message_jobs j where j.guest_id = "guests"."id" order by j.created_at desc limit 1)`,
      lastErrorCode: sql<number | null>`(select j.error_code from wedding.message_jobs j where j.guest_id = "guests"."id" order by j.created_at desc limit 1)`,
    })
    .from(g)
    .where(guestWhere(f))
    .orderBy(asc(g.name))
    .limit(limit);
}

export async function resolveAudience(a: AudienceSpec): Promise<schema.Guest[]> {
  const g = schema.guests;
  if (a.kind === "all") return db().select().from(g).orderBy(asc(g.name));
  if (a.kind === "ids") {
    if (!a.ids.length) return [];
    return db().select().from(g).where(inArray(g.id, a.ids)).orderBy(asc(g.name));
  }
  return db().select().from(g).where(guestWhere(a)).orderBy(asc(g.name));
}

export async function distinctTags(): Promise<string[]> {
  const rows = await db().execute<{ tag: string }>(sql`select distinct unnest(tags) as tag from wedding.guests order by 1`);
  return rowsOf<{ tag: string }>(rows).map((r) => r.tag);
}

export async function distinctValues(): Promise<{ sides: string[]; groups: string[] }> {
  const sides = await db().selectDistinct({ v: schema.guests.side }).from(schema.guests);
  const groups = await db().selectDistinct({ v: schema.guests.groupName }).from(schema.guests);
  return {
    sides: sides.map((r) => r.v).filter((v): v is string => !!v).sort(),
    groups: groups.map((r) => r.v).filter((v): v is string => !!v).sort(),
  };
}
