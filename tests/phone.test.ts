import { describe, expect, it } from "vitest";
import { normalizePhone, waMeLink } from "@/lib/phone";

const ok = (raw: string) => {
  const r = normalizePhone(raw);
  if (!r.ok) throw new Error(`expected ok for ${raw}: ${r.reason}`);
  return r.e164;
};

describe("normalizePhone (India default)", () => {
  it.each([
    ["9876543210", "+919876543210"],
    ["98765 43210", "+919876543210"],
    ["098765-43210", "+919876543210"],
    ["+91 98765 43210", "+919876543210"],
    ["919876543210", "+919876543210"],
    ["0091 98765 43210", "+919876543210"],
    ["(+91) 98765-43210", "+919876543210"],
    ["'9876543210", "+919876543210"],
    ["9876543210.0", "+919876543210"],
    ["9.19876543210E+11", "+919876543210"],
  ])("%s -> %s", (raw, e164) => {
    expect(ok(raw)).toBe(e164);
  });

  it("keeps foreign numbers with a + prefix", () => {
    expect(ok("+44 7911 123456")).toBe("+447911123456");
    expect(ok("+1 415 555 2671")).toBe("+14155552671");
    expect(ok("+971 50 123 4567")).toBe("+971501234567");
  });

  it.each([
    ["", "missing phone"],
    ["abc", "no digits"],
    ["12345", "invalid"],
    ["98765432", "invalid"],
    ["1234567890", ""], // not a mobile (parses as a landline)
  ])("rejects %j", (raw, reason) => {
    const r = normalizePhone(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain(reason);
  });

  it("rejects Indian landlines (not WhatsApp-capable)", () => {
    const r = normalizePhone("011 2345 6789");
    expect(r.ok).toBe(false);
  });

  it("builds wa.me links with digits only", () => {
    expect(waMeLink("+919876543210")).toBe("https://wa.me/919876543210");
    expect(waMeLink("+919876543210", "Hi there!")).toBe("https://wa.me/919876543210?text=Hi%20there!");
  });
});
