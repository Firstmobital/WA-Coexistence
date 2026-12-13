import Link from "next/link";
import { isDryRun } from "@/lib/settings";

export async function DryRunBanner() {
  let on = false;
  try {
    on = await isDryRun();
  } catch {
    return null;
  }
  if (!on) return null;
  return (
    <div className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-center text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
      Dry-run mode is ON: messages are rendered and logged but not sent to Meta.{" "}
      <Link href="/settings" className="underline">
        Change in Settings
      </Link>
    </div>
  );
}
