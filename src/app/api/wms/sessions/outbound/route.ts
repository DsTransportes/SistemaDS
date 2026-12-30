import { NextResponse } from "next/server";
import { z } from "zod";
import { aberturaSessaoSchema } from "@/lib/security/validation";
import {
  ensureSupabaseApiContext,
  writeServerAuditLog,
} from "@/lib/supabase/api-helpers";

const outboundBodySchema = aberturaSessaoSchema.extend({
  auxiliaresIds: z.array(z.string().uuid()).default([]),
  notaFiscalIds: z
    .array(z.string().uuid())
    .min(1, "Selecione ao menos uma NF autorizada para iniciar a saída."),
});

export async function POST(request: Request) {
  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-outbound",
    rateLimitMax: 30,
    requiredPermission: "conferenciaSaida",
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

  const parsed = outboundBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message:
          parsed.error.issues[0]?.message ||
          "Dados da conferência de saída inválidos.",
      },
      { status: 400 }
    );
  }

  const { motoristaNome, placaVeiculo, auxiliaresIds, notaFiscalIds } =
    parsed.data;
  const { ctx, admin } = guard;

  const { data: candidates, error: candErr } = await admin
    .from("notas_fiscais")
    .select("id, numero_nf, status, sessao_saida_id, ativo")
    .in("id", notaFiscalIds)
    .eq("ativo", true)
    .eq("status", "AUTORIZADA_PARA_ENVIO")
    .is("sessao_saida_id", null);

  if (candErr) {
    return NextResponse.json(
      { ok: false, message: candErr.message },
      { status: 500 }
    );
  }

  if (!candidates || candidates.length === 0) {
    return NextResponse.json(
      {
        ok: false,
        message:
          "Nenhuma NF elegível com status AUTORIZADA_PARA_ENVIO e sem sessão ativa foi encontrada.",
      },
      { status: 400 }
    );
  }

  const now = new Date().toISOString();
  const codigoSessao = `SAI-${now.slice(0, 10).replace(/-/g, "")}-${Math.random()
    .toString(36)
    .slice(2, 6)
    .toUpperCase()}`;

  const { data: sessao, error: sesErr } = await ctx.supabase
    .from("sessoes_conferencia")
    .insert({
      codigo_sessao: codigoSessao,
      tipo_operacao: "SAIDA",
      motorista_nome: motoristaNome,
      placa_veiculo: placaVeiculo,
      conferente_principal_id: ctx.currentUser.id,
      conferente_principal_nome: ctx.currentUser.nome,
      conferente_principal_codigo: ctx.currentUser.codigoPessoal || "ADM",
      status: "EM_CONFERENCIA",
      data_hora_abertura: now,
      data_hora_inicio: now,
      ativo: true,
    })
    .select("id")
    .single();

  if (sesErr || !sessao) {
    return NextResponse.json(
      {
        ok: false,
        message: sesErr?.message || "Falha ao abrir sessão de saída.",
      },
      { status: 400 }
    );
  }

  const uniqueAuxIds = Array.from(
    new Set(auxiliaresIds.filter((id) => id !== ctx.currentUser.id))
  );
  if (uniqueAuxIds.length > 0) {
    const { data: auxUsers } = await admin
      .from("usuarios")
      .select("id, nome, codigo_pessoal")
      .in("id", uniqueAuxIds)
      .eq("ativo", true);

    if (auxUsers && auxUsers.length > 0) {
      await ctx.supabase.from("sessoes_auxiliares").insert(
        auxUsers.map((u) => ({
          sessao_id: sessao.id,
          usuario_id: u.id,
          nome_snapshot: u.nome,
          codigo_pessoal_snapshot: u.codigo_pessoal || "ADM",
          adicionado_por: ctx.currentUser.id,
          ativo: true,
        }))
      );
    }
  }

  const targetIds = candidates.map((c) => String(c.id));
  const { error: linkErr } = await admin
    .from("notas_fiscais")
    .update({ sessao_saida_id: sessao.id })
    .in("id", targetIds)
    .eq("status", "AUTORIZADA_PARA_ENVIO")
    .is("sessao_saida_id", null);

  if (linkErr) {
    return NextResponse.json(
      { ok: false, message: linkErr.message },
      { status: 400 }
    );
  }

  await writeServerAuditLog(admin, ctx.currentUser, {
    categoria: "OPERACAO",
    acao: "CONFERENCIA_SAIDA_INICIADA",
    tabelaAfetada: "sessoes_conferencia",
    registroId: sessao.id,
    detalhes: `Sessão ${codigoSessao} iniciada (Motorista ${motoristaNome}, Placa ${placaVeiculo}, ${candidates.length} NF(s)).`,
    dadosNovos: {
      codigoSessao,
      placa: placaVeiculo,
      nfs: candidates.map((c) => c.numero_nf),
    },
  });

  return NextResponse.json(
    { ok: true, sessionId: sessao.id },
    { status: 201 }
  );
}
