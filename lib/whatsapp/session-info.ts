import { z } from "zod";

/**
 * Embedded Signup session-info message event (window "message" from *.facebook.com).
 *
 * v5 (current): data.messaging_account_ids[], data.phone_number_id, data.is_on_biz_app, data.business_id
 *   event = FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING when is_on_biz_app, else FINISH
 * v4 / sessionInfoVersion 3: data.waba_id, data.phone_number_id, data.business_id
 */
const finishData = z
  .object({
    phone_number_id: z.string().optional(),
    waba_id: z.string().optional(),
    messaging_account_ids: z.array(z.string()).optional(),
    primary_waac_ids: z.array(z.string()).optional(),
    business_id: z.string().optional(),
    is_on_biz_app: z.boolean().optional(),
  })
  .passthrough();

export const SessionInfoSchema = z.discriminatedUnion("event", [
  z.object({ type: z.literal("WA_EMBEDDED_SIGNUP"), event: z.literal("FINISH"), data: finishData }),
  z.object({
    type: z.literal("WA_EMBEDDED_SIGNUP"),
    event: z.literal("FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"),
    data: finishData,
  }),
  z.object({ type: z.literal("WA_EMBEDDED_SIGNUP"), event: z.literal("FINISH_ONLY_WABA"), data: finishData }),
  z.object({
    type: z.literal("WA_EMBEDDED_SIGNUP"),
    event: z.literal("CANCEL"),
    data: z.object({ current_step: z.string().optional() }).passthrough(),
  }),
  z.object({
    type: z.literal("WA_EMBEDDED_SIGNUP"),
    event: z.literal("ERROR"),
    data: z
      .object({ error_message: z.string().optional(), error_code: z.union([z.string(), z.number()]).optional() })
      .passthrough(),
  }),
]);

export type SessionInfo = z.infer<typeof SessionInfoSchema>;

export type OnboardingAssets = {
  wabaId: string | null;
  phoneNumberId: string | null;
  businessId: string | null;
  isOnBizApp: boolean | null;
  event: string;
};

export function extractAssets(info: SessionInfo): OnboardingAssets {
  if (info.event === "CANCEL" || info.event === "ERROR") {
    return { wabaId: null, phoneNumberId: null, businessId: null, isOnBizApp: null, event: info.event };
  }
  const d = info.data;
  return {
    wabaId: d.messaging_account_ids?.[0] ?? d.waba_id ?? null,
    phoneNumberId: d.phone_number_id ?? null,
    businessId: d.business_id ?? null,
    isOnBizApp:
      typeof d.is_on_biz_app === "boolean"
        ? d.is_on_biz_app
        : info.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"
          ? true
          : null,
    event: info.event,
  };
}
