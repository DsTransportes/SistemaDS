import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { extractRequestIp } from "@/lib/supabase/api-helpers";
import { fetchScopedSupabaseContext } from "@/lib/supabase/queries";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
};

export async function GET(request: Request) {
  const ip = extractRequestIp(request);
  const rl = checkRateLimit(`wms-state:${ip}`, 90);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: "Limite de requisições excedido." },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(rl.retryAfterSeconds),
        },
      }
    );
  }

  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE !== "supabase") {
    return NextResponse.json(
      { ok: true, mode: "prototype" },
      { headers: NO_STORE_HEADERS }
    );
  }

  const ctx = await fetchScopedSupabaseContext();
  if (!ctx.ok) {
    return NextResponse.json(
      { ok: false, message: ctx.message },
      { status: ctx.status, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      currentUser: ctx.currentUser,
      state: ctx.state,
    },
    { headers: NO_STORE_HEADERS }
  );
}
