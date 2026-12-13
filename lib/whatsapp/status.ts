import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getLatestAccount, graphConfigFor, SYNC_WINDOW_MS } from "@/lib/whatsapp/account";
import { getPhoneNumber, getWaba, GraphError, type PhoneNumberInfo } from "@/lib/whatsapp/graph";

export type AccountStatus = {
  connected: boolean;
  account: null | {
    state: string;
    wabaId: string;
    phoneNumberId: string;
    businessId: string | null;
    displayPhoneNumber: string | null;
    verifiedName: string | null;
    onboardedAt: string | null;
    syncWindowEndsAt: string | null;
    lastAccountEvent: string | null;
    lastAccountEventAt: string | null;
    disconnectionReason: string | null;
    contacts: { requestId: string | null; requestedAt: string | null; error: string | null; count: number };
    history: { requestId: string | null; requestedAt: string | null; error: string | null; progress: number | null; declined: boolean };
  };
  live: null | (PhoneNumberInfo & { waba_name?: string; currency?: string });
  liveError: string | null;
};

/** Account row + live Graph data (quality rating, messaging limit, coexistence state). */
export async function getAccountStatus(opts: { live: boolean }): Promise<AccountStatus> {
  const a = await getLatestAccount();
  if (!a) return { connected: false, account: null, live: null, liveError: null };

  let live: AccountStatus["live"] = null;
  let liveError: string | null = null;
  if (opts.live && a.state !== "disconnected") {
    try {
      const cfg = graphConfigFor(a);
      const [p, w] = await Promise.all([getPhoneNumber(cfg, a.phoneNumberId), getWaba(cfg, a.wabaId).catch(() => null)]);
      live = { ...p, waba_name: w?.name, currency: w?.currency };
      // Cache a few fields for places that don't call Graph.
      await db()
        .update(schema.whatsappAccount)
        .set({
          qualityRating: p.quality_rating ?? a.qualityRating,
          messagingLimitTier: p.whatsapp_business_manager_messaging_limit ?? a.messagingLimitTier,
          displayPhoneNumber: p.display_phone_number ?? a.displayPhoneNumber,
          verifiedName: p.verified_name ?? a.verifiedName,
          isOnBizApp: p.is_on_biz_app ?? a.isOnBizApp,
        })
        .where(eq(schema.whatsappAccount.id, a.id));
    } catch (e) {
      liveError = e instanceof GraphError ? `${e.code ?? e.status}: ${e.message}` : (e as Error).message;
    }
  }

  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  return {
    connected: a.state === "connected",
    account: {
      state: a.state,
      wabaId: a.wabaId,
      phoneNumberId: a.phoneNumberId,
      businessId: a.businessId,
      displayPhoneNumber: a.displayPhoneNumber,
      verifiedName: a.verifiedName,
      onboardedAt: iso(a.onboardedAt),
      syncWindowEndsAt: a.onboardedAt ? new Date(a.onboardedAt.getTime() + SYNC_WINDOW_MS).toISOString() : null,
      lastAccountEvent: a.lastAccountEvent,
      lastAccountEventAt: iso(a.lastAccountEventAt),
      disconnectionReason: a.disconnectionReason,
      contacts: {
        requestId: a.contactsSyncRequestId,
        requestedAt: iso(a.contactsSyncRequestedAt),
        error: a.contactsSyncError,
        count: a.contactsSyncedCount,
      },
      history: {
        requestId: a.historySyncRequestId,
        requestedAt: iso(a.historySyncRequestedAt),
        error: a.historySyncError,
        progress: a.historySyncProgress,
        declined: a.historySyncDeclined,
      },
    },
    live,
    liveError,
  };
}
