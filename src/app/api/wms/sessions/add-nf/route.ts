import { NextResponse } from "next/server";
import { z } from "zod";
import { validarChaveNFe } from "@/lib/nfe/nf-data-provider";
import { nfeChaveSchema } from "@/lib/security/validation";
import {
  ensureSupabaseApiContext,
  writeServerAuditLog,
} from "@/lib/supabase/api-helpers";
import { isEscritorioOrAdm } from "@/lib/security/permissions";
import { resolveTreeLinksForNfKeyInSupabase } from "@/lib/supabase/tree-persistence";

const parsedNfBodySchema = z.object({
  chaveAcesso: nfeChaveSchema,
  ufEmitente: z.string().trim().min(2).max(2).default("SP"),
  aammEmissao: z.string().trim().min(4).max(4).default("2612"),
  emitenteCnpj: z.string().trim().min(4).max(32),
  serie: z.string().trim().min(1).max(10),
  numeroNf: z.string().trim().min(1).max(20),
  emitenteRazaoSocial: z.string().trim().min(2).max(200),
  emitenteNomeFantasia: z.string().trim().max(200).nullable().optional(),
  destinatarioNome: z.string().trim().min(2).max(200),
  destinatarioDocumento: z.string().trim().min(2).max(40),
  destinatarioCidade: z.string().trim().min(2).max(120),
  destinatarioUf: z.string().trim().min(2).max(2),
  quantidadeVolumesEsperada: z.number().int().min(1).max(5000),
  codigosVolumes: z.array(z.string().trim().min(3).max(120)).min(1),
  origemDados: z
    .enum([
      "XML_UPLOAD",
      "PDF_FALLBACK",
      "EXTERNAL_API",
      "MOCK",
      "PENDENTE_XML",
      "CONSULTA_SEFAZ",
      "PENDENTE_CONSULTA",
      "FALLBACK_MANUAL_CAMERA",
    ])
    .default("PENDENTE_XML"),
  statusConsulta: z
    .enum(["COMPLETA", "RESUMIDA", "PENDENTE_XML"])
    .optional(),
  dataEmissao: z.string().nullable().optional(),
  transportadoraCnpj: z.string().nullable().optional(),
  transportadoraNome: z.string().nullable().optional(),
  dsTransportesConstaNaNota: z.boolean().nullable().optional(),
  mdfeId: z.string().uuid().nullable().optional(),
  cteId: z.string().uuid().nullable().optional(),
  itens: z
    .array(
      z.object({
        cProd: z.string().trim().max(80).default(""),
        cEan: z.string().trim().max(60).default("SEM GTIN"),
        cEanTrib: z.string().trim().max(60).default("SEM GTIN"),
        xProd: z.string().trim().min(1).max(300),
        uCom: z.string().trim().max(20).default("UN"),
        qCom: z.number().positive().max(100000),
        lote: z.string().trim().max(80).nullable().optional(),
      })
    )
    .optional(),
});

const addNfBodySchema = z.object({
  sessaoId: z.string().uuid("Sessão inválida."),
  nf: parsedNfBodySchema,
});

