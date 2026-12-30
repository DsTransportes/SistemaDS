import { NextResponse } from "next/server";
import { z } from "zod";
import { ensureSupabaseApiContext } from "@/lib/supabase/api-helpers";
import { mapNotaFiscalRow } from "@/lib/supabase/mappers";

const finalizeBodySchema = z.object({
  sessaoId: z.string().uuid("Sessão inválida."),
  confirmarDivergencia: z.boolean().default(false),
  observacao: z.string().trim().max(400).optional(),
});

export async function POST(request: Request) {
  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-finalize",
    rateLimitMax: 30,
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

  const parsed = finalizeBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message:
          parsed.error.issues[0]?.message ||
          "Parâmetros inválidos para encerrar conferência.",
      },
      { status: 400 }
    );
  }

  const { sessaoId, confirmarDivergencia, observacao } = parsed.data;
  const { ctx } = guard;

  const { data, error } = await ctx.supabase.rpc(
    "finalizar_sessao_conferencia",
    {
      p_sessao_id: sessaoId,
      p_confirmar_divergencia: confirmarDivergencia,
      p_observacao: observacao || null,
    }
  );

  if (error) {
    return NextResponse.json(
      { ok: false, message: error.message },
      { status: 500 }
    );
  }

  const result = (data ?? {}) as {
    ok?: boolean;
    code?: string;
    divergente?: boolean;
    message?: string;
  };

  if (result.code === "DIVERGENCE_CONFIRMATION_REQUIRED") {
    const { data: missingRows } = await ctx.supabase
      .from("notas_fiscais")
      .select("*")
      .eq("sessao_entrada_id", sessaoId)
      .eq("ativo", true);

    const emptySess = new Map();
    const emptyUsers = new Map();
    const missingNfs = (missingRows ?? [])
      .map((r) =>
        mapNotaFiscalRow(r as Record<string, unknown>, emptySess, emptyUsers)
      )
      .filter(
        (n) =>
          n.quantidadeVolumesConferidaEntrada < n.quantidadeVolumesEsperada
      );

    return NextResponse.json(
      {
        ok: false,
        requiresDivergenceConfirm: true,
        missingNfs,
        message:
          result.message ||
          "Existem volumes pendentes nas notas fiscais. Confirme explicitamente a falta para encerrar com divergência.",
      },
      { status: 409 }
    );
  }

  if (!result.ok) {
    return NextResponse.json(
      {
        ok: false,
        message: result.message || "Não foi possível encerrar a conferência.",
      },
      { status: 400 }
    );
  }

  return NextResponse.json({
    ok: true,
    divergente: Boolean(result.divergente),
  });
}
