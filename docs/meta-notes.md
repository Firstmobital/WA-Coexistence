# Meta platform notes (checked against developers.facebook.com, Dec 2026)

These are the facts the code relies on, with sources, so they can be re-checked when Meta changes things.

| Topic | What we do | Source |
| --- | --- | --- |
| Graph API version | `GRAPH_API_VERSION=v27.0` (latest stable, released 4 Nov 2026) | graph-api/changelog |
| Embedded Signup version | `extras: { version: "v5" }`. v2/v3 were deprecated 15 Oct 2026. v5 turns WhatsApp Business app (coexistence) onboarding on by default | whatsapp/embedded-signup/versions, version-5 |
| Session info (v5) | `data.messaging_account_ids[0]` (= WABA id), `data.phone_number_id`, `data.is_on_biz_app`, `data.business_id`; event `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING`. v4 `data.waba_id` is also accepted | version-5, implementation |
| Code exchange | `GET /oauth/access_token?client_id&client_secret&code`, server-side, code TTL 5 min | onboarding-customers-as-a-tech-provider |
| Webhooks | `POST /{waba}/subscribed_apps` | same |
| Registration | **Skipped** for coexistence: "skip the phone number registration step, as the number is already registered" | onboarding-business-app-users |
| Contacts sync | `POST /{phone_number_id}/smb_app_data {messaging_product:"whatsapp", sync_type:"smb_app_state_sync"}` once, within 24h | same |
| History sync | same endpoint, `sync_type:"history"`, once, within 24h. Declined → history webhook error `2593109` | same |
| Sync errors | `2593107` already called, `2593108` outside 24h window | support/error-codes |
| Coexistence check | `GET /{phone_number_id}?fields=is_on_biz_app,platform_type` → `true` / `CLOUD_API` | onboarding-business-app-users |
| Messaging limit field | `whatsapp_business_manager_messaging_limit` (`messaging_limit_tier` is deprecated). Limits are per business portfolio | messaging-limits |
| Throughput | coexistence numbers are fixed at 20 mps; `130429` when exceeded | throughput |
| Offboarding | Deregister API does NOT work for coexistence. Business app → Settings → Account → Business Platform → Disconnect Account → `account_update` `PARTNER_REMOVED` | onboarding-business-app-users |
| Inactivity | `PARTNER_REMOVED` with reason `PRIMARY_INACTIVITY` after ~14 days without opening the Business app | same |
| Extra webhook fields | `account_update`, `history`, `smb_app_state_sync`, `smb_message_echoes` (plus `messages`, `message_template_status_update`, `template_category_update`, `phone_number_quality_update`) | same |
| Template media | Resumable Upload API: `POST /{app_id}/uploads?file_name&file_length&file_type` → `upload:<id>`; `POST /upload:<id>` with `Authorization: OAuth <token>`, `file_offset: 0` → `{h}` used as `header_handle` | graph-api/guides/upload, templates/template-media |
| Named params | `parameter_format: "NAMED"`, `body_text_named_params: [{param_name, example}]`; at send time body params carry `parameter_name` | templates/components |
| Buttons | Quick replies must be grouped together (QR, QR, URL is valid). QR label ≤ 25 chars, URL button supports one variable at the end | templates/components |
| 131049 | per-user marketing limit, arrives as a `failed` status webhook; wait ≥ 24h before any resend; repeated retries make it worse | marketing-templates/per-user-limits |
