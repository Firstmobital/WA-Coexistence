import { adminRoute } from "@/lib/api";
import { toCsv } from "@/lib/csv";
import { followUpList } from "@/lib/followup";
import { waMeLink } from "@/lib/phone";

export const GET = adminRoute(async (req) => {
  const tag = new URL(req.url).searchParams.get("tag") ?? undefined;
  const rows = await followUpList({ tag });
  const csv = toCsv(
    rows.map((r) => ({
      name: r.guestName,
      phone: r.phoneE164,
      whatsapp_link: waMeLink(r.phoneE164),
      reason: r.reason,
      error_code: r.errorCode ?? "",
      campaign: r.campaignName,
      tags: r.tags,
      you_messaged_manually_at: r.manualEchoAt ?? "",
      message: r.renderedBody ?? "",
    })),
  );
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="manual-follow-up-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
});
