import { NextResponse } from "next/server";
import { z } from "zod";
import { sanitizeBarcodeOrKeyPostel, matchesPostelSearch } from "@/lib/postel";
import { isEscritorioOrAdm } from "@/lib/security/permissions";
import {
  ensureSupabaseApiContext,
  writeServerAuditLog,
} from "@/lib/supabase/api-helpers";
import type { ExcecaoSaidaE6Rich } from "@/types/wms";

const excecoesQuerySchema = z.object({
  period: z.enum(["today", "7d", "custom", "all"]).default("all"),
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inicial inválida.")
    .optional()
    .or(z.literal("")),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data final inválida.")
    .optional()
    .or(z.literal("")),
  status: z
    .enum(["ALL", "PENDENTE", "EM_ANALISE", "REGULARIZADO", "RESOLVIDO", "RESOLVIDA", "DESCARTADO"])
    .default("ALL"),
  motoristaId: z.string().uuid("Motorista inválido.").optional().or(z.literal("")),
  conferenteId: z.string().uuid("Conferente inválido.").optional().or(z.literal("")),
  cidadeUf: z.string().trim().max(120).optional().or(z.literal("")),
  q: z.string().trim().max(140).optional().or(z.literal("")),
});

const patchExcecaoSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("regularizar_vinculo_nf"),
    excecaoId: z.string().uuid(),
    notaFiscalId: z.string().uuid().optional().nullable(),
    chaveNfe: z.string().trim().optional().nullable(),
    observacao: z.string().trim().max(400).optional().nullable(),
  }),
  z.object({
    action: z.literal("regularizar_ajuste_manual"),
    excecaoId: z.string().uuid(),
    observacao: z
      .string()
      .trim()
      .min(3, "Informe uma observação obrigatória (mínimo 3 caracteres)."),
  }),
  z.object({
    action: z.literal("atualizar_status"),
    excecaoId: z.string().uuid(),
    status: z.enum(["EM_ANALISE", "RESOLVIDO", "DESCARTADO"]),
    resolucaoTipo: z.string().trim().max(80).optional().nullable(),
    chaveNfeVinculada: z.string().trim().max(60).optional().nullable(),
    observacaoAdm: z.string().trim().max(300).optional().nullable(),
  }),
]);

// Compatibilidade com payload legado { excecaoId, status, ... } sem campo "action"
const legacyPatchSchema = z.object({
  excecaoId: z.string().uuid(),
  status: z.enum(["EM_ANALISE", "RESOLVIDO", "DESCARTADO"]),
  resolucaoTipo: z.string().trim().max(80).optional().nullable(),
  chaveNfeVinculada: z.string().trim().max(60).optional().nullable(),
  observacaoAdm: z.string().trim().max(300).optional().nullable(),
});

function startOfDayIsoBRT(dateStr: string): string {
  return `${dateStr}T00:00:00-03:00`;
}

function endOfDayIsoBRT(dateStr: string): string {
  return `${dateStr}T23:59:59.999-03:00`;
}

function getTodayDateBRT(): string {
  const now = new Date();
  const brt = new Date(now.getTime() - 3 * 60 * 60 * 1000);
  return brt.toISOString().slice(0, 10);
}

function addDaysDateBRT(days: number): string {
  const now = new Date();
  const brt = new Date(now.getTime() - 3 * 60 * 60 * 1000 + days * 86400000);
  return brt.toISOString().slice(0, 10);
}

