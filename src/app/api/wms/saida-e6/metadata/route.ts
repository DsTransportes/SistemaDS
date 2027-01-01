import { NextResponse } from "next/server";
import { z } from "zod";
import { maskDocument, maskPhone } from "@/lib/security/masking";
import {
  normalizeDriverNamePostel,
  normalizePlatePostel,
  sanitizeBarcodeOrKeyPostel,
} from "@/lib/postel";
import {
  getUserRole,
  hasPermission,
  isAdmUser,
  isEscritorioOrAdm,
} from "@/lib/security/permissions";
import {
  ensureSupabaseApiContext,
  writeServerAuditLog,
} from "@/lib/supabase/api-helpers";

const createMetadataSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create_motorista"),
    nome: z.string().trim().min(2, "Informe o nome do motorista."),
    placaVeiculo: z.string().trim().optional().nullable(),
    telefone: z.string().trim().optional().nullable(),
    cpf: z.string().trim().optional().nullable(),
  }),
  z.object({
    action: z.literal("create_rota"),
    codigo: z.string().trim().optional().nullable(),
    nome: z.string().trim().min(2, "Informe o nome da rota."),
    cidadeUf: z.string().trim().min(3, "Informe Cidade/UF válida."),
    motoristaPadraoId: z.string().uuid().optional().nullable(),
    placaVeiculo: z.string().trim().optional().nullable(),
  }),
]);

function normalizeCidadeUfInput(raw: string): {
  cidadeUf: string;
  uf: string | null;
} {
  const clean = sanitizeBarcodeOrKeyPostel(raw)
    .replace(/\s*[-–|]\s*([A-Za-z]{2})$/, "/$1")
    .replace(/\s*\/\s*/, "/");
  const parts = clean.split("/");
  if (parts.length >= 2) {
    const cidade = normalizeDriverNamePostel(parts.slice(0, -1).join(" "));
    const uf = parts[parts.length - 1].replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 2);
    if (cidade && uf.length === 2) {
      return { cidadeUf: `${cidade}/${uf}`, uf };
    }
  }
  return { cidadeUf: normalizeDriverNamePostel(clean), uf: null };
}

