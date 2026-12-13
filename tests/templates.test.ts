import { describe, expect, it } from "vitest";
import type { TemplateButton } from "@/db/schema";
import {
  buildSendPayload,
  buildTemplateComponents,
  detectFormat,
  extractVariables,
  missingValues,
  parseRsvpPayload,
  renderText,
  resolveBodyValues,
  validateDraft,
  type TemplateDraft,
} from "@/lib/templates";

const BODY = "Dear {{guest_name}}, join us for {{event}} on {{date}} at {{venue}}. Love, the families.";
const BUTTONS: TemplateButton[] = [
  { type: "QUICK_REPLY", text: "Attending 🎉" },
  { type: "QUICK_REPLY", text: "Can't make it" },
  { type: "URL", text: "Venue", url: "https://maps.google.com/?q=Leela" },
];
const guest = { name: "Priya  Sharma", phoneE164: "+919876543210", side: "Bride", groupName: "Sharma", tags: [], custom: { table: "5" } };

describe("variables", () => {
  it("extracts in order, deduped, trimmed", () => {
    expect(extractVariables("{{ a }} {{b}} {{a}}")).toEqual(["a", "b"]);
    expect(detectFormat("Hi {{1}} and {{2}}")).toBe("POSITIONAL");
    expect(detectFormat(BODY)).toBe("NAMED");
  });

  it("renders values and leaves unknown placeholders", () => {
    expect(renderText("Hi {{name}}, {{x}}", { name: "Priya" })).toBe("Hi Priya, {{x}}");
  });

  it("resolves guest fields, custom fields and fixed text; sanitises newlines", () => {
    const values = resolveBodyValues(
      "{{guest_name}} {{first}} {{table}} {{venue}}",
      {
        body: {
          guest_name: { type: "field", field: "name" },
          first: { type: "field", field: "first_name" },
          table: { type: "field", field: "custom.table" },
          venue: { type: "text", value: "Leela\nPalace" },
        },
      },
      guest,
    );
    expect(values).toEqual({ guest_name: "Priya  Sharma", first: "Priya", table: "5", venue: "Leela Palace" });
    expect(missingValues({ a: "x", b: "" })).toEqual(["b"]);
  });
});

describe("validateDraft", () => {
  const base: TemplateDraft = {
    name: "wedding_invite",
    language: "en",
    category: "MARKETING",
    headerFormat: "IMAGE",
    headerHandle: "4::abc",
    bodyText: BODY,
    bodyExamples: { guest_name: "Priya", event: "our wedding", date: "14 Feb", venue: "Udaipur" },
    footerText: "Tap to RSVP",
    buttons: BUTTONS,
  };
  const errors = (d: Partial<TemplateDraft>) => validateDraft({ ...base, ...d }).filter((i) => i.level === "error").map((i) => i.message);

  it("accepts a good draft", () => expect(errors({})).toEqual([]));
  it("rejects bad names, missing media and examples", () => {
    expect(errors({ name: "Wedding Invite" })[0]).toMatch(/lowercase/);
    expect(errors({ headerHandle: null })[0]).toMatch(/Upload/);
    expect(errors({ bodyExamples: {} }).length).toBe(4);
  });
  it("rejects mixed/gapped positional vars and bad named vars", () => {
    expect(errors({ bodyText: "Hi {{1}} and {{3}} ok", bodyExamples: { "1": "a", "3": "b" } })[0]).toMatch(/no gaps/);
    expect(errors({ bodyText: "Hi {{Guest Name}} ok", bodyExamples: { "Guest Name": "a" } })[0]).toMatch(/lowercase/);
  });
  it("enforces button rules", () => {
    expect(errors({ buttons: [BUTTONS[0]!, BUTTONS[2]!, BUTTONS[1]!] })[0]).toMatch(/grouped/);
    expect(errors({ buttons: [{ type: "QUICK_REPLY", text: "x".repeat(26) }] })[0]).toMatch(/25/);
    expect(errors({ buttons: [{ type: "URL", text: "Go", url: "https://x.com/{{1}}/a" }] }).join()).toMatch(/end of the URL/);
  });
  it("warns on leading/trailing variables", () => {
    const w = validateDraft({ ...base, bodyText: "{{guest_name}} welcome", bodyExamples: { guest_name: "P" } });
    expect(w.some((i) => i.level === "warning" && /2388299/.test(i.message))).toBe(true);
  });
});

