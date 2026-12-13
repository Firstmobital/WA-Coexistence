import "server-only";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { TemplateButton } from "@/db/schema";
import { requireAccount } from "@/lib/whatsapp/account";
import {
  createMessageTemplate,
  getMessageTemplate,
  GraphError,
  listMessageTemplates,
  type RemoteTemplate,
} from "@/lib/whatsapp/graph";
import { buildTemplateComponents, type TemplateDraft, validateDraft } from "@/lib/templates";

export class TemplateValidationError extends Error {
  constructor(public issues: string[]) {
    super(issues.join(" "));
  }
}

export async function createAndSubmitTemplate(
  draft: TemplateDraft & { headerMediaUrl?: string | null; headerStoragePath?: string | null; headerFilename?: string | null },
): Promise<schema.Template> {
  const errors = validateDraft(draft).filter((i) => i.level === "error").map((i) => i.message);
  if (errors.length) throw new TemplateValidationError(errors);

  const { account, cfg } = await requireAccount();
  const { parameter_format, components } = buildTemplateComponents(draft);

  const [existing] = await db()
    .select()
    .from(schema.templates)
    .where(and(eq(schema.templates.name, draft.name), eq(schema.templates.language, draft.language)))
    .limit(1);
  if (existing && existing.status !== "DRAFT" && existing.status !== "SUBMIT_FAILED") {
    throw new TemplateValidationError([`A template named "${draft.name}" (${draft.language}) already exists. Pick a new name.`]);
  }

  const values = {
    name: draft.name,
    language: draft.language,
    categoryRequested: draft.category,
    headerFormat: draft.headerFormat,
    headerHandle: draft.headerHandle ?? null,
    headerMediaUrl: draft.headerMediaUrl ?? null,
    headerStoragePath: draft.headerStoragePath ?? null,
    headerFilename: draft.headerFilename ?? null,
    bodyText: draft.bodyText,
    parameterFormat: parameter_format,
    bodyExamples: draft.bodyExamples,
    footerText: draft.footerText?.trim() || null,
    buttons: draft.buttons,
    submittedComponents: components,
    status: "DRAFT",
    rejectedReason: null,
  };
  const [row] = existing
    ? await db().update(schema.templates).set(values).where(eq(schema.templates.id, existing.id)).returning()
    : await db().insert(schema.templates).values(values).returning();
  if (!row) throw new Error("failed to save template");

  try {
    const res = await createMessageTemplate(cfg, account.wabaId, {
      name: draft.name,
      language: draft.language,
      category: draft.category,
      parameter_format,
      components,
    });
    const [updated] = await db()
      .update(schema.templates)
      .set({ metaTemplateId: res.id, status: res.status, category: res.category, lastSyncedAt: new Date() })
      .where(eq(schema.templates.id, row.id))
      .returning();
    return updated!;
  } catch (e) {
    const reason =
      e instanceof GraphError ? [e.title, e.details, e.message].filter(Boolean).join(" · ") + (e.code ? ` (code ${e.code})` : "") : String(e);
    await db().update(schema.templates).set({ status: "SUBMIT_FAILED", rejectedReason: reason }).where(eq(schema.templates.id, row.id));
    throw e;
  }
}

function applyRemote(t: RemoteTemplate) {
  return {
    metaTemplateId: t.id,
    status: t.status,
    category: t.category,
    rejectedReason: t.rejected_reason && t.rejected_reason !== "NONE" ? t.rejected_reason : null,
    lastSyncedAt: new Date(),
  };
}

export async function refreshTemplate(id: string): Promise<schema.Template> {
  const { account, cfg } = await requireAccount();
  const [t] = await db().select().from(schema.templates).where(eq(schema.templates.id, id)).limit(1);
  if (!t) throw new Error("Template not found");
  let remote: RemoteTemplate | undefined;
  if (t.metaTemplateId) remote = await getMessageTemplate(cfg, t.metaTemplateId);
  else remote = (await listMessageTemplates(cfg, account.wabaId, { name: t.name })).data.find((r) => r.language === t.language);
  if (!remote) throw new Error("Template not found on Meta");
  const [u] = await db().update(schema.templates).set(applyRemote(remote)).where(eq(schema.templates.id, id)).returning();
  return u!;
}

