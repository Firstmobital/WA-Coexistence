import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { env } from "@/lib/env";
import { getSettings } from "@/lib/settings";
import { formatDateTime } from "@/lib/utils";
import { getAccountStatus } from "@/lib/whatsapp/status";
import { SettingsForm } from "./settings-form";

function qualityVariant(q?: string | null) {
  if (q === "GREEN") return "success" as const;
  if (q === "YELLOW") return "warning" as const;
  if (q === "RED") return "danger" as const;
  return "secondary" as const;
}

export default async function SettingsPage() {
  const [status, settings] = await Promise.all([getAccountStatus({ live: true }), getSettings()]);
  const a = status.account;
  const live = status.live;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Settings</h1>

      <Card>
        <CardHeader>
          <CardTitle>WhatsApp account</CardTitle>
          <CardDescription>Fetched live from the Graph API ({env().GRAPH_API_VERSION}).</CardDescription>
        </CardHeader>
        <CardContent>
          {!a ? (
            <p className="text-sm text-muted-foreground">Not connected. Go to Connect.</p>
          ) : (
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <Item label="Connection state">
                <Badge variant={a.state === "connected" ? "success" : a.state === "pending" ? "warning" : "danger"}>
                  {a.state}
                </Badge>
                {a.disconnectionReason ? <span className="ml-2 text-muted-foreground">{a.disconnectionReason}</span> : null}
              </Item>
              <Item label="Number">
                {live?.display_phone_number ?? a.displayPhoneNumber ?? "—"}{" "}
                <span className="text-muted-foreground">{live?.verified_name ?? a.verifiedName ?? ""}</span>
              </Item>
              <Item label="Coexistence (Business app + Cloud API)">
                {live ? (
                  <>
                    <Badge variant={live.is_on_biz_app ? "success" : "warning"}>
                      is_on_biz_app: {String(live.is_on_biz_app ?? "unknown")}
                    </Badge>{" "}
                    <Badge variant="outline">platform: {live.platform_type ?? "?"}</Badge>
                  </>
                ) : (
                  "—"
                )}
              </Item>
              <Item label="Quality rating">
                <Badge variant={qualityVariant(live?.quality_rating)}>{live?.quality_rating ?? "—"}</Badge>
              </Item>
              <Item label="Messaging limit (portfolio, per 24h)">{live?.whatsapp_business_manager_messaging_limit ?? "—"}</Item>
              <Item label="Throughput">{live?.throughput?.level ?? "—"} (coexistence numbers are fixed at 20 msg/s)</Item>
              <Item label="WABA ID">
                <code>{a.wabaId}</code> {live?.waba_name ? <span className="text-muted-foreground">({live.waba_name})</span> : null}
              </Item>
              <Item label="Phone number ID">
                <code>{a.phoneNumberId}</code>
              </Item>
              <Item label="Connected at">{formatDateTime(a.onboardedAt)}</Item>
              <Item label="Last account event">
                {a.lastAccountEvent ? `${a.lastAccountEvent} · ${formatDateTime(a.lastAccountEventAt)}` : "—"}
              </Item>
              {status.liveError ? (
                <div className="sm:col-span-2 text-destructive">Live fetch failed: {status.liveError}</div>
              ) : null}
            </dl>
          )}
        </CardContent>
      </Card>

      <SettingsForm initial={settings} dryRunForced={env().DRY_RUN} />
    </div>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}
