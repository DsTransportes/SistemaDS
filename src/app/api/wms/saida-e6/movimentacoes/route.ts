import { NextResponse } from "next/server";
import { z } from "zod";
import { matchesPostelSearch } from "@/lib/postel";
import { isEscritorioOrAdm } from "@/lib/security/permissions";
import { ensureSupabaseApiContext } from "@/lib/supabase/api-helpers";
import type { MovimentacaoSaidaE6Rich } from "@/types/wms";

const movimentacoesQuerySchema = z.object({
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
  status: z.enum(["ALL", "OK", "ESTORNO"]).default("ALL"),
  motoristaId: z.string().uuid("Motorista inválido.").optional().or(z.literal("")),
  conferenteId: z.string().uuid("Conferente inválido.").optional().or(z.literal("")),
  cidadeUf: z.string().trim().max(120).optional().or(z.literal("")),
  q: z.string().trim().max(140).optional().or(z.literal("")),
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
    rateLimitKey: "wms-e6-movimentacoes-get",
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
  const parsedQuery = movimentacoesQuerySchema.safeParse({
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

  let movQuery = ctx.supabase
    .from("movimentacoes_saida")
    .select("*")
    .order("data_hora_saida", { ascending: false })
    .limit(500);

  if (statusFilter === "OK" || statusFilter === "ESTORNO") {
    movQuery = movQuery.eq("status", statusFilter);
  }
  if (motoristaId) movQuery = movQuery.eq("motorista_id", motoristaId);
  if (conferenteId) movQuery = movQuery.eq("conferente_saida_id", conferenteId);
  if (cidadeUf) movQuery = movQuery.eq("cidade_uf", cidadeUf);

  if (period === "today") {
    const today = getTodayDateBRT();
    movQuery = movQuery
      .gte("data_hora_saida", startOfDayIsoBRT(today))
      .lte("data_hora_saida", endOfDayIsoBRT(today));
  } else if (period === "7d") {
    const fromDate = addDaysDateBRT(-6);
    const today = getTodayDateBRT();
    movQuery = movQuery
      .gte("data_hora_saida", startOfDayIsoBRT(fromDate))
      .lte("data_hora_saida", endOfDayIsoBRT(today));
  } else if (period === "custom") {
    if (startDate) {
      movQuery = movQuery.gte("data_hora_saida", startOfDayIsoBRT(startDate));
    }
    if (endDate) {
      movQuery = movQuery.lte("data_hora_saida", endOfDayIsoBRT(endDate));
    }
  }

  const [movRes, rotasRes, motRes, usersRes] = await Promise.all([
    movQuery,
    ctx.supabase.from("rotas").select("id, codigo, nome, cidade_uf, placa_veiculo"),
    admin.from("motoristas").select("id, nome, placa_veiculo"),
    admin.from("usuarios").select("id, nome, codigo_pessoal"),
  ]);

  if (movRes.error) {
    return NextResponse.json(
      { ok: false, message: movRes.error.message },
      { status: 500 }
    );
  }

  const movData = movRes.data ?? [];
  const entradaIds = Array.from(
    new Set(movData.map((m) => String(m.entrada_id)).filter(Boolean))
  );
  const estornadosSet = new Set(
    movData
      .filter((m) => m.status === "ESTORNO" && m.estorno_de_id)
      .map((m) => String(m.estorno_de_id))
  );

  const entradasMap = new Map<
    string,
    {
      descricao: string;
      dataEntrada: string;
      notaFiscalId: string | null;
      codigoAlt: string | null;
    }
  >();
  const nfsMap = new Map<
    string,
    {
      numeroNf: string;
      emitente: string;
      destinatario: string;
    }
  >();

  if (entradaIds.length > 0) {
    const { data: entradasData } = await ctx.supabase
      .from("entradas_estoque")
      .select("id, descricao, data_entrada, nota_fiscal_id, codigo_alternativo")
      .in("id", entradaIds);

    const nfIds = new Set<string>();
    for (const e of entradasData ?? []) {
      const nfId = e.nota_fiscal_id ? String(e.nota_fiscal_id) : null;
      if (nfId) nfIds.add(nfId);
      entradasMap.set(String(e.id), {
        descricao: String(e.descricao ?? ""),
        dataEntrada: String(e.data_entrada ?? ""),
        notaFiscalId: nfId,
        codigoAlt: e.codigo_alternativo ? String(e.codigo_alternativo) : null,
      });
    }

    if (nfIds.size > 0) {
      const { data: nfsData } = await ctx.supabase
        .from("notas_fiscais")
        .select("id, numero_nf, emitente_razao_social, destinatario_nome")
        .in("id", Array.from(nfIds));

      for (const nf of nfsData ?? []) {
        nfsMap.set(String(nf.id), {
          numeroNf: String(nf.numero_nf ?? ""),
          emitente: String(nf.emitente_razao_social ?? ""),
          destinatario: String(nf.destinatario_nome ?? ""),
        });
      }
    }
  }

  const rotasMap = new Map(
    (rotasRes.data ?? []).map((r) => [
      String(r.id),
      {
        nome: String(r.nome ?? ""),
        codigo: r.codigo ? String(r.codigo) : null,
        placa: r.placa_veiculo ? String(r.placa_veiculo) : null,
      },
    ])
  );
  const motMap = new Map(
    (motRes.data ?? []).map((m) => [
      String(m.id),
      {
        id: String(m.id),
        nome: String(m.nome ?? ""),
        placa: m.placa_veiculo ? String(m.placa_veiculo) : null,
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

  let rows: MovimentacaoSaidaE6Rich[] = movData.map((row) => {
    const id = String(row.id);
    const entId = String(row.entrada_id ?? "");
    const ent = entradasMap.get(entId);
    const nf = ent?.notaFiscalId ? nfsMap.get(ent.notaFiscalId) : undefined;
    const rId = row.rota_id ? String(row.rota_id) : null;
    const mId = row.motorista_id ? String(row.motorista_id) : null;
    const cId = String(row.conferente_saida_id ?? "");

    const rotaInfo = rId ? rotasMap.get(rId) : undefined;
    const motInfo = mId ? motMap.get(mId) : undefined;
    const confInfo = userMap.get(cId);

    const numeroNfFromKey =
      row.chave_nfe_origem && String(row.chave_nfe_origem).length >= 34
        ? String(Number(String(row.chave_nfe_origem).slice(25, 34)) || String(row.chave_nfe_origem).slice(25, 34))
        : null;

    return {
      id,
      codigoItem: String(row.codigo_item ?? ""),
      entradaId: entId,
      chaveNfeOrigem: String(row.chave_nfe_origem ?? ""),
      rotaId: rId,
      cidadeUf: String(row.cidade_uf ?? ""),
      motoristaId: mId,
      conferenteSaidaId: cId,
      cargaVeiculo: row.carga_veiculo
        ? String(row.carga_veiculo)
        : rotaInfo?.placa || motInfo?.placa || null,
      dataHoraSaida: String(row.data_hora_saida ?? ""),
      status: (row.status === "ESTORNO" ? "ESTORNO" : "OK") as "OK" | "ESTORNO",
      estornoDeId: row.estorno_de_id ? String(row.estorno_de_id) : null,
      estornoMotivo: row.estorno_motivo ? String(row.estorno_motivo) : null,
      itemDescricao: ent?.descricao ?? null,
      dataEntradaOrigem: ent?.dataEntrada ?? null,
      numeroNfOrigem: nf?.numeroNf ?? numeroNfFromKey,
      emitenteOrigem: nf?.emitente ?? null,
      destinatarioOrigem: nf?.destinatario ?? null,
      rotaNome: rotaInfo?.nome ?? null,
      rotaCodigo: rotaInfo?.codigo ?? null,
      motoristaNome: motInfo?.nome ?? null,
      conferenteNome: confInfo?.nome ?? null,
      conferenteCodigo: confInfo?.codigoPessoal ?? null,
      estornada: estornadosSet.has(id),
    };
  });

  if (searchQ.trim()) {
    rows = rows.filter((r) => {
      const ent = entradasMap.get(r.entradaId);
      const hay = [
        r.codigoItem,
        ent?.codigoAlt || "",
        r.itemDescricao || "",
        r.chaveNfeOrigem,
        r.numeroNfOrigem || "",
        r.emitenteOrigem || "",
        r.destinatarioOrigem || "",
        r.cidadeUf,
        r.rotaNome || "",
        r.motoristaNome || "",
        r.conferenteNome || "",
        r.conferenteCodigo || "",
        r.cargaVeiculo || "",
        r.estornoMotivo || "",
      ].join(" ");
      return matchesPostelSearch(hay, searchQ);
    });
  }

  return NextResponse.json({
    ok: true,
    rows,
  });
}
