/**
 * Classification of WhatsApp Cloud API error codes into what this app should do about them.
 * Source: WhatsApp error codes doc (developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes).
 */

export type ErrorKind =
  | "per_user_marketing_limit" // 131049
  | "not_on_whatsapp" // 131026
  | "invalid_number"
  | "marketing_opt_out" // 131050
  | "template_problem" // paused/disabled/not approved/param mismatch
  | "rate_limited" // retryable
  | "outside_window" // 131047
  | "payment" // 131042
  | "account_restricted"
  | "auth" // token problems
  | "server" // retryable 5xx / unknown transient
  | "uncertain" // we don't know if it was sent (worker crash mid-send)
  | "missing_data" // a template variable resolved to an empty value for this guest
  | "other";

export type ErrorInfo = {
  kind: ErrorKind;
  retryable: boolean;
  /** Human label for the UI. */
  label: string;
  /** Should this land in the "send manually from your phone" list? */
  manualFollowUp: boolean;
  /** Stop the whole campaign (nothing else will work either). */
  haltCampaign?: boolean;
};

const MAP: Record<number, ErrorInfo> = {
  131049: {
    kind: "per_user_marketing_limit",
    retryable: false,
    label: "Not delivered by Meta (per-user marketing limit). Send manually from your phone.",
    manualFollowUp: true,
  },
  131026: {
    kind: "not_on_whatsapp",
    retryable: false,
    label: "Undeliverable: number may not be on WhatsApp (or is on an old app version).",
    manualFollowUp: true,
  },
  131050: {
    kind: "marketing_opt_out",
    retryable: false,
    label: "Guest has stopped marketing messages from you. Send manually from your phone.",
    manualFollowUp: true,
  },
  131021: { kind: "invalid_number", retryable: false, label: "Recipient is your own number.", manualFollowUp: false },
  131009: { kind: "invalid_number", retryable: false, label: "Invalid parameter or phone number.", manualFollowUp: true },
  130403: { kind: "other", retryable: false, label: "You have blocked this user on WhatsApp.", manualFollowUp: false },
  131047: {
    kind: "outside_window",
    retryable: false,
    label: "Outside the 24h customer-service window: only templates can be sent.",
    manualFollowUp: true,
  },
  132000: { kind: "template_problem", retryable: false, label: "Template variable count mismatch.", manualFollowUp: false, haltCampaign: true },
  132001: { kind: "template_problem", retryable: false, label: "Template not found in this language or not approved.", manualFollowUp: false, haltCampaign: true },
  132005: { kind: "template_problem", retryable: false, label: "Translated template text too long.", manualFollowUp: false, haltCampaign: true },
  132007: { kind: "template_problem", retryable: false, label: "Template content violates policy.", manualFollowUp: false, haltCampaign: true },
  132012: { kind: "template_problem", retryable: false, label: "Template variable values formatted incorrectly.", manualFollowUp: false, haltCampaign: true },
  132015: { kind: "template_problem", retryable: false, label: "Template is paused for low quality.", manualFollowUp: false, haltCampaign: true },
  132016: { kind: "template_problem", retryable: false, label: "Template permanently disabled for low quality.", manualFollowUp: false, haltCampaign: true },
  132018: { kind: "template_problem", retryable: false, label: "Template parameter validation error.", manualFollowUp: false, haltCampaign: true },
  131053: { kind: "template_problem", retryable: false, label: "Header media could not be uploaded/fetched by Meta.", manualFollowUp: false, haltCampaign: true },
  131063: { kind: "template_problem", retryable: false, label: "Marketing templates are disabled on Cloud API for this account.", manualFollowUp: false, haltCampaign: true },
  130429: { kind: "rate_limited", retryable: true, label: "Throughput limit hit; will retry.", manualFollowUp: false },
  131056: { kind: "rate_limited", retryable: true, label: "Too many messages to this person in a short time; will retry.", manualFollowUp: false },
  80007: { kind: "rate_limited", retryable: true, label: "Account API rate limit hit; will retry.", manualFollowUp: false },
  4: { kind: "rate_limited", retryable: true, label: "App API rate limit hit; will retry.", manualFollowUp: false },
  131048: {
    kind: "rate_limited",
    retryable: false,
    label: "Spam rate limit: too many messages blocked/flagged. Check quality in WhatsApp Manager.",
    manualFollowUp: true,
    haltCampaign: true,
  },
  131064: { kind: "account_restricted", retryable: false, label: "Account limited due to template classification violations.", manualFollowUp: true, haltCampaign: true },
  131000: { kind: "server", retryable: true, label: "Unknown Meta error; will retry.", manualFollowUp: false },
  131016: { kind: "server", retryable: true, label: "Meta service temporarily unavailable; will retry.", manualFollowUp: false },
  133004: { kind: "server", retryable: true, label: "Meta server temporarily unavailable; will retry.", manualFollowUp: false },
  131057: { kind: "server", retryable: true, label: "Account in maintenance mode; will retry.", manualFollowUp: false },
  2494100: { kind: "server", retryable: true, label: "Account in maintenance mode; will retry.", manualFollowUp: false },
  131042: { kind: "payment", retryable: false, label: "Payment method problem. Add/fix billing in WhatsApp Manager.", manualFollowUp: false, haltCampaign: true },
  368: { kind: "account_restricted", retryable: false, label: "Account restricted for a policy violation.", manualFollowUp: false, haltCampaign: true },
  131031: { kind: "account_restricted", retryable: false, label: "Account restricted or locked.", manualFollowUp: false, haltCampaign: true },
  130497: { kind: "account_restricted", retryable: false, label: "Account restricted from messaging this country.", manualFollowUp: true },
  190: { kind: "auth", retryable: false, label: "Access token expired/invalid. Reconnect WhatsApp.", manualFollowUp: false, haltCampaign: true },
  131005: { kind: "auth", retryable: false, label: "Permission missing. Reconnect WhatsApp.", manualFollowUp: false, haltCampaign: true },
  10: { kind: "auth", retryable: false, label: "Permission denied. Reconnect WhatsApp.", manualFollowUp: false, haltCampaign: true },
  131045: { kind: "account_restricted", retryable: false, label: "Phone number registration error.", manualFollowUp: false, haltCampaign: true },
  133010: { kind: "account_restricted", retryable: false, label: "Phone number not registered on the platform.", manualFollowUp: false, haltCampaign: true },
};

