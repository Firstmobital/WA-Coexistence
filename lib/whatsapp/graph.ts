/**
 * The ONLY module that talks to graph.facebook.com.
 *
 * Every function takes explicit config (version, token, ids) so it is testable without env,
 * and every error is normalised into GraphError.
 */

export type GraphConfig = {
  version: string; // e.g. "v27.0"
  token: string; // business integration system user token (never logged)
  fetchImpl?: typeof fetch;
  baseUrl?: string; // override for tests
};

export class GraphError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: number | null,
    public readonly subcode: number | null,
    public readonly type: string | null,
    public readonly title: string | null,
    public readonly details: string | null,
    public readonly fbtraceId: string | null,
  ) {
    super(message);
    this.name = "GraphError";
  }
}

type GraphErrorBody = {
  error?: {
    message?: string;
    type?: string;
    code?: number;
    error_subcode?: number;
    error_user_title?: string;
    error_user_msg?: string;
    error_data?: { details?: string } | string;
    fbtrace_id?: string;
  };
};

export function parseGraphError(status: number, body: unknown): GraphError {
  const e = (body as GraphErrorBody | null)?.error;
  const details =
    typeof e?.error_data === "string" ? e.error_data : (e?.error_data?.details ?? e?.error_user_msg ?? null);
  return new GraphError(
    e?.message ?? `Graph API HTTP ${status}`,
    status,
    typeof e?.code === "number" ? e.code : null,
    typeof e?.error_subcode === "number" ? e.error_subcode : null,
    e?.type ?? null,
    e?.error_user_title ?? null,
    details,
    e?.fbtrace_id ?? null,
  );
}

const DEFAULT_BASE = "https://graph.facebook.com";

async function request<T>(
  cfg: Pick<GraphConfig, "version" | "fetchImpl" | "baseUrl"> & { token?: string; authScheme?: "Bearer" | "OAuth" },
  method: "GET" | "POST" | "DELETE",
  path: string,
  opts: { query?: Record<string, string | number | undefined>; json?: unknown; body?: BodyInit; headers?: Record<string, string> } = {},
): Promise<T> {
  const url = new URL(`${cfg.baseUrl ?? DEFAULT_BASE}/${cfg.version}/${path.replace(/^\//, "")}`);
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));

  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (cfg.token) headers.Authorization = `${cfg.authScheme ?? "Bearer"} ${cfg.token}`;
  let body: BodyInit | undefined = opts.body;
  if (opts.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.json);
  }

  const f = cfg.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await f(url, { method, headers, body, cache: "no-store" });
  } catch (err) {
    // Network failure: treat as retryable 5xx-ish.
    throw new GraphError(`Network error calling Graph API: ${(err as Error).message}`, 0, null, null, "network", null, null, null);
  }
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!res.ok || (parsed && typeof parsed === "object" && "error" in parsed)) {
    throw parseGraphError(res.status, parsed);
  }
  return parsed as T;
}

/* ================================================================ onboarding */

/** Exchange the Embedded Signup code (TTL 5 min) for a business integration token. Server-side only. */
export async function exchangeCodeForToken(
  cfg: Omit<GraphConfig, "token">,
  args: { appId: string; appSecret: string; code: string },
): Promise<{ access_token: string; token_type?: string }> {
  return request(cfg, "GET", "oauth/access_token", {
    query: { client_id: args.appId, client_secret: args.appSecret, code: args.code },
  });
}

export async function subscribeAppToWaba(cfg: GraphConfig, wabaId: string): Promise<{ success: boolean }> {
  return request(cfg, "POST", `${wabaId}/subscribed_apps`);
}

export async function listSubscribedApps(cfg: GraphConfig, wabaId: string) {
  return request<{ data: Array<{ whatsapp_business_api_data?: { id?: string; name?: string } }> }>(
    cfg,
    "GET",
    `${wabaId}/subscribed_apps`,
  );
}

export type SmbSyncType = "smb_app_state_sync" | "history";

/**
 * Coexistence only. Each sync type can be requested ONCE, within 24h of onboarding
 * (errors 2593107 / 2593108 otherwise).
 */
export async function requestSmbAppDataSync(
  cfg: GraphConfig,
  phoneNumberId: string,
  syncType: SmbSyncType,
): Promise<{ messaging_product: "whatsapp"; request_id: string }> {
  return request(cfg, "POST", `${phoneNumberId}/smb_app_data`, {
    json: { messaging_product: "whatsapp", sync_type: syncType },
  });
}

/** Fallback when the session-info event was missed: find shared WABA ids from the token's granular scopes. */
export async function debugToken(
  cfg: Omit<GraphConfig, "token">,
  args: { inputToken: string; appId: string; appSecret: string },
): Promise<{ data: { granular_scopes?: Array<{ scope: string; target_ids?: string[] }>; is_valid?: boolean; expires_at?: number } }> {
  return request(cfg, "GET", "debug_token", {
    query: { input_token: args.inputToken, access_token: `${args.appId}|${args.appSecret}` },
  });
}

