import { NextResponse } from "next/server";
import { resolveNfeFromProvider } from "@/lib/nfe/nf-data-provider";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { nfeChaveSchema } from "@/lib/security/validation";

export async function POST(request: Request) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = checkRateLimit(`nfe-lookup:${ip}`, 60);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: "Rate limit excedido na consulta de NF-e." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  let body: { chaveAcesso?: string; simulateFailure?: boolean } = {};
  try {
    body = (await request.json()) as {
      chaveAcesso?: string;
      simulateFailure?: boolean;
    };
  } catch {
    return NextResponse.json(
      { ok: false, error: "JSON inválido." },
      { status: 400 }
    );
  }

  const validated = nfeChaveSchema.safeParse(body.chaveAcesso ?? "");
  if (!validated.success) {
    return NextResponse.json(
      { ok: false, error: validated.error.issues[0]?.message },
      { status: 400 }
    );
  }

  const result = await resolveNfeFromProvider({
    chaveAcesso: validated.data,
    simulateFailure: Boolean(body.simulateFailure),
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