export async function GET(request: Request) {
  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE !== "supabase") {
    return NextResponse.json({ ok: true, mode: "prototype" });
  }

  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-e6-meta-get",
    rateLimitMax: 120,
  });
  if (!guard.ok) return guard.response;

  const { ctx, admin } = guard;
  const role = getUserRole(ctx.currentUser);
  const canOperateE6 =
    isAdmUser(ctx.currentUser) ||
    isEscritorioOrAdm(ctx.currentUser) ||
    hasPermission(ctx.currentUser, "conferenciaSaida") ||
    hasPermission(ctx.currentUser, "estoqueAutorizarEnvio");

  if (!canOperateE6) {
    return NextResponse.json(
      { ok: false, message: "Sem permissão para operar a saída Etapa E6." },
      { status: 403 }
    );
  }

  let movQuery = ctx.supabase
    .from("movimentacoes_saida")
    .select("*")
    .order("data_hora_saida", { ascending: false })
    .limit(80);
  if (role === "CONFERENTE") {
    movQuery = movQuery.eq("conferente_saida_id", ctx.currentUser.id);
  }

  const [rotasRes, motoristasRes, stockRes, movsRes, excRes, nfsCitiesRes] =
    await Promise.all([
      ctx.supabase
        .from("rotas")
        .select("*")
        .eq("ativo", true)
        .order("cidade_uf", { ascending: true }),
      admin
        .from("motoristas")
        .select("id, nome, cpf, cnh, telefone, placa_veiculo, ativo")
        .eq("ativo", true)
        .order("nome", { ascending: true }),
      ctx.supabase
        .from("entradas_estoque")
        .select("id, codigo_item, cidade_uf_destino, saldo_disponivel")
        .eq("ativo", true)
        .gt("saldo_disponivel", 0)
        .limit(1000),
      movQuery,
      role === "CONFERENTE"
        ? Promise.resolve({ data: [] as Record<string, unknown>[] })
        : ctx.supabase
            .from("log_excecoes_saida")
            .select("*")
            .order("data_hora_bip", { ascending: false })
            .limit(80),
      ctx.supabase
        .from("notas_fiscais")
        .select("cidade_uf, destinatario_cidade, destinatario_uf, status")
        .eq("ativo", true)
        .in("status", ["CONFERIDA", "ARMAZENADA", "AUTORIZADA_PARA_ENVIO"])
        .limit(500),
    ]);

  const rotas = (rotasRes.data ?? []).map((r) => ({
    id: String(r.id),
    codigo: r.codigo ? String(r.codigo) : null,
    nome: String(r.nome ?? ""),
    cidadeUf: String(r.cidade_uf ?? ""),
    uf: r.uf ? String(r.uf).trim() : null,
    motoristaPadraoId: r.motorista_padrao_id
      ? String(r.motorista_padrao_id)
      : null,
    placaVeiculo: r.placa_veiculo ? String(r.placa_veiculo) : null,
    status: String(r.status ?? "AUTORIZADA"),
    ativo: Boolean(r.ativo),
  }));

  const motoristas = (motoristasRes.data ?? []).map((m) => ({
    id: String(m.id),
    nome: String(m.nome ?? ""),
    cpf:
      role === "CONFERENTE"
        ? null
        : m.cpf
          ? maskDocument(String(m.cpf))
          : null,
    cnh:
      role === "CONFERENTE"
        ? null
        : m.cnh
          ? maskDocument(String(m.cnh))
          : null,
    telefone:
      role === "CONFERENTE"
        ? null
        : m.telefone
          ? maskPhone(String(m.telefone))
          : null,
    placaVeiculo: m.placa_veiculo ? String(m.placa_veiculo) : null,
    ativo: Boolean(m.ativo),
  }));

  const stockSummaryByCity: Record<string, { itens: number; saldoTotal: number }> =
    {};
  for (const row of stockRes.data ?? []) {
    const city = String(row.cidade_uf_destino || "").trim();
    if (!city) continue;
    if (!stockSummaryByCity[city]) {
      stockSummaryByCity[city] = { itens: 0, saldoTotal: 0 };
    }
    stockSummaryByCity[city].itens += 1;
    stockSummaryByCity[city].saldoTotal += Number(row.saldo_disponivel ?? 0);
  }

  const citySet = new Set<string>();
  for (const r of rotas) if (r.cidadeUf) citySet.add(r.cidadeUf);
  for (const city of Object.keys(stockSummaryByCity)) citySet.add(city);
  for (const nf of nfsCitiesRes.data ?? []) {
    const c =
      (nf.cidade_uf ? String(nf.cidade_uf).trim() : "") ||
      (nf.destinatario_cidade && nf.destinatario_uf
        ? `${String(nf.destinatario_cidade).trim()}/${String(nf.destinatario_uf).trim().toUpperCase()}`
        : "");
    if (c) citySet.add(c);
  }

  const recentMovements = (movsRes.data ?? []).map((m) => ({
    id: String(m.id),
    codigoItem: String(m.codigo_item ?? ""),
    entradaId: String(m.entrada_id ?? ""),
    chaveNfeOrigem: String(m.chave_nfe_origem ?? ""),
    rotaId: m.rota_id ? String(m.rota_id) : null,
    cidadeUf: String(m.cidade_uf ?? ""),
    motoristaId: m.motorista_id ? String(m.motorista_id) : null,
    conferenteSaidaId: String(m.conferente_saida_id ?? ""),
    dataHoraSaida: String(m.data_hora_saida ?? ""),
    status: (m.status === "ESTORNO" ? "ESTORNO" : "OK") as "OK" | "ESTORNO",
    estornoDeId: m.estorno_de_id ? String(m.estorno_de_id) : null,
    estornoMotivo: m.estorno_motivo ? String(m.estorno_motivo) : null,
  }));

  const pendingExceptions = (excRes.data ?? []).map((e) => ({
    id: String(e.id),
    codigoItem: String(e.codigo_item ?? ""),
    motivo: (e.motivo === "SALDO_ZERADO" ? "SALDO_ZERADO" : "SEM_ENTRADA") as
      | "SEM_ENTRADA"
      | "SALDO_ZERADO",
    rotaId: e.rota_id ? String(e.rota_id) : null,
    cidadeUf: e.cidade_uf ? String(e.cidade_uf) : null,
    motoristaId: e.motorista_id ? String(e.motorista_id) : null,
    conferenteSaidaId: String(e.conferente_saida_id ?? ""),
    dataHoraBip: String(e.data_hora_bip ?? ""),
    status: String(e.status ?? "PENDENTE"),
    resolucaoTipo: e.resolucao_tipo ? String(e.resolucao_tipo) : null,
    chaveNfeVinculada: e.chave_nfe_vinculada
      ? String(e.chave_nfe_vinculada)
      : null,
    observacaoAdm: e.observacao_adm ? String(e.observacao_adm) : null,
    resolvidoPorId: e.resolvido_por_id ? String(e.resolvido_por_id) : null,
    resolvidoEm: e.resolvido_em ? String(e.resolvido_em) : null,
  }));

  return NextResponse.json({
    ok: true,
    mode: "supabase",
    rotas,
    motoristas,
    availableCities: Array.from(citySet).sort((a, b) => a.localeCompare(b, "pt-BR")),
    stockSummaryByCity,
    recentMovements,
    pendingExceptions,
  });
}

