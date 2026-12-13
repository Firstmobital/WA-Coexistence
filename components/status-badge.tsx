import { Badge, type BadgeProps } from "@/components/ui/badge";

const JOB: Record<string, BadgeProps["variant"]> = {
  queued: "secondary",
  sending: "info",
  sent: "info",
  delivered: "success",
  read: "success",
  failed: "danger",
  cancelled: "outline",
};

export function JobStatusBadge({ status }: { status: string | null | undefined }) {
  if (!status) return <span className="text-xs text-muted-foreground">never sent</span>;
  return <Badge variant={JOB[status] ?? "secondary"}>{status}</Badge>;
}

export function RsvpBadge({ status }: { status: string }) {
  const v: BadgeProps["variant"] = status === "attending" ? "success" : status === "declined" ? "danger" : "secondary";
  return <Badge variant={v}>{status === "pending" ? "no response" : status}</Badge>;
}
