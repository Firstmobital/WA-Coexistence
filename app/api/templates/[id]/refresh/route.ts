import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/api";
import { refreshTemplate } from "@/lib/template-service";

type Ctx = { params: Promise<{ id: string }> };

export const POST = adminRoute<Ctx>(async (_req, { params }) => {
  const { id } = await params;
  return NextResponse.json(await refreshTemplate(id));
});
