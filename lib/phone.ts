import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/max";

export type PhoneResult =
  | { ok: true; e164: string; national: string; country: string | undefined }
  | { ok: false; reason: string };

/**
 * Normalise a human-typed phone number to E.164. Defaults to India (+91).
 * Handles common Indian inputs: "98765 43210", "098765-43210", "+91 98765 43210",
 * "919876543210", "0091 98765 43210".
 */
export function normalizePhone(raw: string | null | undefined, defaultCountry: CountryCode = "IN"): PhoneResult {
  if (raw == null) return { ok: false, reason: "missing phone" };
  let s = String(raw).trim();
  if (!s) return { ok: false, reason: "missing phone" };

  // Spreadsheet artefacts: 9.19876543210E+11, trailing ".0", leading apostrophe.
  s = s.replace(/^'+/, "");
  if (/^\d+(\.\d+)?e\+\d+$/i.test(s)) s = Number(s).toFixed(0);
  s = s.replace(/\.0+$/, "");

  // International prefix "00" -> "+"
  s = s.replace(/^\s*00/, "+");
  const digits = s.replace(/\D/g, "");
  if (!digits) return { ok: false, reason: "no digits" };

  let candidate = s.startsWith("+") ? `+${digits}` : digits;
  // Bare 12-digit "91XXXXXXXXXX" for India: treat as international.
  if (!candidate.startsWith("+") && defaultCountry === "IN" && digits.length === 12 && digits.startsWith("91")) {
    candidate = `+${digits}`;
  }

  const parsed = candidate.startsWith("+")
    ? parsePhoneNumberFromString(candidate)
    : parsePhoneNumberFromString(candidate, defaultCountry);

  if (!parsed) return { ok: false, reason: "unparseable number" };
  if (!parsed.isValid()) return { ok: false, reason: "invalid number for its country" };
  const type = parsed.getType();
  if (type === "FIXED_LINE") return { ok: false, reason: "landline (not WhatsApp-capable)" };

  return { ok: true, e164: parsed.number, national: parsed.formatNational(), country: parsed.country };
}

/** Digits only, no "+", as used in https://wa.me/<number> and in Cloud API `to`. */
export function waDigits(e164: string): string {
  return e164.replace(/\D/g, "");
}

export function waMeLink(e164: string, text?: string): string {
  const base = `https://wa.me/${waDigits(e164)}`;
  return text ? `${base}?text=${encodeURIComponent(text)}` : base;
}