export async function GET(request: Request) {
  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE !== "supabase") {
    return NextResponse.json({ ok: true, mode: "prototype" });
  }

  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-e6-excecoes-get",
    rateLimitMax: 120,
    requireAdmin: true,
  });
  if (!guard.ok) return guard.response;

  const { ctx, admin } = guard;
  if (!isEscritorioOrAdm(ctx.currentUser)) {
    return NextResponse.json(
      { ok: false, message: "Acesso restrito a ADM ou Escritório." },
      { status: 403 }
    );
  }

  const url = new URL(request.url);
  const parsedQuery = excecoesQuerySchema.safeParse({
    period: url.searchParams.get("period") || "all",
    startDate: url.searchParams.get("startDate") || "",
    endDate: url.searchParams.get("endDate") || "",
    status: url.searchParams.get("status") || "ALL",
    motoristaId: url.searchParams.get("motoristaId") || "",
    conferenteId: url.searchParams.get("conferenteId") || "",
    cidadeUf: url.searchParams.get("cidadeUf") || "",
    q: url.searchParams.get("q") || "",
  });
  if (!parsedQuery.success) {
    return NextResponse.json(
      {
        ok: false,
        message: parsedQuery.error.issues[0]?.message || "Filtros inválidos.",
      },
      { status: 400 }
    );
  }

  const {
    period,
    startDate = "",
    endDate = "",
    status: statusFilter,
    motoristaId = "",
    conferenteId = "",
    cidadeUf = "",
    q: searchQ = "",
  } = parsedQuery.data;

  let excQuery = ctx.supabase
    .from("log_excecoes_saida")
    .select("*")
    .order("data_hora_bip", { ascending: false })
    .limit(400);

  if (statusFilter && statusFilter !== "ALL") {
    if (statusFilter === "REGULARIZADO") {
      excQuery = excQuery.in("status", [
        "REGULARIZADO",
        "RESOLVIDO",
        "RESOLVIDA",
      ]);
    } else {
      excQuery = excQuery.eq("status", statusFilter);
    }
  }
  if (motoristaId) excQuery = excQuery.eq("motorista_id", motoristaId);
  if (conferenteId) excQuery = excQuery.eq("conferente_saida_id", conferenteId);
  if (cidadeUf) excQuery = excQuery.eq("cidade_uf", cidadeUf);

  if (period === "today") {
    const today = getTodayDateBRT();
    excQuery = excQuery
      .gte("data_hora_bip", startOfDayIsoBRT(today))
      .lte("data_hora_bip", endOfDayIsoBRT(today));
  } else if (period === "7d") {
    const fromDate = addDaysDateBRT(-6);
    const today = getTodayDateBRT();
    excQuery = excQuery
      .gte("data_hora_bip", startOfDayIsoBRT(fromDate))
      .lte("data_hora_bip", endOfDayIsoBRT(today));
  } else if (period === "custom") {
    if (startDate) excQuery = excQuery.gte("data_hora_bip", startOfDayIsoBRT(startDate));
    if (endDate) excQuery = excQuery.lte("data_hora_bip", endOfDayIsoBRT(endDate));
  }

  const [excRes, pendingCountRes, rotasRes, motRes, usersRes, nfsRes] =
    await Promise.all([
      excQuery,
      ctx.supabase
        .from("log_excecoes_saida")
        .select("id", { count: "exact", head: true })
        .eq("status", "PENDENTE"),
      ctx.supabase.from("rotas").select("id, codigo, nome, cidade_uf"),
      admin.from("motoristas").select("id, nome, placa_veiculo"),
      admin.from("usuarios").select("id, nome, codigo_pessoal"),
      ctx.supabase
        .from("notas_fiscais")
        .select(
          "id, chave_acesso, numero_nf, emitente_razao_social, destinatario_nome, destinatario_cidade, destinatario_uf, status"
        )
        .eq("ativo", true)
        .order("criado_em", { ascending: false })
        .limit(200),
    ]);

  if (excRes.error) {
    return NextResponse.json(
      { ok: false, message: excRes.error.message },
      { status: 500 }
    );
  }

  const rotasMap = new Map(
    (rotasRes.data ?? []).map((r) => [
      String(r.id),
      {
        nome: String(r.nome ?? ""),
        codigo: r.codigo ? String(r.codigo) : null,
        cidadeUf: String(r.cidade_uf ?? ""),
      },
    ])
  );
  const motMap = new Map(
    (motRes.data ?? []).map((m) => [
      String(m.id),
      {
        id: String(m.id),
        nome: String(m.nome ?? ""),
        placaVeiculo: m.placa_veiculo ? String(m.placa_veiculo) : null,
      },
    ])
  );
  const userMap = new Map(
    (usersRes.data ?? []).map((u) => [
      String(u.id),
      {
        id: String(u.id),
        nome: String(u.nome ?? ""),
        codigoPessoal: u.codigo_pessoal ? String(u.codigo_pessoal) : "ADM",
      },
    ])
  );

  let rows: ExcecaoSaidaE6Rich[] = (excRes.data ?? []).map((row) => {
    const rId = row.rota_id ? String(row.rota_id) : null;
    const mId = row.motorista_id ? String(row.motorista_id) : null;
    const cId = String(row.conferente_saida_id ?? "");
    const resId = row.resolvido_por_id ? String(row.resolvido_por_id) : null;

    const rotaInfo = rId ? rotasMap.get(rId) : undefined;
    const motInfo = mId ? motMap.get(mId) : undefined;
    const confInfo = userMap.get(cId);
    const resInfo = resId ? userMap.get(resId) : undefined;

    return {
      id: String(row.id),
      codigoItem: String(row.codigo_item ?? ""),
      motivo: (row.motivo === "SALDO_ZERADO" ? "SALDO_ZERADO" : "SEM_ENTRADA") as
        | "SEM_ENTRADA"
        | "SALDO_ZERADO",
      rotaId: rId,
      cidadeUf: row.cidade_uf ? String(row.cidade_uf) : rotaInfo?.cidadeUf || null,
      motoristaId: mId,
      conferenteSaidaId: cId,
      cargaVeiculo: row.carga_veiculo ? String(row.carga_veiculo) : null,
      dataHoraBip: String(row.data_hora_bip ?? ""),
      status: String(row.status ?? "PENDENTE") as ExcecaoSaidaE6Rich["status"],
      resolucaoTipo: row.resolucao_tipo ? String(row.resolucao_tipo) : null,
      chaveNfeVinculada: row.chave_nfe_vinculada
        ? String(row.chave_nfe_vinculada)
        : null,
      observacaoAdm: row.observacao_adm ? String(row.observacao_adm) : null,
      resolvidoPorId: resId,
      resolvidoEm: row.resolvido_em ? String(row.resolvido_em) : null,
      rotaNome: rotaInfo?.nome ?? null,
      rotaCodigo: rotaInfo?.codigo ?? null,
      motoristaNome: motInfo?.nome ?? null,
      conferenteNome: confInfo?.nome ?? null,
      conferenteCodigo: confInfo?.codigoPessoal ?? null,
      resolvidoPorNome: resInfo?.nome ?? null,
      resolvidoPorCodigo: resInfo?.codigoPessoal ?? null,
    };
  });

  if (searchQ.trim()) {
    rows = rows.filter((r) => {
      const hay = [
        r.codigoItem,
        r.motivo,
        r.cidadeUf || "",
        r.rotaNome || "",
        r.motoristaNome || "",
        r.conferenteNome || "",
        r.conferenteCodigo || "",
        r.cargaVeiculo || "",
        r.chaveNfeVinculada || "",
        r.observacaoAdm || "",
      ].join(" ");
      return matchesPostelSearch(hay, searchQ);
    });
  }

  const cidadesSet = new Set<string>();
  for (const r of rotasMap.values()) if (r.cidadeUf) cidadesSet.add(r.cidadeUf);
  for (const row of excRes.data ?? []) {
    if (row.cidade_uf) cidadesSet.add(String(row.cidade_uf));
  }

  return NextResponse.json({
    ok: true,
    pendingCount: Number(pendingCountRes.count ?? 0),
    rows,
    filterOptions: {
      motoristas: Array.from(motMap.values()).sort((a, b) =>
        a.nome.localeCompare(b.nome, "pt-BR")
      ),
      conferentes: Array.from(userMap.values()).sort((a, b) =>
        a.nome.localeCompare(b.nome, "pt-BR")
      ),
      cidades: Array.from(cidadesSet).sort((a, b) => a.localeCompare(b, "pt-BR")),
      notasFiscais: (nfsRes.data ?? []).map((nf) => ({
        id: String(nf.id),
        chaveAcesso: String(nf.chave_acesso ?? ""),
        numeroNf: String(nf.numero_nf ?? ""),
        emitente: String(nf.emitente_razao_social ?? ""),
        destinatario: String(nf.destinatario_nome ?? ""),
        cidadeUf: `${String(nf.destinatario_cidade ?? "")}/${String(nf.destinatario_uf ?? "")}`,
        status: String(nf.status ?? ""),
      })),
    },
  });
}

