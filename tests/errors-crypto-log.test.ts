import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { maskPhone, redact } from "@/lib/log";
import { backoffMs, classifyError } from "@/lib/whatsapp/errors";
import { parseGraphError } from "@/lib/whatsapp/graph";

describe("error classification", () => {
  it("131049 is a non-retryable manual follow-up", () => {
    const e = classifyError(131049);
    expect(e).toMatchObject({ kind: "per_user_marketing_limit", retryable: false, manualFollowUp: true });
    expect(e.label).toMatch(/send manually from your phone/i);
  });
  it("rate limits and 5xx are retryable; template problems halt", () => {
    expect(classifyError(130429).retryable).toBe(true);
    expect(classifyError(131056).retryable).toBe(true);
    expect(classifyError(null, 503).retryable).toBe(true);
    expect(classifyError(null, 0).retryable).toBe(true);
    expect(classifyError(132015)).toMatchObject({ kind: "template_problem", haltCampaign: true });
    expect(classifyError(131026)).toMatchObject({ kind: "not_on_whatsapp", retryable: false });
    expect(classifyError(131047).kind).toBe("outside_window");
    expect(classifyError(999999).retryable).toBe(false);
  });
  it("backoff grows exponentially and is capped", () => {
    const fixed = () => 0.5;
    expect(backoffMs(1, fixed)).toBe(30_000);
    expect(backoffMs(2, fixed)).toBe(60_000);
    expect(backoffMs(3, fixed)).toBe(120_000);
    expect(backoffMs(20, fixed)).toBe(30 * 60_000);
  });
  it("parses Graph error bodies", () => {
    const e = parseGraphError(400, {
      error: { message: "(#131009) Parameter value is not valid", type: "OAuthException", code: 131009, error_data: { details: "bad to" }, fbtrace_id: "Ab1" },
    });
    expect(e).toMatchObject({ status: 400, code: 131009, details: "bad to", fbtraceId: "Ab1" });
  });
});

describe("token encryption", () => {
  const key = "a".repeat(64);
  it("round-trips and uses a fresh IV", () => {
    const a = encryptSecret("EAAtoken123", key);
    const b = encryptSecret("EAAtoken123", key);
    expect(a).not.toBe(b);
    expect(decryptSecret(a, key)).toBe("EAAtoken123");
  });
  it("detects tampering and wrong keys", () => {
    const c = encryptSecret("secret", key);
    const parts = c.split(":");
    parts[3] = Buffer.from("XXXXXX").toString("base64");
    expect(() => decryptSecret(parts.join(":"), key)).toThrow();
    expect(() => decryptSecret(c, "b".repeat(64))).toThrow();
  });
});

describe("log redaction", () => {
  it("masks tokens and phone numbers", () => {
    const out = redact('token EAAJB1234567890abcdefghijklmnop sent to +919876543210 and 919812345678 Bearer abc.def access_token=xyz');
    expect(out).not.toMatch(/EAAJB12345/);
    expect(out).not.toMatch(/9876543210/);
    expect(out).toContain("***3210");
    expect(out).toContain("Bearer ***");
    expect(out).toContain("access_token=***");
    expect(maskPhone("+919876543210")).toBe("+********3210");
  });
});