export async function POST(request: Request) {
  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-add-nf",
    rateLimitMax: 40,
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

  const parsed = addNfBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message:
          parsed.error.issues[0]?.message ||
          "Dados da NF faltante inválidos.",
      },
      { status: 400 }
    );
  }

  const { sessaoId, nf } = parsed.data;
  const { ctx, admin } = guard;

  const check = validarChaveNFe(nf.chaveAcesso);
  if (!check.valid) {
    return NextResponse.json(
      { ok: false, message: check.error },
      { status: 400 }
    );
  }

  const { data: sessao } = await admin
    .from("sessoes_conferencia")
    .select("id, codigo_sessao, tipo_operacao, status, conferente_principal_id")
    .eq("id", sessaoId)
    .eq("ativo", true)
    .maybeSingle();

  if (!sessao || sessao.tipo_operacao !== "ENTRADA") {
    return NextResponse.json(
      { ok: false, message: "Sessão de entrada não encontrada." },
      { status: 404 }
    );
  }

  if (sessao.status !== "ABERTA" && sessao.status !== "EM_CONFERENCIA") {
    return NextResponse.json(
      {
        ok: false,
        message:
          'Conferência está fechada. Reabra-a antes de vincular novas NFs.',
      },
      { status: 400 }
    );
  }

  const { data: auxRow } = await admin
    .from("sessoes_auxiliares")
    .select("id")
    .eq("sessao_id", sessaoId)
    .eq("usuario_id", ctx.currentUser.id)
    .eq("ativo", true)
    .maybeSingle();

  const isMember =
    sessao.conferente_principal_id === ctx.currentUser.id ||
    Boolean(auxRow) ||
    isEscritorioOrAdm(ctx.currentUser);

  if (!isMember) {
    return NextResponse.json(
      { ok: false, message: "Você não participa desta sessão de entrada." },
      { status: 403 }
    );
  }

  const treeLinks = await resolveTreeLinksForNfKeyInSupabase(
    admin,
    nf.chaveAcesso
  );
  const resolvedCteId = nf.cteId ?? treeLinks.cteId;
  const resolvedMdfeId = nf.mdfeId ?? treeLinks.mdfeId;

  const { data: existingNf } = await admin
    .from("notas_fiscais")
    .select("id, numero_nf, status, sessao_entrada_id, cte_id, mdfe_id")
    .eq("chave_acesso", nf.chaveAcesso)
    .maybeSingle();

  if (existingNf) {
    if (existingNf.sessao_entrada_id === sessaoId) {
      return NextResponse.json(
        { ok: false, message: `NF ${existingNf.numero_nf} já faz parte desta carga.` },
        { status: 409 }
      );
    }
    if (existingNf.status !== "AGUARDANDO_INICIO") {
      return NextResponse.json(
        {
          ok: false,
          message: `NF ${existingNf.numero_nf} já está registrada no sistema (${existingNf.status}).`,
        },
        { status: 409 }
      );
    }

    const { error: linkErr } = await admin
      .from("notas_fiscais")
      .update({
        sessao_entrada_id: sessaoId,
        status: "EM_CONFERENCIA",
        cte_id: existingNf.cte_id ?? resolvedCteId,
        mdfe_id: existingNf.mdfe_id ?? resolvedMdfeId,
      })
      .eq("id", existingNf.id);

    if (linkErr) {
      return NextResponse.json(
        { ok: false, message: linkErr.message },
        { status: 400 }
      );
    }

    await writeServerAuditLog(admin, ctx.currentUser, {
      categoria: "OPERACAO",
      acao: "NF_ADICIONADA_APOS_ETAPA1",
      tabelaAfetada: "notas_fiscais",
      registroId: String(existingNf.id),
      detalhes: `NF ${nf.numeroNf} vinculada à sessão ${sessao.codigo_sessao} pelo botão "+ Adicionar NF faltante".`,
    });

    return NextResponse.json({ ok: true, nfId: existingNf.id });
  }

  const derivedStatusConsulta =
    nf.statusConsulta ??
    (nf.origemDados === "PENDENTE_XML" || nf.origemDados === "PENDENTE_CONSULTA"
      ? "PENDENTE_XML"
      : nf.origemDados === "XML_UPLOAD" || nf.origemDados === "EXTERNAL_API"
      ? "COMPLETA"
      : "RESUMIDA");

  const { data: createdNf, error: nfErr } = await admin
    .from("notas_fiscais")
    .insert({
      chave_acesso: nf.chaveAcesso,
      numero_nf: nf.numeroNf,
      serie: nf.serie,
      uf_emitente: nf.ufEmitente.toUpperCase().slice(0, 2),
      aamm_emissao: nf.aammEmissao,
      emitente_razao_social: nf.emitenteRazaoSocial,
      emitente_nome_fantasia: nf.emitenteNomeFantasia ?? null,
      emitente_cnpj: nf.emitenteCnpj,
      destinatario_nome: nf.destinatarioNome,
      destinatario_documento: nf.destinatarioDocumento,
      destinatario_cidade: nf.destinatarioCidade,
      destinatario_uf: nf.destinatarioUf.toUpperCase().slice(0, 2),
      origem_dados: nf.origemDados,
      status_consulta: derivedStatusConsulta,
      data_emissao: nf.dataEmissao ?? null,
      transportadora_cnpj: nf.transportadoraCnpj ?? null,
      transportadora_nome: nf.transportadoraNome ?? null,
      ds_transportes_consta_na_nota: nf.dsTransportesConstaNaNota ?? null,
      sessao_entrada_id: sessaoId,
      cte_id: resolvedCteId,
      mdfe_id: resolvedMdfeId,
      quantidade_volumes_esperada: nf.quantidadeVolumesEsperada,
      quantidade_volumes_conferida_entrada: 0,
      quantidade_volumes_conferida_saida: 0,
      status: "EM_CONFERENCIA",
      ativo: true,
    })
    .select("id")
    .single();

  if (nfErr || !createdNf) {
    return NextResponse.json(
      { ok: false, message: nfErr?.message || `Falha ao incluir NF ${nf.numeroNf}.` },
      { status: 400 }
    );
  }

  if (nf.itens && nf.itens.length > 0) {
    await admin.from("nf_itens").insert(
      nf.itens.map((it) => ({
        nf_id: createdNf.id,
        c_prod: it.cProd,
        c_ean: it.cEan,
        c_ean_trib: it.cEanTrib,
        x_prod: it.xProd,
        u_com: it.uCom,
        q_com: it.qCom,
        lote: it.lote ?? null,
        q_conferida: 0,
        status: "PENDENTE",
        ativo: true,
      }))
    );
  }

  await admin.from("volumes").insert(
    nf.codigosVolumes.map((barcode, idx) => ({
      nota_fiscal_id: createdNf.id,
      numero_sequencial: idx + 1,
      codigo_barras: barcode.toUpperCase(),
      descricao_etiqueta: `Volume ${idx + 1}/${nf.quantidadeVolumesEsperada} — NF ${nf.numeroNf}`,
      ativo: true,
    }))
  );

  await writeServerAuditLog(admin, ctx.currentUser, {
    categoria: "OPERACAO",
    acao: "NF_ADICIONADA_APOS_ETAPA1",
    tabelaAfetada: "notas_fiscais",
    registroId: createdNf.id,
    detalhes: `NF ${nf.numeroNf} adicionada à sessão ${sessao.codigo_sessao} via "+ Adicionar NF faltante".`,
  });

  return NextResponse.json({ ok: true, nfId: createdNf.id }, { status: 201 });
}