export async function PATCH(request: Request) {
  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-e6-excecoes-patch",
    rateLimitMax: 60,
    requireAdmin: true,
  });
  if (!guard.ok) return guard.response;

  const { ctx, admin, ip } = guard;
  if (!isEscritorioOrAdm(ctx.currentUser)) {
    return NextResponse.json(
      {
        ok: false,
        message: "Somente ADM ou Escritório pode tratar exceções E6.",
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

  const modernParsed = patchExcecaoSchema.safeParse(body);
  if (modernParsed.success) {
    const data = modernParsed.data;
    if (data.action === "regularizar_vinculo_nf") {
      const { data: rpcData, error } = await ctx.supabase.rpc(
        "regularizar_excecao_saida_e6",
        {
          p_excecao_id: data.excecaoId,
          p_opcao: "VINCULADO_NF",
          p_nota_fiscal_id: data.notaFiscalId ?? null,
          p_chave_nfe: data.chaveNfe ?? null,
          p_observacao: data.observacao ?? null,
        }
      );
      if (error) {
        return NextResponse.json(
          { ok: false, message: error.message },
          { status: 400 }
        );
      }
      await writeServerAuditLog(admin, ctx.currentUser, {
        categoria: "OPERACAO",
        acao: "EXCECAO_E6_REGULARIZADA",
        tabelaAfetada: "log_excecoes_saida",
        registroId: data.excecaoId,
        detalhes: `Exceção E6 regularizada via vínculo com NF${data.chaveNfe ? ` (${data.chaveNfe})` : ""}.`,
        ipOrigem: ip,
      });
      return NextResponse.json({ ok: true, result: rpcData });
    }

    if (data.action === "regularizar_ajuste_manual") {
      const { data: rpcData, error } = await ctx.supabase.rpc(
        "regularizar_excecao_saida_e6",
        {
          p_excecao_id: data.excecaoId,
          p_opcao: "AJUSTE_MANUAL",
          p_nota_fiscal_id: null,
          p_chave_nfe: null,
          p_observacao: data.observacao,
        }
      );
      if (error) {
        return NextResponse.json(
          { ok: false, message: error.message },
          { status: 400 }
        );
      }
      await writeServerAuditLog(admin, ctx.currentUser, {
        categoria: "OPERACAO",
        acao: "EXCECAO_E6_REGULARIZADA",
        tabelaAfetada: "log_excecoes_saida",
        registroId: data.excecaoId,
        detalhes: `Exceção E6 regularizada por ajuste manual: ${data.observacao}`,
        ipOrigem: ip,
      });
      return NextResponse.json({ ok: true, result: rpcData });
    }

    // action === "atualizar_status" (ex.: EM_ANALISE)
    const chaveClean = data.chaveNfeVinculada
      ? sanitizeBarcodeOrKeyPostel(data.chaveNfeVinculada).replace(/\D/g, "") || null
      : null;
    const { data: updated, error } = await ctx.supabase
      .from("log_excecoes_saida")
      .update({
        status: data.status,
        resolucao_tipo: data.resolucaoTipo ?? null,
        chave_nfe_vinculada: chaveClean,
        observacao_adm: data.observacaoAdm ?? null,
        resolvido_por_id:
          data.status === "EM_ANALISE" ? null : ctx.currentUser.id,
        resolvido_em:
          data.status === "EM_ANALISE" ? null : new Date().toISOString(),
      })
      .eq("id", data.excecaoId)
      .select("*")
      .single();

    if (error || !updated) {
      return NextResponse.json(
        { ok: false, message: error?.message || "Falha ao atualizar status." },
        { status: 400 }
      );
    }

    await writeServerAuditLog(admin, ctx.currentUser, {
      categoria: "OPERACAO",
      acao: `SAIDA_E6_EXCECAO_${data.status}`,
      tabelaAfetada: "log_excecoes_saida",
      registroId: String(updated.id),
      detalhes: `Exceção do item ${updated.codigo_item} marcada como ${data.status}.`,
    });

    return NextResponse.json({ ok: true, excecao: updated });
  }

  // Fallback legado
  const parsed = legacyPatchSchema.safeParse(body);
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