export function classifyError(code: number | null | undefined, httpStatus?: number): ErrorInfo {
  if (code != null && MAP[code]) return MAP[code];
  if (code != null && code >= 200 && code <= 299) return MAP[10]!;
  if (httpStatus === 0 || (httpStatus != null && httpStatus >= 500)) {
    return { kind: "server", retryable: true, label: "Network/5xx error; will retry.", manualFollowUp: false };
  }
  if (httpStatus === 429) return { kind: "rate_limited", retryable: true, label: "Rate limited; will retry.", manualFollowUp: false };
  return { kind: "other", retryable: false, label: "Failed (see error message).", manualFollowUp: true };
}

export const UNCERTAIN_ERROR: ErrorInfo = {
  kind: "uncertain",
  retryable: false,
  label: "Send interrupted: may or may not have been delivered. Check the chat before resending.",
  manualFollowUp: true,
};

/** Exponential backoff with jitter: 30s, 60s, 120s, ... capped at 30 min. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = 30_000 * 2 ** Math.max(0, attempt - 1);
  const capped = Math.min(base, 30 * 60_000);
  return Math.round(capped * (0.8 + random() * 0.4));
}

/** UI label for a stored job error. */
export function describeJobError(kind: string | null, code: number | null): string {
  if (kind === "uncertain") return UNCERTAIN_ERROR.label;
  if (kind === "missing_data") return "A template variable was empty for this guest. Fix the guest data, then requeue.";
  return classifyError(code).label;
}

/** Failed kinds that are safe to put back in the queue from the UI. */
export const REQUEUEABLE_KINDS = new Set<string>([
  "server",
  "rate_limited",
  "template_problem",
  "payment",
  "auth",
  "account_restricted",
  "missing_data",
  "other",
]);
