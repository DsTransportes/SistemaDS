import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveNfeFromProvider } from "@/lib/nfe/nf-data-provider";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { nfeChaveSchema } from "@/lib/security/validation";
import {
  ensureSupabaseApiContext,
  extractRequestIp,
} from "@/lib/supabase/api-helpers";

const nfeLookupSchema = z.object({
  chaveAcesso: nfeChaveSchema,
  simulateFailure: z.boolean().optional(),
});

export async function POST(request: Request) {
  const ip = extractRequestIp(request);
  const rl = checkRateLimit(`nfe-lookup:${ip}`, 45);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: "Rate limit excedido na consulta de NF-e." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE === "supabase") {
    const guard = await ensureSupabaseApiContext(request, {
      rateLimitKey: "nfe-lookup-auth",
      rateLimitMax: 45,
    });
    if (!guard.ok) return guard.response;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "JSON inválido." },
      { status: 400 }
    );
  }

  const parsed = nfeLookupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message },
      { status: 400 }
    );
  }

  const result = await resolveNfeFromProvider({
    chaveAcesso: parsed.data.chaveAcesso,
    simulateFailure: Boolean(parsed.data.simulateFailure),
  });

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: 422 }
    );
  }

  return NextResponse.json({
    ok: true,
    data: result.data,
    providerMode: result.modeUsed,
  });
}