export async function POST(request: Request) {
  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE !== "supabase") {
    return NextResponse.json({ ok: true, mode: "prototype" });
  }

  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-e6-meta-post",
    rateLimitMax: 40,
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

  const parsed = createMetadataSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message:
          parsed.error.issues[0]?.message ||
          "Dados inválidos para cadastro operacional E6.",
      },
      { status: 400 }
    );
  }

  const { ctx, admin } = guard;
  const data = parsed.data;

  if (data.action === "create_motorista") {
    const canCreateDriver =
      isAdmUser(ctx.currentUser) ||
      isEscritorioOrAdm(ctx.currentUser) ||
      hasPermission(ctx.currentUser, "conferenciaSaida") ||
      hasPermission(ctx.currentUser, "conferenciaEntrada");
    if (!canCreateDriver) {
      return NextResponse.json(
        { ok: false, message: "Sem permissão para cadastrar motoristas." },
        { status: 403 }
      );
    }

    const nomeClean = normalizeDriverNamePostel(data.nome);
    const placaClean = data.placaVeiculo
      ? normalizePlatePostel(data.placaVeiculo) || null
      : null;
    const cpfDigits = data.cpf ? data.cpf.replace(/\D/g, "") || null : null;

    const { data: created, error } = await admin
      .from("motoristas")
      .insert({
        nome: nomeClean,
        placa_veiculo: placaClean,
        telefone: data.telefone?.trim() || null,
        cpf: cpfDigits,
        ativo: true,
        criado_por: ctx.currentUser.id,
      })
      .select("*")
      .single();

    if (error || !created) {
      return NextResponse.json(
        {
          ok: false,
          message: error?.message || "Não foi possível cadastrar motorista.",
        },
        { status: 400 }
      );
    }

    await writeServerAuditLog(admin, ctx.currentUser, {
      categoria: "OPERACAO",
      acao: "MOTORISTA_E6_CADASTRADO",
      tabelaAfetada: "motoristas",
      registroId: String(created.id),
      detalhes: `Motorista ${nomeClean}${placaClean ? ` (${placaClean})` : ""} cadastrado para expedição E6.`,
      ipOrigem: guard.ip,
    });

    const actorRole = getUserRole(ctx.currentUser);
    return NextResponse.json({
      ok: true,
      motorista: {
        id: String(created.id),
        nome: String(created.nome),
        placaVeiculo: created.placa_veiculo ? String(created.placa_veiculo) : null,
        telefone:
          actorRole === "CONFERENTE"
            ? null
            : created.telefone
              ? maskPhone(String(created.telefone))
              : null,
        cpf:
          actorRole === "CONFERENTE"
            ? null
            : created.cpf
              ? maskDocument(String(created.cpf))
              : null,
        ativo: true,
      },
    });
  }

  // create_rota (somente ESCRITORIO ou ADM autorizado)
  const canCreateRoute =
    isEscritorioOrAdm(ctx.currentUser) ||
    hasPermission(ctx.currentUser, "estoqueAutorizarEnvio");
  if (!canCreateRoute) {
    return NextResponse.json(
      {
        ok: false,
        message:
          "Somente Escritório/ADM autorizado pode cadastrar novas rotas.",
      },
      { status: 403 }
    );
  }

  const { cidadeUf, uf } = normalizeCidadeUfInput(data.cidadeUf);
  const nomeRota = normalizeDriverNamePostel(data.nome);
  const codigoRota = data.codigo
    ? sanitizeBarcodeOrKeyPostel(data.codigo).toUpperCase() || null
    : null;
  const placaRota = data.placaVeiculo
    ? normalizePlatePostel(data.placaVeiculo) || null
    : null;

  const { data: rotaCreated, error: rotaErr } = await ctx.supabase
    .from("rotas")
    .insert({
      codigo: codigoRota,
      nome: nomeRota,
      cidade_uf: cidadeUf,
      uf,
      motorista_padrao_id: data.motoristaPadraoId ?? null,
      placa_veiculo: placaRota,
      status: "AUTORIZADA",
      autorizada_por_id: ctx.currentUser.id,
      autorizada_em: new Date().toISOString(),
      ativo: true,
    })
    .select("*")
    .single();

  if (rotaErr || !rotaCreated) {
    return NextResponse.json(
      {
        ok: false,
        message: rotaErr?.message || "Não foi possível cadastrar rota.",
      },
      { status: 400 }
    );
  }

  await writeServerAuditLog(admin, ctx.currentUser, {
    categoria: "OPERACAO",
    acao: "ROTA_E6_AUTORIZADA",
    tabelaAfetada: "rotas",
    registroId: String(rotaCreated.id),
    detalhes: `Rota ${nomeRota} (${cidadeUf}) autorizada para expedição E6.`,
  });

  return NextResponse.json({
    ok: true,
    rota: {
      id: String(rotaCreated.id),
      codigo: rotaCreated.codigo ? String(rotaCreated.codigo) : null,
      nome: String(rotaCreated.nome),
      cidadeUf: String(rotaCreated.cidade_uf),
      uf: rotaCreated.uf ? String(rotaCreated.uf).trim() : null,
      motoristaPadraoId: rotaCreated.motorista_padrao_id
        ? String(rotaCreated.motorista_padrao_id)
        : null,
      placaVeiculo: rotaCreated.placa_veiculo
        ? String(rotaCreated.placa_veiculo)
        : null,
      status: String(rotaCreated.status),
      ativo: true,
    },
  });
}
