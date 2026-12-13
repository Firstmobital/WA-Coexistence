import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/api";
import { syncAllTemplates } from "@/lib/template-service";

export const maxDuration = 60;

export const POST = adminRoute(async () => NextResponse.json(await syncAllTemplates()));
