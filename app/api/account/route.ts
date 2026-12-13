import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/api";
import { getAccountStatus } from "@/lib/whatsapp/status";

export const GET = adminRoute(async (req) => {
  const live = new URL(req.url).searchParams.get("live") === "1";
  return NextResponse.json(await getAccountStatus({ live }));
});
