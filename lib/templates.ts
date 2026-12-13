/**
 * Pure template helpers (no IO): variable extraction, validation, Meta component building,
 * rendering for previews, and building the send-time `components` array.
 */
import type { CampaignMapping, TemplateButton, VariableSource } from "@/db/schema";

export type ParameterFormat = "NAMED" | "POSITIONAL";
export type HeaderFormat = "NONE" | "IMAGE" | "VIDEO" | "DOCUMENT";

const VAR_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;
export const NAMED_VAR_RE = /^[a-z][a-z0-9_]*$/;

/** Variables in order of first appearance, de-duplicated. */
export function extractVariables(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of text.matchAll(VAR_RE)) {
    const v = m[1]!.trim();
    if (!seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}

export function detectFormat(text: string): ParameterFormat {
  const vars = extractVariables(text);
  return vars.length > 0 && vars.every((v) => /^\d+$/.test(v)) ? "POSITIONAL" : "NAMED";
}

export type TemplateDraft = {
  name: string;
  language: string;
  category: string;
  headerFormat: HeaderFormat;
  headerHandle?: string | null;
  bodyText: string;
  bodyExamples: Record<string, string>;
  footerText?: string | null;
  buttons: TemplateButton[];
};

export type ValidationIssue = { level: "error" | "warning"; message: string };

export function validateDraft(d: TemplateDraft): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const err = (message: string) => issues.push({ level: "error", message });
  const warn = (message: string) => issues.push({ level: "warning", message });

  if (!/^[a-z0-9_]{1,512}$/.test(d.name)) err("Name must be lowercase letters, digits and underscores only.");
  if (!d.bodyText.trim()) err("Body is required.");
  if (d.bodyText.length > 1024) err("Body is limited to 1024 characters.");
  if (d.footerText && d.footerText.length > 60) err("Footer is limited to 60 characters.");
  if (d.footerText && /\{\{/.test(d.footerText)) err("Footer cannot contain variables.");
  if (d.headerFormat !== "NONE" && !d.headerHandle) err("Upload the e-card media for the header.");

  const vars = extractVariables(d.bodyText);
  const format = detectFormat(d.bodyText);
  if (format === "POSITIONAL") {
    const nums = vars.map(Number).sort((a, b) => a - b);
    nums.forEach((n, i) => {
      if (n !== i + 1) err("Positional variables must be {{1}}, {{2}}, … with no gaps.");
    });
  } else {
    for (const v of vars) {
      if (/^\d+$/.test(v)) err("Don't mix numbered {{1}} and named {{guest_name}} variables.");
      else if (!NAMED_VAR_RE.test(v)) err(`Variable {{${v}}}: use lowercase letters, digits and underscores, starting with a letter.`);
    }
  }
  for (const v of vars) if (!d.bodyExamples[v]?.trim()) err(`Provide an example value for {{${v}}}.`);

  const trimmed = d.bodyText.trim();
  if (/^\{\{[^}]+\}\}/.test(trimmed) || /\{\{[^}]+\}\}[.!?]?$/.test(trimmed)) {
    warn("Meta rejects bodies that start or end with a variable (error 2388299). Add text before/after it.");
  }
  if (/\}\}\s*\{\{/.test(d.bodyText)) warn("Adjacent variables like {{a}} {{b}} are often rejected. Put text between them.");
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  if (vars.length > 0 && words / vars.length < 3) {
    warn("Too many variables for the amount of text (error 2388293). Add more fixed text.");
  }

  // Buttons
  const qr = d.buttons.filter((b) => b.type === "QUICK_REPLY");
  const urls = d.buttons.filter((b) => b.type === "URL");
  if (d.buttons.length > 10) err("At most 10 buttons.");
  if (urls.length > 2) err("At most 2 URL buttons.");
  for (const b of d.buttons) {
    if (!b.text.trim()) err("Button labels can't be empty.");
    if (b.text.length > 25) err(`Button "${b.text}" is longer than 25 characters.`);
    if (b.type === "URL") {
      if (!/^https?:\/\//.test(b.url)) err(`URL button "${b.text}" needs an http(s) URL.`);
      const uv = extractVariables(b.url);
      if (uv.length > 1) err("A URL button supports only one variable.");
      if (uv.length === 1 && !b.url.trim().endsWith("}}")) err("The URL variable must be at the end of the URL.");
      if (uv.length === 1 && !b.example?.trim()) err(`Give an example value for the URL button variable.`);
    }
  }
  // Quick replies must be grouped together (QR,QR,URL or URL,QR,QR — not QR,URL,QR)
  const kinds = d.buttons.map((b) => (b.type === "QUICK_REPLY" ? "Q" : "O")).join("");
  if (/Q+O+Q+|O+Q+O+/.test(kinds)) err("Quick-reply buttons must be grouped together (before or after the URL button).");
  if (qr.length === 0) warn("No quick-reply buttons: guests won't be able to RSVP with one tap.");

  return issues;
}

/** Components array for POST /{waba}/message_templates. */
export function buildTemplateComponents(d: TemplateDraft): {
  parameter_format: ParameterFormat;
  components: Record<string, unknown>[];
} {
  const format = detectFormat(d.bodyText);
  const vars = extractVariables(d.bodyText);
  const components: Record<string, unknown>[] = [];

  if (d.headerFormat !== "NONE") {
    components.push({ type: "HEADER", format: d.headerFormat, example: { header_handle: [d.headerHandle] } });
  }

  const body: Record<string, unknown> = { type: "BODY", text: d.bodyText };
  if (vars.length) {
    body.example =
      format === "NAMED"
        ? { body_text_named_params: vars.map((v) => ({ param_name: v, example: d.bodyExamples[v] ?? "" })) }
        : { body_text: [vars.map((v) => d.bodyExamples[v] ?? "")] };
  }
  components.push(body);

  if (d.footerText?.trim()) components.push({ type: "FOOTER", text: d.footerText.trim() });

  if (d.buttons.length) {
    components.push({
      type: "BUTTONS",
      buttons: d.buttons.map((b) =>
        b.type === "QUICK_REPLY"
          ? { type: "QUICK_REPLY", text: b.text }
          : {
              type: "URL",
              text: b.text,
              url: b.url,
              ...(extractVariables(b.url).length ? { example: [b.example ?? ""] } : {}),
            },
      ),
    });
  }
  return { parameter_format: format, components };
}

/* ------------------------------------------------------------ rendering */

export type GuestLike = {
  name: string;
  phoneE164: string;
  side?: string | null;
  groupName?: string | null;
  tags?: string[] | null;
  custom?: Record<string, string> | null;
};

/** Fields a variable can be mapped to. `custom.<key>` for CSV custom columns. */
export const BUILTIN_FIELDS = ["name", "first_name", "side", "group", "phone"] as const;

export function resolveField(guest: GuestLike, field: string): string {
  switch (field) {
    case "name":
      return guest.name;
    case "first_name":
      return guest.name.trim().split(/\s+/)[0] ?? guest.name;
    case "side":
      return guest.side ?? "";
    case "group":
      return guest.groupName ?? "";
    case "phone":
      return guest.phoneE164;
    default:
      if (field.startsWith("custom.")) return guest.custom?.[field.slice(7)] ?? "";
      return "";
  }
}

export function resolveSource(src: VariableSource | undefined, guest: GuestLike): string {
  if (!src) return "";
  return src.type === "text" ? src.value : resolveField(guest, src.field);
}

/** Meta rejects parameter text with newlines/tabs or >4 consecutive spaces. */
export function sanitizeParam(v: string): string {
  return v.replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim();
}

export function resolveBodyValues(bodyText: string, mapping: CampaignMapping, guest: GuestLike): Record<string, string> {
  const out: Record<string, string> = {};
  for (const v of extractVariables(bodyText)) out[v] = sanitizeParam(resolveSource(mapping.body[v], guest));
  return out;
}

/** Variables whose resolved value is empty for this guest (Meta rejects empty params). */
export function missingValues(values: Record<string, string>): string[] {
  return Object.entries(values)
    .filter(([, v]) => !v)
    .map(([k]) => k);
}

export function renderText(text: string, values: Record<string, string>): string {
  return text.replace(VAR_RE, (_m, name: string) => values[name.trim()] ?? `{{${name.trim()}}}`);
}

/* ---------------------------------------------------------- send payload */

export type SendableTemplate = {
  name: string;
  language: string;
  parameterFormat: string;
  headerFormat: string;
  headerMediaUrl: string | null;
  headerFilename?: string | null;
  bodyText: string;
  buttons: TemplateButton[];
};

/**
 * Full request body for POST /{phone_number_id}/messages.
 * Quick-reply buttons carry a payload "rsvp:<yes|no>:<ref>" so RSVPs are unambiguous.
 */
export function buildSendPayload(args: {
  to: string; // E.164
  template: SendableTemplate;
  mapping: CampaignMapping;
  guest: GuestLike;
  ref: string; // campaign id or "test"
}): { payload: Record<string, unknown>; bodyValues: Record<string, string>; renderedBody: string } {
  const { template: t, mapping, guest } = args;
  const bodyValues = resolveBodyValues(t.bodyText, mapping, guest);
  const components: Record<string, unknown>[] = [];

  if (t.headerFormat !== "NONE") {
    const mediaType = t.headerFormat.toLowerCase(); // image | video | document
    const link = mapping.headerMediaUrl || t.headerMediaUrl;
    const media: Record<string, unknown> = mapping.headerMediaId ? { id: mapping.headerMediaId } : { link };
    if (mediaType === "document" && t.headerFilename) media.filename = t.headerFilename;
    components.push({ type: "header", parameters: [{ type: mediaType, [mediaType]: media }] });
  }

  const vars = Object.keys(bodyValues);
  if (vars.length) {
    components.push({
      type: "body",
      parameters: vars.map((v) =>
        t.parameterFormat === "NAMED"
          ? { type: "text", parameter_name: v, text: bodyValues[v] }
          : { type: "text", text: bodyValues[v] },
      ),
    });
  }

  let qrIndex = 0;
  t.buttons.forEach((b, index) => {
    if (b.type === "QUICK_REPLY") {
      const role = qrIndex === 0 ? "yes" : qrIndex === 1 ? "no" : `opt${qrIndex}`;
      qrIndex++;
      components.push({
        type: "button",
        sub_type: "quick_reply",
        index: String(index),
        parameters: [{ type: "payload", payload: `rsvp:${role}:${args.ref}` }],
      });
    } else if (b.type === "URL" && extractVariables(b.url).length === 1) {
      const raw = sanitizeParam(resolveSource(mapping.urlButton, guest));
      components.push({
        type: "button",
        sub_type: "url",
        index: String(index),
        parameters: [{ type: "text", text: encodeURIComponent(raw) }],
      });
    }
  });

  return {
    payload: {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: args.to.replace(/^\+/, ""),
      type: "template",
      template: { name: t.name, language: { code: t.language }, ...(components.length ? { components } : {}) },
    },
    bodyValues,
    renderedBody: renderText(t.bodyText, bodyValues),
  };
}

/** Parse an RSVP quick-reply payload. Falls back to button text matching. */
export function parseRsvpPayload(payload: string | undefined, text?: string): { response: "attending" | "declined"; ref: string | null } | null {
  if (payload) {
    const m = /^rsvp:(yes|no):(.*)$/.exec(payload);
    if (m) return { response: m[1] === "yes" ? "attending" : "declined", ref: m[2] || null };
  }
  const t = (text ?? payload ?? "").toLowerCase();
  if (!t) return null;
  if (/(can'?t|cannot|not|no\b|unable|decline|sorry)/.test(t)) return { response: "declined", ref: null };
  if (/(attend|yes|coming|will be there|🎉)/.test(t)) return { response: "attending", ref: null };
  return null;
}
