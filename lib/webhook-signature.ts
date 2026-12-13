import { createHmac, createHash, timingSafeEqual } from "node:crypto";

/**
 * Verify Meta's X-Hub-Signature-256 header ("sha256=<hex HMAC of the raw body>") using the app secret.
 * Must be computed over the exact raw bytes received, before any JSON parsing.
 */
export function verifyHubSignature(rawBody: string | Uint8Array, header: string | null | undefined, appSecret: string): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const got = header.slice(7).trim();
  if (!/^[0-9a-f]{64}$/i.test(got)) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest("hex");
  const a = Buffer.from(got.toLowerCase(), "hex");
  const b = Buffer.from(expected, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function sha256Hex(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}
