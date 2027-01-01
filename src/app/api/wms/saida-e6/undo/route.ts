import { NextResponse } from "next/server";
import { z } from "zod";
import {
  hasPermission,
  isAdmUser,
  isEscritorioOrAdm,
} from "@/lib/security/permissions";
import { ensureSupabaseApiContext } from "@/lib/supabase/api-helpers";

const undoE6Schema = z
  .object({
    movimentacaoId: z.string().uuid().optional().nullable(),
    excecaoId: z.string().uuid().optional().nullable(),
    motivo: z.string().trim().max(250).optional(),
  })
  .refine(
    (v) =>
      (Boolean(v.movimentacaoId) && !v.excecaoId) ||
      (!v.movimentacaoId && Boolean(v.excecaoId)),
    "Informe movimentacaoId ou excecaoId para realizar o estorno."
  );

export async function POST(request: Request) {
  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-e6-undo",
    rateLimitMax: 60,
  });
  if (!guard.ok) return guard.response;

  const { ctx } = guard;
  const canOperateE6 =
    isAdmUser(ctx.currentUser) ||
    isEscritorioOrAdm(ctx.currentUser) ||
    hasPermission(ctx.currentUser, "conferenciaSaida") ||
    hasPermission(ctx.currentUser, "estoqueAutorizarEnvio");

  if (!canOperateE6) {
    return NextResponse.json(
      { ok: false, message: "Sem permissão para estorno da Etapa E6." },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, message: "JSON inválido." },
      { status: 400 }
    );
  }

  const parsed = undoE6Schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message: parsed.error.issues[0]?.message || "Dados de estorno inválidos.",
      },
      { status: 400 }
    );
  }

  const { data, error } = await ctx.supabase.rpc("estornar_ultimo_bip_e6", {
    p_movimentacao_id: parsed.data.movimentacaoId ?? null,
    p_excecao_id: parsed.data.excecaoId ?? null,
    p_motivo:
      parsed.data.motivo ||
      `Desfazer último bip na tela Etapa E6 (${ctx.currentUser.codigoPessoal || ctx.currentUser.nome})`,
  });

  if (error) {
    return NextResponse.json(
      { ok: false, message: error.message },
      { status: 400 }
    );
  }

  return NextResponse.json({ ok: true, result: data });
}
