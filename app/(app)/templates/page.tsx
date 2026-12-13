import { desc } from "drizzle-orm";
import Link from "next/link";
import { db, schema } from "@/db";
import { Button } from "@/components/ui/button";
import { TemplatesTable } from "./templates-table";

export default async function TemplatesPage() {
  const rows = await db().select().from(schema.templates).orderBy(desc(schema.templates.createdAt));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">Templates</h1>
          <p className="text-sm text-muted-foreground">
            Status updates arrive by webhook. Use Refresh if something looks stale.
          </p>
        </div>
        <Button asChild>
          <Link href="/templates/new">New template</Link>
        </Button>
      </div>
      <TemplatesTable initial={JSON.parse(JSON.stringify(rows))} />
    </div>
  );
}
