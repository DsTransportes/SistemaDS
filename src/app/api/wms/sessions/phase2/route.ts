import { NextResponse } from "next/server";
import { z } from "zod";
import { ensureSupabaseApiContext } from "@/lib/supabase/api-helpers";

const phase2BodySchema = z.object({
  sessaoId: z.string().uuid("Sessão inválida."),
});

export async function POST(request: Request) {
  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-phase2",
    rateLimitMax: 30,
    requiredPermission: "conferenciaEntrada",
  });
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, message: "JSON inválido." },
      { status: 400 }
    );
  }

  const parsed = phase2BodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message: parsed.error.issues[0]?.message || "Sessão inválida.",
      },
      { status: 400 }
    );
  }

  const { data, error } = await guard.ctx.supabase.rpc(
    "iniciar_bipagem_fase_dois",
    {
      p_sessao_id: parsed.data.sessaoId,
    }
  );

  if (error) {
    return NextResponse.json(
      { ok: false, message: error.message },
      { status: 500 }
    );
  }

  const res = (data ?? {}) as { ok?: boolean; message?: string };
  if (!res.ok) {
    return NextResponse.json(
      { ok: false, message: res.message || "Falha ao liberar Fase 2." },
      { status: 400 }
    );
  }

  return NextResponse.json({ ok: true });
}
