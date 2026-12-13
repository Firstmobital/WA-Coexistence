import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyHubSignature } from "@/lib/webhook-signature";

const SECRET = "test_app_secret_1234567890";
const sign = (body: string, secret = SECRET) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

describe("verifyHubSignature", () => {
  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "1", changes: [] }] });

  it("accepts a correct signature over the raw body", () => {
    expect(verifyHubSignature(body, sign(body), SECRET)).toBe(true);
    expect(verifyHubSignature(Buffer.from(body), sign(body), SECRET)).toBe(true);
  });

  it("is case-insensitive on the hex digest", () => {
    expect(verifyHubSignature(body, sign(body).toUpperCase().replace("SHA256=", "sha256="), SECRET)).toBe(true);
  });

  it("rejects wrong secret, tampered body, missing/malformed headers", () => {
    expect(verifyHubSignature(body, sign(body, "other_secret_xxxxxxxx"), SECRET)).toBe(false);
    expect(verifyHubSignature(body + " ", sign(body), SECRET)).toBe(false);
    // re-serialised JSON is NOT the raw body
    expect(verifyHubSignature(JSON.stringify(JSON.parse(body), null, 2), sign(body), SECRET)).toBe(false);
    expect(verifyHubSignature(body, null, SECRET)).toBe(false);
    expect(verifyHubSignature(body, "sha1=abc", SECRET)).toBe(false);
    expect(verifyHubSignature(body, "sha256=xyz", SECRET)).toBe(false);
    expect(verifyHubSignature(body, "sha256=" + "0".repeat(64), SECRET)).toBe(false);
  });
});
