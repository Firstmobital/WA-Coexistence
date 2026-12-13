/**
 * Minimal structured logger that redacts tokens and phone numbers.
 * Use this instead of console.* anywhere guest data or Graph responses may appear.
 */
const TOKEN_RE = /\b(EAA[A-Za-z0-9]{20,})\b/g;
const BEARER_RE = /(Bearer\s+)[A-Za-z0-9._-]+/gi;
const ACCESS_TOKEN_QS_RE = /(access_token=)[^&\s"]+/gi;
// 10–15 digit runs, optionally with a leading +. Keeps the last 4 digits.
const PHONE_RE = /\+?\d{6,11}(\d{4})\b/g;

export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return "";
  const digits = phone.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `${phone.startsWith("+") ? "+" : ""}${"*".repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`;
}

export function redact(input: string): string {
  return input
    .replace(TOKEN_RE, "EAA***")
    .replace(BEARER_RE, "$1***")
    .replace(ACCESS_TOKEN_QS_RE, "$1***")
    .replace(PHONE_RE, (_m, last4: string) => `***${last4}`);
}

type Level = "debug" | "info" | "warn" | "error";

function emit(level: Level, msg: string, meta?: Record<string, unknown>) {
  if (level === "debug" && process.env.NODE_ENV === "production") return;
  let line = msg;
  if (meta) {
    try {
      line += " " + JSON.stringify(meta, (_k, v: unknown) => (v instanceof Error ? { message: v.message } : v));
    } catch {
      line += " [unserializable meta]";
    }
  }
  const out = redact(line);
  // eslint-disable-next-line no-console
  (level === "error" ? console.error : level === "warn" ? console.warn : console.log)(`[${level}] ${out}`);
}

export const log = {
  debug: (m: string, meta?: Record<string, unknown>) => emit("debug", m, meta),
  info: (m: string, meta?: Record<string, unknown>) => emit("info", m, meta),
  warn: (m: string, meta?: Record<string, unknown>) => emit("warn", m, meta),
  error: (m: string, meta?: Record<string, unknown>) => emit("error", m, meta),
};
