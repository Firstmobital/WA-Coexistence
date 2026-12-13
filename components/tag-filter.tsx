"use client";

import { usePathname, useRouter } from "next/navigation";
import { Select } from "@/components/ui/input";

export function TagFilter({ tags, value }: { tags: string[]; value: string }) {
  const router = useRouter();
  const pathname = usePathname();
  return (
    <Select
      className="w-44"
      value={value}
      onChange={(e) => router.push(e.target.value ? `${pathname}?tag=${encodeURIComponent(e.target.value)}` : pathname)}
    >
      <option value="">All tags</option>
      {tags.map((t) => (
        <option key={t}>{t}</option>
      ))}
    </Select>
  );
}
