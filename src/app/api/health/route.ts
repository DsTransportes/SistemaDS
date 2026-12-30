import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "ds-transportes-wms",
    mode:
      process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE === "supabase"
        ? "supabase"
        : "prototype",
    timestamp: new Date().toISOString(),
  });
}
