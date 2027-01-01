import { NextResponse } from "next/server";
import { z } from "zod";
import { sanitizeBarcodeOrKeyPostel } from "@/lib/postel";
import { isMasterAdminUser } from "@/lib/security/permissions";
import {
  ensureSupabaseApiContext,
  writeServerAuditLog,
} from "@/lib/supabase/api-helpers";

const resolveExcecaoSchema = z.object({
  excecaoId: z.string().uuid(),
  status: z.enum(["EM_ANALISE", "RESOLVIDO", "DESCARTADO"]),
  resolucaoTipo: z.string().trim().max(80).optional().nullable(),
  chaveNfeVinculada: z.string().trim().max(60).optional().nullable(),
  observacaoAdm: z.string().trim().max(300).optional().nullable(),
});

export async function PATCH(request: Request) {
  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-e6-excecoes-patch",
    rateLimitMax: 60,
    requireAdmin: true,
  });
  if (!guard.ok) return guard.response;

  const { ctx, admin } = guard;
  const isStrictAdmin =
    isMasterAdminUser(ctx.currentUser) ||
    ctx.currentUser.perfil === "ADMIN" ||
    ctx.currentUser.perfil === "AUTORIZADO_GESTAO";
  if (!isStrictAdmin) {
    return NextResponse.json(
      {
        ok: false,
        message: "Somente perfil administrativo pode baixar exceções de saída no banco.",
      },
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

  const parsed = resolveExcecaoSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message: parsed.error.issues[0]?.message || "Dados inválidos.",
      },
      { status: 400 }
    );
  }

  const now = new Date().toISOString();
  const chaveClean = parsed.data.chaveNfeVinculada
    ? sanitizeBarcodeOrKeyPostel(parsed.data.chaveNfeVinculada).replace(/\D/g, "") || null
    : null;

  const { data: updated, error } = await ctx.supabase
    .from("log_excecoes_saida")
    .update({
      status: parsed.data.status,
      resolucao_tipo: parsed.data.resolucaoTipo ?? null,
      chave_nfe_vinculada: chaveClean,
      observacao_adm: parsed.data.observacaoAdm ?? null,
      resolvido_por_id: ctx.currentUser.id,
      resolvido_em: now,
    })
    .eq("id", parsed.data.excecaoId)
    .select("*")
    .single();

  if (error || !updated) {
    return NextResponse.json(
      {
        ok: false,
        message: error?.message || "Falha ao atualizar exceção de saída.",
      },
      { status: 400 }
    );
  }

  await writeServerAuditLog(admin, ctx.currentUser, {
    categoria: "OPERACAO",
    acao: `SAIDA_E6_EXCECAO_${parsed.data.status}`,
    tabelaAfetada: "log_excecoes_saida",
    registroId: String(updated.id),
    detalhes: `Exceção do item ${updated.codigo_item} atualizada para ${parsed.data.status}${chaveClean ? ` (NF ${chaveClean})` : ""}.`,
  });

  return NextResponse.json({ ok: true, excecao: updated });
}
