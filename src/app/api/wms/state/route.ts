import { NextResponse } from "next/server";
import { fetchScopedSupabaseContext } from "@/lib/supabase/queries";

export async function GET() {
  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE !== "supabase") {
    return NextResponse.json({ ok: true, mode: "prototype" });
  }

  const ctx = await fetchScopedSupabaseContext();
  if (!ctx.ok) {
    return NextResponse.json(
      { ok: false, message: ctx.message },
      { status: ctx.status }
    );
  }

  return NextResponse.json({
    ok: true,
    currentUser: ctx.currentUser,
    state: ctx.state,
  });
}
