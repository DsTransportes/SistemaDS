import { NextResponse } from "next/server";
import { createWmsServerClient } from "@/lib/supabase/server";

export async function POST() {
  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE !== "supabase") {
    return NextResponse.json({ ok: true, mode: "prototype" });
  }
  const supabase = await createWmsServerClient();
  await supabase.auth.signOut();
  return NextResponse.json({ ok: true });
}