describe("buildTemplateComponents", () => {
  it("builds NAMED components with header handle, footer and buttons", () => {
    const { parameter_format, components } = buildTemplateComponents({
      name: "x",
      language: "en",
      category: "MARKETING",
      headerFormat: "IMAGE",
      headerHandle: "4::abc",
      bodyText: "Hi {{guest_name}}, see you!",
      bodyExamples: { guest_name: "Priya" },
      footerText: "RSVP below",
      buttons: [...BUTTONS.slice(0, 2), { type: "URL", text: "Site", url: "https://w.com/{{1}}", example: "abc" }],
    });
    expect(parameter_format).toBe("NAMED");
    expect(components).toEqual([
      { type: "HEADER", format: "IMAGE", example: { header_handle: ["4::abc"] } },
      { type: "BODY", text: "Hi {{guest_name}}, see you!", example: { body_text_named_params: [{ param_name: "guest_name", example: "Priya" }] } },
      { type: "FOOTER", text: "RSVP below" },
      {
        type: "BUTTONS",
        buttons: [
          { type: "QUICK_REPLY", text: "Attending 🎉" },
          { type: "QUICK_REPLY", text: "Can't make it" },
          { type: "URL", text: "Site", url: "https://w.com/{{1}}", example: ["abc"] },
        ],
      },
    ]);
  });

  it("builds POSITIONAL examples", () => {
    const { components } = buildTemplateComponents({
      name: "x", language: "en", category: "MARKETING", headerFormat: "NONE",
      bodyText: "Hi {{1}}, on {{2}} ok", bodyExamples: { "1": "A", "2": "B" }, buttons: [],
    });
    expect(components[0]).toEqual({ type: "BODY", text: "Hi {{1}}, on {{2}} ok", example: { body_text: [["A", "B"]] } });
  });
});

describe("buildSendPayload", () => {
  const template = {
    name: "wedding_invite",
    language: "hi",
    parameterFormat: "NAMED",
    headerFormat: "IMAGE",
    headerMediaUrl: "https://cdn.example/card.jpg",
    bodyText: "Dear {{guest_name}}, table {{table}}. See you soon!",
    buttons: [...BUTTONS.slice(0, 2), { type: "URL", text: "Site", url: "https://w.com/r/{{1}}" } as TemplateButton],
  };

  it("produces a Cloud API template payload with named params and RSVP payloads", () => {
    const { payload, renderedBody } = buildSendPayload({
      to: "+919876543210",
      template,
      mapping: {
        body: { guest_name: { type: "field", field: "first_name" }, table: { type: "field", field: "custom.table" } },
        urlButton: { type: "text", value: "Priya Sharma" },
      },
      guest,
      ref: "camp-1",
    });
    expect(renderedBody).toBe("Dear Priya, table 5. See you soon!");
    expect(payload).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "919876543210",
      type: "template",
      template: {
        name: "wedding_invite",
        language: { code: "hi" },
        components: [
          { type: "header", parameters: [{ type: "image", image: { link: "https://cdn.example/card.jpg" } }] },
          {
            type: "body",
            parameters: [
              { type: "text", parameter_name: "guest_name", text: "Priya" },
              { type: "text", parameter_name: "table", text: "5" },
            ],
          },
          { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: "rsvp:yes:camp-1" }] },
          { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: "rsvp:no:camp-1" }] },
          { type: "button", sub_type: "url", index: "2", parameters: [{ type: "text", text: "Priya%20Sharma" }] },
        ],
      },
    });
  });

  it("uses a media id override and positional params", () => {
    const { payload } = buildSendPayload({
      to: "+919876543210",
      template: { ...template, parameterFormat: "POSITIONAL", bodyText: "Hi {{1}}, welcome!", buttons: [] },
      mapping: { body: { "1": { type: "text", value: "friend" } }, headerMediaId: "123" },
      guest,
      ref: "c",
    });
    const comps = (payload.template as { components: unknown[] }).components;
    expect(comps[0]).toEqual({ type: "header", parameters: [{ type: "image", image: { id: "123" } }] });
    expect(comps[1]).toEqual({ type: "body", parameters: [{ type: "text", text: "friend" }] });
  });
});

describe("parseRsvpPayload", () => {
  it("parses our payloads", () => {
    expect(parseRsvpPayload("rsvp:yes:abc")).toEqual({ response: "attending", ref: "abc" });
    expect(parseRsvpPayload("rsvp:no:")).toEqual({ response: "declined", ref: null });
  });
  it("falls back to button text", () => {
    expect(parseRsvpPayload(undefined, "Attending 🎉")?.response).toBe("attending");
    expect(parseRsvpPayload("Can't make it")?.response).toBe("declined");
    expect(parseRsvpPayload(undefined, "Maybe later?")).toBeNull();
  });
});
