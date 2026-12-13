import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { createSessionToken, SESSION_COOKIE, sessionCookieOptions } from "@/lib/session";

const Body = z.object({ password: z.string().min(1).max(200) });

// Crude per-instance throttle against password guessing.
const failures = new Map<string, { count: number; until: number }>();

export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const f = failures.get(ip);
  if (f && f.until > Date.now()) {
    return NextResponse.json({ error: "Too many attempts. Try again shortly." }, { status: 429 });
  }

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Password required" }, { status: 400 });

  const ok = await bcrypt.compare(parsed.data.password, env().ADMIN_PASSWORD_HASH);
  if (!ok) {
    const count = (f?.count ?? 0) + 1;
    failures.set(ip, { count, until: count >= 5 ? Date.now() + 60_000 * Math.min(count - 4, 15) : 0 });
    return NextResponse.json({ error: "Wrong password" }, { status: 401 });
  }
  failures.delete(ip);

  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, await createSessionToken(env().SESSION_SECRET), sessionCookieOptions());
  return res;
}
