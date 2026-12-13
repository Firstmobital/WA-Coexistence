import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { followUpList } from "@/lib/followup";
import { distinctTags } from "@/lib/guests";
import { waMeLink } from "@/lib/phone";
import { formatDateTime } from "@/lib/utils";
import { TagFilter } from "@/components/tag-filter";

export default async function FollowUpPage({ searchParams }: { searchParams: Promise<{ tag?: string }> }) {
  const { tag } = await searchParams;
  const [rows, tags] = await Promise.all([followUpList({ tag }), distinctTags()]);
  const pending = rows.filter((r) => !r.manualEchoAt).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">Needs manual follow-up</h1>
          <p className="text-sm text-muted-foreground">
            Meta didn&apos;t deliver these. Tap a number to open the chat on your phone (WhatsApp Business app) and send by
            hand. Messages you send from the app are detected automatically. {pending} still to do.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <TagFilter tags={tags} value={tag ?? ""} />
          <Button variant="outline" asChild>
            <a href={`/api/follow-up/export${tag ? `?tag=${encodeURIComponent(tag)}` : ""}`}>Export CSV</a>
          </Button>
        </div>
      </div>
      <Card>
        <Table>
          <THead>
            <TR>
              <TH>Guest</TH>
              <TH>Open chat</TH>
              <TH>Why</TH>
              <TH>Campaign</TH>
              <TH>Manual send</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={r.jobId} className={r.manualEchoAt ? "opacity-60" : ""}>
                <TD>
                  <div className="font-medium">{r.guestName}</div>
                  <div className="text-xs text-muted-foreground">{r.tags.join(", ")}</div>
                </TD>
                <TD className="whitespace-nowrap">
                  <a className="font-mono text-sm text-green-700 underline dark:text-green-400" href={waMeLink(r.phoneE164)} target="_blank" rel="noreferrer">
                    {r.phoneE164}
                  </a>
                  {r.renderedBody ? (
                    <a className="ml-2 text-xs underline" href={waMeLink(r.phoneE164, r.renderedBody)} target="_blank" rel="noreferrer">
                      with text
                    </a>
                  ) : null}
                </TD>
                <TD className="max-w-md text-xs">
                  {r.errorCode === 131049 ? <Badge variant="warning">Not delivered by Meta</Badge> : null} {r.reason}
                  {r.errorCode ? <span className="text-muted-foreground"> (#{r.errorCode})</span> : null}
                </TD>
                <TD className="text-xs">{r.campaignName}</TD>
                <TD className="text-xs">
                  {r.manualEchoAt ? <Badge variant="success">sent {formatDateTime(r.manualEchoAt)}</Badge> : <span className="text-muted-foreground">not yet</span>}
                </TD>
              </TR>
            ))}
            {rows.length === 0 ? (
              <TR>
                <TD colSpan={5} className="py-8 text-center text-muted-foreground">
                  Nothing to follow up. 🎉
                </TD>
              </TR>
            ) : null}
          </TBody>
        </Table>
      </Card>
    </div>
  );
}