type RemoteComponent = {
  type: string;
  format?: string;
  text?: string;
  example?: { body_text?: string[][]; body_text_named_params?: Array<{ param_name: string; example: string }> };
  buttons?: Array<{ type: string; text: string; url?: string; example?: string[] }>;
};

/** Converts a template created elsewhere (e.g. WhatsApp Manager) into our local fields. */
function importFields(t: RemoteTemplate) {
  const comps = (t.components ?? []) as RemoteComponent[];
  const header = comps.find((c) => c.type === "HEADER");
  const body = comps.find((c) => c.type === "BODY");
  const footer = comps.find((c) => c.type === "FOOTER");
  const btns = comps.find((c) => c.type === "BUTTONS")?.buttons ?? [];
  const examples: Record<string, string> = {};
  body?.example?.body_text_named_params?.forEach((p) => (examples[p.param_name] = p.example));
  body?.example?.body_text?.[0]?.forEach((v, i) => (examples[String(i + 1)] = v));
  const buttons: TemplateButton[] = btns
    .filter((b) => b.type === "QUICK_REPLY" || b.type === "URL")
    .map((b) =>
      b.type === "QUICK_REPLY" ? { type: "QUICK_REPLY", text: b.text } : { type: "URL", text: b.text, url: b.url ?? "", example: b.example?.[0] },
    );
  const headerFormat = header?.format && ["IMAGE", "VIDEO", "DOCUMENT"].includes(header.format) ? header.format : "NONE";
  return {
    name: t.name,
    language: t.language,
    categoryRequested: t.category,
    headerFormat,
    bodyText: body?.text ?? "",
    parameterFormat: t.parameter_format === "POSITIONAL" ? "POSITIONAL" : "NAMED",
    bodyExamples: examples,
    footerText: footer?.text ?? null,
    buttons,
    ...applyRemote(t),
  };
}

/** Pull every template from Meta: update known ones, import unknown ones. */
export async function syncAllTemplates(): Promise<{ updated: number; imported: number }> {
  const { account, cfg } = await requireAccount();
  let after: string | undefined;
  let updated = 0;
  let imported = 0;
  for (let page = 0; page < 20; page++) {
    const res = await listMessageTemplates(cfg, account.wabaId, { after });
    for (const r of res.data) {
      const [local] = await db()
        .select({ id: schema.templates.id })
        .from(schema.templates)
        .where(and(eq(schema.templates.name, r.name), eq(schema.templates.language, r.language)))
        .limit(1);
      if (local) {
        await db().update(schema.templates).set(applyRemote(r)).where(eq(schema.templates.id, local.id));
        updated++;
      } else {
        await db().insert(schema.templates).values(importFields(r)).onConflictDoNothing();
        imported++;
      }
    }
    after = res.paging?.next ? res.paging.cursors?.after : undefined;
    if (!after) break;
  }
  return { updated, imported };
}

/** Used by the message_template_status_update / template_category_update webhooks. */
export async function applyTemplateWebhook(v: {
  message_template_id?: number | string;
  message_template_name?: string;
  message_template_language?: string;
  event?: string;
  reason?: string | null;
  message_template_category?: string;
  new_category?: string;
  rejection_info?: { reason?: string; recommendation?: string };
}): Promise<void> {
  const set: Partial<typeof schema.templates.$inferInsert> = { lastSyncedAt: new Date() };
  if (v.event) set.status = v.event;
  const category = v.message_template_category ?? v.new_category;
  if (category) set.category = category;
  if (v.event === "REJECTED" || v.event === "PAUSED" || v.event === "DISABLED") {
    set.rejectedReason = [v.reason && v.reason !== "NONE" ? v.reason : null, v.rejection_info?.reason, v.rejection_info?.recommendation]
      .filter(Boolean)
      .join(" · ") || v.reason || null;
  } else if (v.event === "APPROVED") {
    set.rejectedReason = null;
  }
  if (v.message_template_id != null) {
    const res = await db()
      .update(schema.templates)
      .set(set)
      .where(eq(schema.templates.metaTemplateId, String(v.message_template_id)))
      .returning({ id: schema.templates.id });
    if (res.length) return;
  }
  if (v.message_template_name && v.message_template_language) {
    await db()
      .update(schema.templates)
      .set({ ...set, ...(v.message_template_id != null ? { metaTemplateId: String(v.message_template_id) } : {}) })
      .where(and(eq(schema.templates.name, v.message_template_name), eq(schema.templates.language, v.message_template_language)));
  }
}
