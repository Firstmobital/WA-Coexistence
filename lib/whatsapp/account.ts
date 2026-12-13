import "server-only";
import { desc, eq, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { env } from "@/lib/env";
import { log } from "@/lib/log";
import {
  debugToken,
  exchangeCodeForToken,
  getPhoneNumber,
  GraphError,
  listWabaPhoneNumbers,
  requestSmbAppDataSync,
  subscribeAppToWaba,
  type GraphConfig,
  type SmbSyncType,
} from "@/lib/whatsapp/graph";
import type { OnboardingAssets } from "@/lib/whatsapp/session-info";

export const SYNC_WINDOW_MS = 24 * 60 * 60 * 1000;

export async function getActiveAccount(): Promise<schema.WhatsappAccount | null> {
  const rows = await db()
    .select()
    .from(schema.whatsappAccount)
    .where(ne(schema.whatsappAccount.state, "disconnected"))
    .orderBy(desc(schema.whatsappAccount.id))
    .limit(1);
  return rows[0] ?? null;
}

export async function getLatestAccount(): Promise<schema.WhatsappAccount | null> {
  const rows = await db().select().from(schema.whatsappAccount).orderBy(desc(schema.whatsappAccount.id)).limit(1);
  return rows[0] ?? null;
}

export function graphConfigFor(account: Pick<schema.WhatsappAccount, "encryptedToken">): GraphConfig {
  return { version: env().GRAPH_API_VERSION, token: decryptSecret(account.encryptedToken, env().TOKEN_ENCRYPTION_KEY) };
}

/** Active account + decrypted Graph config, or throws a friendly error. */
export async function requireAccount(): Promise<{ account: schema.WhatsappAccount; cfg: GraphConfig }> {
  const account = await getActiveAccount();
  if (!account) throw new Error("WhatsApp is not connected yet. Go to Connect.");
  return { account, cfg: graphConfigFor(account) };
}

export type OnboardingResult = {
  accountId: number;
  wabaId: string;
  phoneNumberId: string;
  isOnBizApp: boolean | null;
  steps: Array<{ step: string; ok: boolean; detail?: string }>;
};

/**
 * Server half of Embedded Signup for a WhatsApp Business app (coexistence) number:
 *  1. exchange code -> business token (code TTL is 5 minutes)
 *  2. store token encrypted
 *  3. subscribe our app to the WABA's webhooks
 *  4. read phone number details (is_on_biz_app / platform_type)
 *  5. coexistence: start contacts sync, then history sync (once each, within 24h)
 * Deliberately NO /register call: coexistence numbers are already registered and
 * the docs say to skip it.
 */
export async function completeOnboarding(code: string, assets: OnboardingAssets, rawSession: unknown): Promise<OnboardingResult> {
  const e = env();
  const base = { version: e.GRAPH_API_VERSION };
  const steps: OnboardingResult["steps"] = [];

  const { access_token } = await exchangeCodeForToken(base, { appId: e.META_APP_ID, appSecret: e.META_APP_SECRET, code });
  steps.push({ step: "Exchanged code for business token", ok: true });
  const cfg: GraphConfig = { ...base, token: access_token };

  let { wabaId, phoneNumberId } = assets;
  if (!wabaId) {
    // Session-info event missed: recover the WABA id from the token's granular scopes.
    const dbg = await debugToken(base, { inputToken: access_token, appId: e.META_APP_ID, appSecret: e.META_APP_SECRET });
    wabaId =
      dbg.data.granular_scopes?.find((s) => s.scope === "whatsapp_business_management")?.target_ids?.[0] ?? null;
    steps.push({ step: "Recovered WABA id from token", ok: !!wabaId });
  }
  if (!wabaId) throw new Error("Could not determine the WhatsApp Business Account id from Embedded Signup.");
  if (!phoneNumberId) {
    const nums = await listWabaPhoneNumbers(cfg, wabaId);
    phoneNumberId = nums.data[0]?.id ?? null;
    steps.push({ step: "Recovered phone number id from WABA", ok: !!phoneNumberId });
  }
  if (!phoneNumberId) throw new Error("Could not determine the business phone number id.");

  // Retire any previous connection and store the new one.
  await db()
    .update(schema.whatsappAccount)
    .set({ state: "disconnected" })
    .where(ne(schema.whatsappAccount.state, "disconnected"));
  const [row] = await db()
    .insert(schema.whatsappAccount)
    .values({
      wabaId,
      phoneNumberId,
      businessId: assets.businessId,
      isOnBizApp: assets.isOnBizApp,
      encryptedToken: encryptSecret(access_token, e.TOKEN_ENCRYPTION_KEY),
      sessionInfo: rawSession as object,
      state: "pending",
    })
    .returning();
  if (!row) throw new Error("failed to store account");
  steps.push({ step: "Stored encrypted token", ok: true });

  await subscribeAppToWaba(cfg, wabaId);
  await db().update(schema.whatsappAccount).set({ subscribedAt: new Date() }).where(eq(schema.whatsappAccount.id, row.id));
  steps.push({ step: "Subscribed app to WABA webhooks", ok: true });

  let isOnBizApp = assets.isOnBizApp;
  try {
    const info = await getPhoneNumber(cfg, phoneNumberId);
    isOnBizApp = info.is_on_biz_app ?? isOnBizApp;
    await db()
      .update(schema.whatsappAccount)
      .set({
        displayPhoneNumber: info.display_phone_number ?? null,
        verifiedName: info.verified_name ?? null,
        qualityRating: info.quality_rating ?? null,
        messagingLimitTier: info.whatsapp_business_manager_messaging_limit ?? null,
        isOnBizApp,
      })
      .where(eq(schema.whatsappAccount.id, row.id));
    steps.push({
      step: "Read phone number",
      ok: true,
      detail: `is_on_biz_app=${String(info.is_on_biz_app)}, platform_type=${info.platform_type ?? "?"}`,
    });
  } catch (err) {
    steps.push({ step: "Read phone number", ok: false, detail: (err as Error).message });
  }

  await db()
    .update(schema.whatsappAccount)
    .set({ state: "connected", onboardedAt: new Date() })
    .where(eq(schema.whatsappAccount.id, row.id));

  if (isOnBizApp !== false) {
    // Must happen within 24h of onboarding; do it immediately. Contacts first, then history.
    for (const type of ["smb_app_state_sync", "history"] as const) {
      const r = await startSync(row.id, type);
      steps.push({ step: type === "history" ? "Started history sync" : "Started contacts sync", ok: r.ok, detail: r.detail });
    }
  } else {
    steps.push({ step: "Coexistence sync", ok: true, detail: "Skipped: number is not on the WhatsApp Business app" });
  }

  log.info("onboarding complete", { accountId: row.id, isOnBizApp });
  return { accountId: row.id, wabaId, phoneNumberId, isOnBizApp, steps };
}

/**
 * Starts one coexistence sync. Guarded so it is only ever requested once successfully:
 * Meta allows exactly one call per type (2593107) within 24h of onboarding (2593108).
 */
export async function startSync(accountId: number, type: SmbSyncType): Promise<{ ok: boolean; detail?: string }> {
  const [acct] = await db().select().from(schema.whatsappAccount).where(eq(schema.whatsappAccount.id, accountId)).limit(1);
  if (!acct) return { ok: false, detail: "account not found" };
  const already = type === "history" ? acct.historySyncRequestId : acct.contactsSyncRequestId;
  if (already) return { ok: true, detail: `already requested (request_id ${already})` };
  if (acct.onboardedAt && Date.now() - acct.onboardedAt.getTime() > SYNC_WINDOW_MS) {
    return { ok: false, detail: "More than 24h since onboarding; Meta no longer allows this sync." };
  }

  const cfg = graphConfigFor(acct);
  try {
    const res = await requestSmbAppDataSync(cfg, acct.phoneNumberId, type);
    await db()
      .update(schema.whatsappAccount)
      .set(
        type === "history"
          ? { historySyncRequestId: res.request_id, historySyncRequestedAt: new Date(), historySyncError: null, historySyncProgress: 0 }
          : { contactsSyncRequestId: res.request_id, contactsSyncRequestedAt: new Date(), contactsSyncError: null },
      )
      .where(eq(schema.whatsappAccount.id, accountId));
    return { ok: true, detail: `request_id ${res.request_id}` };
  } catch (err) {
    const msg = err instanceof GraphError ? `${err.code ?? ""} ${err.message}`.trim() : (err as Error).message;
    // 2593107 = already synced once. Record so the UI never offers it again.
    const alreadyDone = err instanceof GraphError && err.code === 2593107;
    await db()
      .update(schema.whatsappAccount)
      .set(
        type === "history"
          ? { historySyncError: msg, ...(alreadyDone ? { historySyncRequestId: "already-requested" } : {}) }
          : { contactsSyncError: msg, ...(alreadyDone ? { contactsSyncRequestId: "already-requested" } : {}) },
      )
      .where(eq(schema.whatsappAccount.id, accountId));
    return { ok: false, detail: msg };
  }
}
