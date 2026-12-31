import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveNfeFromProvider } from "@/lib/nfe/nf-data-provider";
import { hasPermission } from "@/lib/security/permissions";
import { prazoUpdateSchema } from "@/lib/security/validation";
import {
  ensureSupabaseApiContext,
  writeServerAuditLog,
} from "@/lib/supabase/api-helpers";

const retryBodySchema = z.object({
  action: z.literal("retryLookup"),
  notaFiscalId: z.string().uuid("NF inválida."),
});

export async function POST(request: Request) {
  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-receiving",
    rateLimitMax: 60,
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

  const { ctx, admin } = guard;

  // Ação 1: Reconsultar dados de NF marcada como Pendente de consulta
  const retryParsed = retryBodySchema.safeParse(body);
  if (retryParsed.success) {
    if (
      !hasPermission(ctx.currentUser, "recebimentoPrazos") &&
      !hasPermission(ctx.currentUser, "conferenciaEntrada")
    ) {
      return NextResponse.json(
        { ok: false, message: "Sem permissão para reconsultar NF-e." },
        { status: 403 }
      );
    }
    const { data: nf, error: nfErr } = await ctx.supabase
      .from("notas_fiscais")
      .select("id, chave_acesso, numero_nf")
      .eq("id", retryParsed.data.notaFiscalId)
      .maybeSingle();

    if (nfErr || !nf) {
      return NextResponse.json(
        { ok: false, message: "NF não encontrada ou sem permissão de acesso." },
        { status: 404 }
      );
    }

    const resolved = await resolveNfeFromProvider({
      chaveAcesso: String(nf.chave_acesso),
      simulateFailure: false,
    });
    if (!resolved.ok) {
      return NextResponse.json(
        { ok: false, message: resolved.error },
        { status: 400 }
      );
    }

    const { error: updErr } = await ctx.supabase
      .from("notas_fiscais")
      .update({
        emitente_razao_social: resolved.data.emitenteRazaoSocial,
        emitente_nome_fantasia: resolved.data.emitenteNomeFantasia ?? null,
        destinatario_nome: resolved.data.destinatarioNome,
        destinatario_documento: resolved.data.destinatarioDocumento,
        destinatario_cidade: resolved.data.destinatarioCidade,
        destinatario_uf: resolved.data.destinatarioUf,
        origem_dados: resolved.data.origemDados,
        status_consulta: resolved.data.statusConsulta ?? "COMPLETA",
        transportadora_cnpj: resolved.data.transportadoraCnpj ?? null,
        transportadora_nome: resolved.data.transportadoraNome ?? null,
        ds_transportes_consta_na_nota:
          resolved.data.dsTransportesConstaNaNota ?? null,
      })
      .eq("id", nf.id);

    if (updErr) {
      return NextResponse.json(
        { ok: false, message: updErr.message },
        { status: 400 }
      );
    }

    await writeServerAuditLog(admin, ctx.currentUser, {
      categoria: "OPERACAO",
      acao: "CONSULTA_SEFAZ_ATUALIZADA",
      tabelaAfetada: "notas_fiscais",
      registroId: String(nf.id),
      detalhes: `Dados da NF ${nf.numero_nf} atualizados após reconsulta externa (antes Pendente de consulta).`,
    });

    return NextResponse.json({ ok: true });
  }

  // Ação 2: Recebimento Administrativo, Armazenamento e Prazo de Entrega (permissão granular)
  if (!hasPermission(ctx.currentUser, "recebimentoPrazos")) {
    return NextResponse.json(
      {
        ok: false,
        message: "Sem permissão para Recebimento ADM, Armazenagem e Prazos.",
      },
      { status: 403 }
    );
  }

  const parsed = prazoUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message:
          parsed.error.issues[0]?.message ||
          "Dados de recebimento/prazo inválidos.",
      },
      { status: 400 }
    );
  }

  const { notaFiscalId, localizacaoArmazem, dataLimiteEntrega } = parsed.data;
  const { data: nf, error: fetchErr } = await ctx.supabase
    .from("notas_fiscais")
    .select("*")
    .eq("id", notaFiscalId)
    .maybeSingle();

  if (fetchErr || !nf) {
    return NextResponse.json(
      { ok: false, message: "Nota Fiscal não encontrada." },
      { status: 404 }
    );
  }

  const now = new Date().toISOString();
  const isFirstReceive =
    nf.status === "CONFERIDA" || nf.status === "DIVERGENTE";
  const nextStatus = isFirstReceive ? "ARMAZENADA" : String(nf.status);
  const nextLocation =
    localizacaoArmazem !== undefined
      ? localizacaoArmazem?.trim() || null
      : (nf.localizacao_armazem as string | null);
  const nextDeadline =
    dataLimiteEntrega !== undefined
      ? dataLimiteEntrega || null
      : (nf.data_limite_entrega as string | null);

  // Update executado com ctx.supabase para o trigger audit_nf_prazo_changes gravar o ator real (auth.uid)
  const { error: updErr } = await ctx.supabase
    .from("notas_fiscais")
    .update({
      status: nextStatus,
      recebido_adm_por: nf.recebido_adm_por ?? ctx.currentUser.id,
      recebido_adm_em: nf.recebido_adm_em ?? now,
      localizacao_armazem: nextLocation,
      data_limite_entrega: nextDeadline,
    })
    .eq("id", nf.id);

  if (updErr) {
    return NextResponse.json(
      { ok: false, message: updErr.message },
      { status: 400 }
    );
  }

  if (isFirstReceive) {
    await writeServerAuditLog(admin, ctx.currentUser, {
      categoria: "OPERACAO",
      acao: "RECEBIMENTO_ADM_CONFIRMADO",
      tabelaAfetada: "notas_fiscais",
      registroId: String(nf.id),
      detalhes: `NF ${nf.numero_nf} recebida pelo escritório e armazenada (${nextLocation || "Sem box informado"}).`,
    });
  }

  return NextResponse.json({ ok: true });
}
