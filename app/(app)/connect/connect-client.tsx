"use client";

import Script from "next/script";
import { useCallback, useEffect, useRef, useState } from "react";
import { SyncStatusCard } from "@/components/sync-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { AccountStatus } from "@/lib/whatsapp/status";

type FBLoginResponse = { authResponse?: { code?: string } | null; status?: string };
type FBStatic = {
  init(opts: { appId: string; autoLogAppEvents?: boolean; xfbml?: boolean; version: string }): void;
  login(cb: (r: FBLoginResponse) => void, opts: Record<string, unknown>): void;
};
declare global {
  interface Window {
    FB?: FBStatic;
    fbAsyncInit?: () => void;
  }
}

type Step = { step: string; ok: boolean; detail?: string };

export function ConnectClient({ appId, configId, graphVersion }: { appId: string; configId: string; graphVersion: string }) {
  const [sdkReady, setSdkReady] = useState(false);
  const [phase, setPhase] = useState<"idle" | "flow" | "finishing" | "done" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [status, setStatus] = useState<AccountStatus | null>(null);
  const sessionInfo = useRef<unknown>(null);
  const code = useRef<string | null>(null);
  const submitted = useRef(false);

  const refresh = useCallback(async () => {
    const r = await fetch("/api/account", { cache: "no-store" });
    if (r.ok) setStatus((await r.json()) as AccountStatus);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // FB SDK init: the SDK calls window.fbAsyncInit once loaded; if it's already loaded, init now.
  useEffect(() => {
    window.fbAsyncInit = () => {
      window.FB?.init({ appId, autoLogAppEvents: true, xfbml: true, version: graphVersion });
      setSdkReady(true);
    };
    if (window.FB) window.fbAsyncInit();
  }, [appId, graphVersion]);

  // Poll sync progress while it's in flight.
  useEffect(() => {
    const h = status?.account?.history;
    const inFlight = status?.connected && h?.requestId && !h.declined && (h.progress ?? 0) < 100;
    if (!inFlight && phase !== "done") return;
    const t = setInterval(() => void refresh(), 5000);
    return () => clearInterval(t);
  }, [status, phase, refresh]);

  const submit = useCallback(async () => {
    if (submitted.current || !code.current) return;
    submitted.current = true;
    setPhase("finishing");
    setMessage("Connecting your number… keep the WhatsApp Business app open on your phone.");
    const res = await fetch("/api/onboarding/complete", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: code.current, sessionInfo: sessionInfo.current ?? undefined }),
    });
    const j = (await res.json().catch(() => ({}))) as { steps?: Step[]; error?: string; graph?: { code?: number } };
    if (!res.ok) {
      setPhase("error");
      setMessage(`${j.error ?? "Onboarding failed"}${j.graph?.code ? ` (Meta error ${j.graph.code})` : ""}`);
      submitted.current = false;
      return;
    }
    setSteps(j.steps ?? []);
    setPhase("done");
    setMessage("Connected. Contact and history sync has started; keep the Business app open until it finishes.");
    void refresh();
  }, [refresh]);

  // Session-info listener (asset ids). May arrive before or after the login callback.
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (!event.origin.endsWith("facebook.com")) return;
      try {
        const data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
        if (data?.type !== "WA_EMBEDDED_SIGNUP") return;
        if (data.event === "CANCEL") {
          setPhase("error");
          setMessage(`Signup cancelled at step: ${data.data?.current_step ?? "unknown"}`);
          return;
        }
        if (data.event === "ERROR") {
          setPhase("error");
          setMessage(`Signup error ${data.data?.error_code ?? ""}: ${data.data?.error_message ?? "unknown"}`);
          return;
        }
        sessionInfo.current = data;
        if (code.current) void submit();
      } catch {
        /* non-JSON messages from the SDK: ignore */
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [submit]);

  function launch() {
    if (!window.FB) return;
    setPhase("flow");
    setMessage(null);
    setSteps([]);
    sessionInfo.current = null;
    code.current = null;
    submitted.current = false;
    window.FB.login(
      (response) => {
        const c = response.authResponse?.code;
        if (!c) {
          setPhase((p) => (p === "error" ? p : "error"));
          setMessage((m) => m ?? "The signup window closed without finishing. Click Finish on the last screen.");
          return;
        }
        code.current = c;
        // Code TTL is 5 minutes. Give the session-info event a moment, then submit regardless
        // (the server can recover the WABA id from the token).
        if (sessionInfo.current) void submit();
        else setTimeout(() => void submit(), 2500);
      },
      {
        config_id: configId,
        response_type: "code",
        override_default_response_type: true,
        // Embedded Signup v5: WhatsApp Business app (coexistence) onboarding is on by default.
        extras: { version: "v5", setup: {} },
      },
    );
  }

  const connected = status?.connected;

  return (
    <div className="space-y-6">
      <Script src="https://connect.facebook.net/en_US/sdk.js" strategy="afterInteractive" crossOrigin="anonymous" />

      <div>
        <h1 className="text-2xl font-semibold">Connect WhatsApp</h1>
        <p className="text-sm text-muted-foreground">
          One-time setup. Connects your existing WhatsApp Business app number to the Cloud API (coexistence). Your phone keeps
          working as normal.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{connected ? "Reconnect" : "Before you start"}</CardTitle>
          <CardDescription>
            {connected
              ? "You're already connected. Only reconnect if you disconnected from the Business app or the token stopped working."
              : "Have your phone in hand with the WhatsApp Business app open."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <ol className="list-decimal space-y-1 pl-5">
            <li>Update the WhatsApp Business app to version 2.24.17 or later.</li>
            <li>Click the button below and log in with the Facebook account that owns your business portfolio.</li>
            <li>Enter the number that's already on your WhatsApp Business app.</li>
            <li>
              In the Business app, open the message from &quot;Facebook Business&quot;, tap <b>Connect</b>, then{" "}
              <b>Connect to the Business Platform</b>, choose whether to share chat history, and enter the code shown.
            </li>
            <li>
              Finish the flow and click <b>Finish</b> on the last screen. Keep the Business app open while the sync runs.
            </li>
          </ol>
          <Button onClick={launch} disabled={!sdkReady || phase === "flow" || phase === "finishing"}>
            {!sdkReady ? "Loading Facebook SDK…" : phase === "flow" ? "Signup window open…" : "Connect with Facebook"}
          </Button>
          {message ? (
            <p className={phase === "error" ? "text-destructive" : "text-muted-foreground"}>{message}</p>
          ) : null}
          {steps.length ? (
            <ul className="space-y-1">
              {steps.map((s, i) => (
                <li key={i}>
                  {s.ok ? "✅" : "⚠️"} {s.step}
                  {s.detail ? <span className="text-muted-foreground"> · {s.detail}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </CardContent>
      </Card>

      {status?.account ? <SyncStatusCard status={status} onChanged={refresh} /> : null}
    </div>
  );
}
