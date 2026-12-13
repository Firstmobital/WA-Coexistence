import { desc, eq } from "drizzle-orm";
import Link from "next/link";
import { db, schema } from "@/db";
import { CampaignProgress } from "@/components/progress";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { campaignCounts } from "@/lib/campaigns";
import { formatDateTime } from "@/lib/utils";

export default async function CampaignsPage() {
  const rows = await db()
    .select({ c: schema.campaigns, templateName: schema.templates.name })
    .from(schema.campaigns)
    .leftJoin(schema.templates, eq(schema.templates.id, schema.campaigns.templateId))
    .orderBy(desc(schema.campaigns.createdAt));
  const counts = await campaignCounts();
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Campaigns</h1>
        <Button asChild>
          <Link href="/campaigns/new">New campaign</Link>
        </Button>
      </div>
      {rows.length === 0 ? <p className="text-muted-foreground">No campaigns yet.</p> : null}
      <div className="grid gap-3">
        {rows.map(({ c, templateName }) => (
          <Link key={c.id} href={`/campaigns/${c.id}`}>
            <Card className="transition-colors hover:bg-muted/40">
              <CardContent className="space-y-2 pt-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-medium">{c.name}</span>{" "}
                    <span className="text-sm text-muted-foreground">· {templateName}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {c.dryRun ? <Badge variant="warning">dry-run</Badge> : null}
                    <Badge variant={c.status === "running" ? "info" : c.status === "completed" ? "success" : c.status === "paused" ? "warning" : "secondary"}>
                      {c.status}
                    </Badge>
                    <span className="text-xs text-muted-foreground">{formatDateTime(c.launchedAt ?? c.createdAt)}</span>
                  </div>
                </div>
                {c.status !== "draft" ? <CampaignProgress counts={counts[c.id] ?? null} /> : null}
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
