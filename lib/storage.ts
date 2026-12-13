import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";

let client: SupabaseClient | undefined;
function sb(): SupabaseClient {
  if (!client) {
    client = createClient(env().SUPABASE_URL, env().SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}

/** Meta media limits for template headers. */
export const MEDIA_RULES = {
  IMAGE: { types: ["image/jpeg", "image/png"], maxBytes: 5 * 1024 * 1024 },
  VIDEO: { types: ["video/mp4"], maxBytes: 16 * 1024 * 1024 },
  DOCUMENT: { types: ["application/pdf"], maxBytes: 100 * 1024 * 1024 },
} as const;
export type MediaKind = keyof typeof MEDIA_RULES;

let bucketChecked = false;
/** Creates the public e-card bucket on first use if it doesn't exist. */
async function ensureBucket(): Promise<void> {
  if (bucketChecked) return;
  const bucket = env().SUPABASE_STORAGE_BUCKET;
  const { data } = await sb().storage.getBucket(bucket);
  if (!data) {
    const { error } = await sb().storage.createBucket(bucket, {
      public: true,
      fileSizeLimit: MEDIA_RULES.DOCUMENT.maxBytes,
      allowedMimeTypes: [...MEDIA_RULES.IMAGE.types, ...MEDIA_RULES.VIDEO.types, ...MEDIA_RULES.DOCUMENT.types],
    });
    if (error && !/already exists/i.test(error.message)) throw new Error(`Storage bucket: ${error.message}`);
  }
  bucketChecked = true;
}

export function safeFileName(name: string): string {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "") : "";
  const base = (dot > 0 ? name.slice(0, dot) : name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "file";
  return ext ? `${base}.${ext}` : base;
}

/** Signed URL so the browser can upload large e-cards directly (bypasses the ~4.5MB function body limit). */
export async function createSignedUpload(fileName: string): Promise<{ path: string; signedUrl: string }> {
  await ensureBucket();
  const path = `ecards/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeFileName(fileName)}`;
  const { data, error } = await sb().storage.from(env().SUPABASE_STORAGE_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw new Error(`Signed upload: ${error?.message ?? "unknown"}`);
  return { path: data.path, signedUrl: data.signedUrl };
}

export async function downloadObject(path: string): Promise<{ data: Uint8Array; type: string }> {
  const { data, error } = await sb().storage.from(env().SUPABASE_STORAGE_BUCKET).download(path);
  if (error || !data) throw new Error(`Download: ${error?.message ?? "not found"}`);
  return { data: new Uint8Array(await data.arrayBuffer()), type: data.type };
}

export function publicUrl(path: string): string {
  return sb().storage.from(env().SUPABASE_STORAGE_BUCKET).getPublicUrl(path).data.publicUrl;
}