export async function listWabaPhoneNumbers(cfg: GraphConfig, wabaId: string) {
  return request<{ data: Array<{ id: string; display_phone_number?: string; verified_name?: string }> }>(
    cfg,
    "GET",
    `${wabaId}/phone_numbers`,
    { query: { fields: "id,display_phone_number,verified_name" } },
  );
}

export type PhoneNumberInfo = {
  id: string;
  display_phone_number?: string;
  verified_name?: string;
  quality_rating?: string;
  whatsapp_business_manager_messaging_limit?: string;
  is_on_biz_app?: boolean;
  platform_type?: string;
  status?: string;
  name_status?: string;
  code_verification_status?: string;
  throughput?: { level?: string };
};

export const PHONE_FIELDS = [
  "display_phone_number",
  "verified_name",
  "quality_rating",
  // messaging_limit_tier is deprecated; this is its replacement.
  "whatsapp_business_manager_messaging_limit",
  "is_on_biz_app",
  "platform_type",
  "status",
  "code_verification_status",
  "throughput",
].join(",");

export async function getPhoneNumber(cfg: GraphConfig, phoneNumberId: string): Promise<PhoneNumberInfo> {
  return request(cfg, "GET", phoneNumberId, { query: { fields: PHONE_FIELDS } });
}

export async function getWaba(cfg: GraphConfig, wabaId: string) {
  return request<{ id: string; name?: string; currency?: string; timezone_id?: string; message_template_namespace?: string }>(
    cfg,
    "GET",
    wabaId,
    { query: { fields: "id,name,currency,timezone_id,message_template_namespace" } },
  );
}

/* ================================================================== templates */

export type TemplateComponentInput = Record<string, unknown>;

export async function createMessageTemplate(
  cfg: GraphConfig,
  wabaId: string,
  body: {
    name: string;
    language: string;
    category: string;
    parameter_format?: "NAMED" | "POSITIONAL";
    components: TemplateComponentInput[];
  },
): Promise<{ id: string; status: string; category: string }> {
  return request(cfg, "POST", `${wabaId}/message_templates`, { json: body });
}

export type RemoteTemplate = {
  id: string;
  name: string;
  language: string;
  status: string;
  category: string;
  rejected_reason?: string;
  parameter_format?: string;
  components?: unknown[];
};

export async function listMessageTemplates(
  cfg: GraphConfig,
  wabaId: string,
  opts: { name?: string; after?: string; limit?: number } = {},
): Promise<{ data: RemoteTemplate[]; paging?: { cursors?: { after?: string }; next?: string } }> {
  return request(cfg, "GET", `${wabaId}/message_templates`, {
    query: {
      fields: "id,name,language,status,category,rejected_reason,parameter_format,components",
      limit: opts.limit ?? 100,
      name: opts.name,
      after: opts.after,
    },
  });
}

export async function getMessageTemplate(cfg: GraphConfig, templateId: string): Promise<RemoteTemplate> {
  return request(cfg, "GET", templateId, {
    query: { fields: "id,name,language,status,category,rejected_reason,parameter_format,components" },
  });
}

/* ============================================================ resumable upload */

/**
 * Resumable Upload API -> file handle ("h") for `header_handle` in template creation.
 * Step 1: POST /{app_id}/uploads ; Step 2: POST /upload:{session} with file_offset header.
 */
export async function resumableUpload(
  cfg: GraphConfig,
  args: { appId: string; fileName: string; fileType: string; data: Uint8Array },
): Promise<{ handle: string }> {
  const session = await request<{ id: string }>(cfg, "POST", `${args.appId}/uploads`, {
    query: { file_name: args.fileName, file_length: args.data.byteLength, file_type: args.fileType },
  });
  if (!session.id?.startsWith("upload:")) throw new GraphError("Unexpected upload session id", 500, null, null, null, null, null, null);

  // Docs: the token MUST be in the header for this call, with the "OAuth" scheme.
  const result = await request<{ h: string }>({ ...cfg, authScheme: "OAuth" }, "POST", session.id, {
    headers: { file_offset: "0" },
    body: args.data as unknown as BodyInit,
  });
  if (!result.h) throw new GraphError("Upload returned no handle", 500, null, null, null, null, null, null);
  return { handle: result.h };
}

/* ==================================================================== messages */

export type SendMessageResponse = {
  messaging_product: "whatsapp";
  contacts?: Array<{ input: string; wa_id: string }>;
  messages: Array<{ id: string; message_status?: string }>;
};

export async function sendMessage(
  cfg: GraphConfig,
  phoneNumberId: string,
  payload: Record<string, unknown>,
): Promise<SendMessageResponse> {
  return request(cfg, "POST", `${phoneNumberId}/messages`, { json: payload });
}

/** Upload media for sending (returns a media id usable as `image.id` etc). */
export async function uploadMedia(
  cfg: GraphConfig,
  phoneNumberId: string,
  file: { data: Uint8Array; type: string; name: string },
): Promise<{ id: string }> {
  const form = new FormData();
  form.set("messaging_product", "whatsapp");
  form.set("type", file.type);
  form.set("file", new Blob([file.data as unknown as BlobPart], { type: file.type }), file.name);
  return request(cfg, "POST", `${phoneNumberId}/media`, { body: form });
}
