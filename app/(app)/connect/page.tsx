import { env } from "@/lib/env";
import { ConnectClient } from "./connect-client";

export default function ConnectPage() {
  const e = env();
  // Public values only (app id and config id are visible in the browser by design).
  return <ConnectClient appId={e.META_APP_ID} configId={e.META_ES_CONFIG_ID} graphVersion={e.GRAPH_API_VERSION} />;
}
