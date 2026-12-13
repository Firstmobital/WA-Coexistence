import "server-only";
import { z } from "zod";

/**
 * Server environment, validated once at first import (startup).
 * Never import this from client components.
 */
const hex32 = z
  .string()
  .regex(/^[0-9a-fA-F]{64}$/, "must be 32 bytes as 64 hex chars (openssl rand -hex 32)");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  META_APP_ID: z.string().regex(/^\d+$/, "numeric app id"),
  META_APP_SECRET: z.string().min(16),
  META_ES_CONFIG_ID: z.string().regex(/^\d+$/, "numeric configuration id"),
  GRAPH_API_VERSION: z.string().regex(/^v\d+\.\d+$/, "like v27.0").default("v27.0"),
  WEBHOOK_VERIFY_TOKEN: z.string().min(12),
  TOKEN_ENCRYPTION_KEY: hex32,

  DATABASE_URL: z.string().url(),
  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
  SUPABASE_STORAGE_BUCKET: z.string().min(1).default("invites"),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(20).default(5),

  ADMIN_PASSWORD_HASH: z
    .string()
    .min(20)
    .transform((v) => (v.startsWith("base64:") ? Buffer.from(v.slice(7), "base64").toString("utf8") : v))
    .refine((v) => /^\$2[aby]\$\d{2}\$/.test(v), "must be a bcrypt hash (npm run hash-password)"),
  SESSION_SECRET: z.string().min(32, "at least 32 chars"),
  CRON_SECRET: z.string().min(16),
  NEXT_PUBLIC_APP_URL: z.string().url(),

  /** Force dry-run regardless of the DB setting (handy for previews). */
  DRY_RUN: z
    .enum(["true", "false", "1", "0"])
    .optional()
    .transform((v) => v === "true" || v === "1"),
});

export type Env = z.infer<typeof schema>;

function load(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    // Names only: never print values.
    throw new Error(`Invalid environment variables:\n${issues}`);
  }
  return parsed.data;
}

let cached: Env | undefined;

/** Lazily validated so `next build` can run without secrets; first server use fails loudly. */
export function env(): Env {
  if (!cached) cached = load();
  return cached;
}
