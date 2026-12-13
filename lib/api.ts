import "server-only";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type { ZodType } from "zod";
import { env } from "@/lib/env";
import { log } from "@/lib/log";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/session";
import { GraphError } from "@/lib/whatsapp/graph";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

/** Defence in depth: proxy.ts already guards, but route handlers re-check. */
export async function requireAdmin(): Promise<void> {
  const jar = await cookies();
  const ok = await verifySessionToken(jar.get(SESSION_COOKIE)?.value, env().SESSION_SECRET);
  if (!ok) throw new HttpError(401, "unauthorized");
}

export async function parseJson<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new HttpError(400, "invalid JSON body");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new HttpError(400, "validation failed", parsed.error.issues);
  return parsed.data;
}

type Handler<C> = (req: Request, ctx: C) => Promise<Response>;

/** Wraps an admin API handler with auth + uniform error JSON. */
export function adminRoute<C = unknown>(handler: Handler<C>): Handler<C> {
  return async (req, ctx) => {
    try {
      await requireAdmin();
      return await handler(req, ctx);
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export function errorResponse(e: unknown): Response {
  if (e instanceof HttpError) {
    return NextResponse.json({ error: e.message, details: e.details }, { status: e.status });
  }
  if (e instanceof GraphError) {
    return NextResponse.json(
      {
        error: e.message,
        graph: { code: e.code, subcode: e.subcode, type: e.type, title: e.title, details: e.details, fbtraceId: e.fbtraceId },
      },
      { status: 502 },
    );
  }
  log.error("unhandled route error", { error: e instanceof Error ? e.message : String(e) });
  return NextResponse.json({ error: "internal error" }, { status: 500 });
}
