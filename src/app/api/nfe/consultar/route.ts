import { NextResponse } from "next/server";
import { z } from "zod";
import {
  buildPendingXmlFallback,
  getNfeServerIntegrationStatus,
  queryInfosimplesNfe,
  validarChaveNFe,
} from "@/lib/nfe/nf-data-provider";
import { parseNfeAccessKey } from "@/lib/nfe-parser";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { nfeChaveSchema } from "@/lib/security/validation";
import {
  ensureSupabaseApiContext,
  writeServerAuditLog,
} from "@/lib/supabase/api-helpers";
import { resolveTreeLinksForNfKeyInSupabase } from "@/lib/supabase/tree-persistence";
import type { NFeParsedData, ParsedNFeItemInput } from "@/types/wms";

const consultarNfeBodySchema = z.object({
  chaveAcesso: nfeChaveSchema,
  simulateFailure: z.boolean().optional(),
  allowMockPreset: z.boolean().optional(),
});

async function persistEtapa1NfInSupabase(params: {
  admin: ReturnType<typeof import("@/lib/supabase/server").createWmsAdminClient>;
  actor: NonNullable<Awaited<ReturnType<typeof ensureSupabaseApiContext>> extends infer R ? (R extends { ok: true; ctx: infer C } ? (C extends { currentUser: infer U } ? U : never) : never) : never>;
  nf: NFeParsedData;
  existingNf: Record<string, unknown> | null;
}): Promise<string | null> {
  const { admin, actor, nf, existingNf } = params;
  const derivedStatusConsulta =
    nf.statusConsulta ??
    (nf.origemDados === "PENDENTE_XML" || nf.origemDados === "PENDENTE_CONSULTA"
      ? "PENDENTE_XML"
      : nf.origemDados === "XML_UPLOAD" || nf.origemDados === "EXTERNAL_API"
      ? "COMPLETA"
      : "RESUMIDA");

  if (existingNf) {
    const nfId = String(existingNf.id);
    const treeLinks = await resolveTreeLinksForNfKeyInSupabase(
      admin,
      nf.chaveAcesso
    );
    const nextCteId = existingNf.cte_id
      ? String(existingNf.cte_id)
      : treeLinks.cteId;
    const nextMdfeId = existingNf.mdfe_id
      ? String(existingNf.mdfe_id)
      : treeLinks.mdfeId;

    if (
      String(existingNf.status ?? "") === "AGUARDANDO_INICIO" &&
      ["PENDENTE_XML", "PENDENTE_CONSULTA"].includes(String(existingNf.origem_dados ?? "")) &&
      !["PENDENTE_XML", "PENDENTE_CONSULTA"].includes(nf.origemDados)
    ) {
      await admin
        .from("notas_fiscais")
        .update({
          emitente_razao_social: nf.emitenteRazaoSocial,
          emitente_nome_fantasia: nf.emitenteNomeFantasia ?? null,
          emitente_cnpj: nf.emitenteCnpj,
          destinatario_nome: nf.destinatarioNome,
          destinatario_documento: nf.destinatarioDocumento,
          destinatario_cidade: nf.destinatarioCidade,
          destinatario_uf: nf.destinatarioUf.toUpperCase().slice(0, 2),
          origem_dados: nf.origemDados,
          status_consulta: derivedStatusConsulta,
          quantidade_volumes_esperada: nf.quantidadeVolumesEsperada,
          cte_id: nextCteId,
          mdfe_id: nextMdfeId,
        })
        .eq("id", nfId);

      if (nf.itens && nf.itens.length > 0) {
        const { count } = await admin
          .from("nf_itens")
          .select("id", { count: "exact", head: true })
          .eq("nf_id", nfId)
          .eq("ativo", true);
        if (!count || count === 0) {
          await admin.from("nf_itens").insert(
            nf.itens.map((it) => ({
              nf_id: nfId,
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
      }
    } else if (nextCteId !== existingNf.cte_id || nextMdfeId !== existingNf.mdfe_id) {
      await admin
        .from("notas_fiscais")
        .update({
          cte_id: nextCteId,
          mdfe_id: nextMdfeId,
        })
        .eq("id", nfId);
    }
    return nfId;
  }

  const treeLinks = await resolveTreeLinksForNfKeyInSupabase(
    admin,
    nf.chaveAcesso
  );

  const { data: createdNf, error: insErr } = await admin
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
      sessao_entrada_id: null,
      cte_id: nf.cteId ?? treeLinks.cteId,
      mdfe_id: nf.mdfeId ?? treeLinks.mdfeId,
      quantidade_volumes_esperada: nf.quantidadeVolumesEsperada,
      quantidade_volumes_conferida_entrada: 0,
      quantidade_volumes_conferida_saida: 0,
      status: "AGUARDANDO_INICIO",
      ativo: true,
    })
    .select("id")
    .single();

  if (insErr || !createdNf) return null;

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

  await writeServerAuditLog(admin, actor, {
    categoria: "OPERACAO",
    acao: "NF_IDENTIFICADA_ETAPA1",
    tabelaAfetada: "notas_fiscais",
    registroId: String(createdNf.id),
    detalhes: `NF ${nf.numeroNf} (${nf.origemDados}) identificada na Etapa 1 com ${nf.itens?.length ?? 0} item(ns) salvos em nf_itens (q_conferida = 0).`,
  });

  return String(createdNf.id);
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    status: getNfeServerIntegrationStatus(),
  });
}

export async function POST(request: Request) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = checkRateLimit(`nfe-consultar:${ip}`, 60);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: "Rate limit excedido na consulta de NF-e." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "JSON inválido." },
      { status: 400 }
    );
  }

  const parsedBody = consultarNfeBodySchema.safeParse(rawBody);
  if (!parsedBody.success) {
    return NextResponse.json(
      {
        ok: false,
        error: parsedBody.error.issues[0]?.message || "Chave inválida.",
      },
      { status: 400 }
    );
  }
  const body = parsedBody.data;
  const check = validarChaveNFe(body.chaveAcesso);
  if (!check.valid) {
    return NextResponse.json({ ok: false, error: check.error }, { status: 400 });
  }

  const integrationStatus = getNfeServerIntegrationStatus();
  const isSupabaseMode =
    process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE === "supabase";

  let companyCnpj: string | null = null;

  // Prioridade 1: Já existe no banco (ex.: pré-importada via arquivo .xml)
  if (isSupabaseMode) {
    const guard = await ensureSupabaseApiContext(request, {
      rateLimitKey: "nfe-consultar-db",
      rateLimitMax: 60,
    });
    if (!guard.ok) return guard.response;

    const { ctx, admin } = guard;

    const { data: empresaRow } = await admin
      .from("empresa_config")
      .select("cnpj")
      .limit(1)
      .maybeSingle();
    companyCnpj = empresaRow?.cnpj ? String(empresaRow.cnpj) : null;

    const { data: existingNf } = await admin
      .from("notas_fiscais")
      .select("*")
      .eq("chave_acesso", check.chaveLimpa)
      .eq("ativo", true)
      .maybeSingle();

    if (
      existingNf &&
      !["PENDENTE_XML", "PENDENTE_CONSULTA"].includes(
        String(existingNf.origem_dados)
      ) &&
      existingNf.status_consulta !== "PENDENTE_XML"
    ) {
      const [{ data: volRows }, { data: itemRows }] = await Promise.all([
        admin
          .from("volumes")
          .select("codigo_barras")
          .eq("nota_fiscal_id", existingNf.id)
          .eq("ativo", true)
          .order("numero_sequencial", { ascending: true }),
        admin
          .from("nf_itens")
          .select("c_prod, c_ean, c_ean_trib, x_prod, u_com, q_com, lote")
          .eq("nf_id", existingNf.id)
          .eq("ativo", true)
          .order("criado_em", { ascending: true }),
      ]);

      const dbItems: ParsedNFeItemInput[] = (itemRows ?? []).map((r) => ({
        cProd: String(r.c_prod ?? ""),
        cEan: String(r.c_ean ?? "SEM GTIN"),
        cEanTrib: String(r.c_ean_trib ?? "SEM GTIN"),
        xProd: String(r.x_prod ?? ""),
        uCom: String(r.u_com ?? "UN"),
        qCom: Number(r.q_com ?? 1),
        lote: r.lote ? String(r.lote) : null,
      }));

      const dataFromDb: NFeParsedData = {
        chaveAcesso: check.chaveLimpa,
        validaDigito: true,
        ufEmitente: String(existingNf.uf_emitente ?? "SP"),
        aammEmissao: String(existingNf.aamm_emissao ?? check.aamm),
        emitenteCnpj: String(existingNf.emitente_cnpj ?? ""),
        modelo: check.modelo,
        serie: String(existingNf.serie ?? check.serie),
        numeroNf: String(existingNf.numero_nf ?? check.numeroNf),
        dataEmissao: existingNf.data_emissao
          ? String(existingNf.data_emissao)
          : null,
        emitenteRazaoSocial: String(existingNf.emitente_razao_social ?? ""),
        emitenteNomeFantasia: existingNf.emitente_nome_fantasia
          ? String(existingNf.emitente_nome_fantasia)
          : null,
        destinatarioNome: String(existingNf.destinatario_nome ?? ""),
        destinatarioDocumento: String(existingNf.destinatario_documento ?? ""),
        destinatarioCidade: String(existingNf.destinatario_cidade ?? ""),
        destinatarioUf: String(existingNf.destinatario_uf ?? "SP"),
        quantidadeVolumesEsperada: Number(
          existingNf.quantidade_volumes_esperada ?? 1
        ),
        codigosVolumes: (volRows ?? []).map((v) => String(v.codigo_barras)),
        transportadoraCnpj: existingNf.transportadora_cnpj
          ? String(existingNf.transportadora_cnpj)
          : null,
        transportadoraNome: existingNf.transportadora_nome
          ? String(existingNf.transportadora_nome)
          : null,
        dsTransportesConstaNaNota:
          typeof existingNf.ds_transportes_consta_na_nota === "boolean"
            ? existingNf.ds_transportes_consta_na_nota
            : null,
        itens: dbItems,
        origemDados: existingNf.origem_dados as NFeParsedData["origemDados"],
        statusConsulta:
          (existingNf.status_consulta as NFeParsedData["statusConsulta"]) ??
          "COMPLETA",
        nfExistenteId: String(existingNf.id),
        cteId: existingNf.cte_id ? String(existingNf.cte_id) : null,
        mdfeId: existingNf.mdfe_id ? String(existingNf.mdfe_id) : null,
      };

      return NextResponse.json({
        ok: true,
        fonte: "BANCO_XML",
        data: dataFromDb,
        integrationStatus,
      });
    }

    // Prioridade 2: API externa ativa (Infosimples)
    if (integrationStatus.externalApiActive && !body.simulateFailure) {
      const ext = await queryInfosimplesNfe({
        chaveLimpa: check.chaveLimpa,
        companyCnpj,
      });
      if (ext) {
        if (existingNf) {
          await admin
            .from("notas_fiscais")
            .update({
              emitente_razao_social: ext.emitenteRazaoSocial,
              emitente_nome_fantasia: ext.emitenteNomeFantasia ?? null,
              emitente_cnpj: ext.emitenteCnpj,
              destinatario_nome: ext.destinatarioNome,
              destinatario_documento: ext.destinatarioDocumento,
              destinatario_cidade: ext.destinatarioCidade,
              destinatario_uf: ext.destinatarioUf,
              data_emissao: ext.dataEmissao ?? null,
              transportadora_cnpj: ext.transportadoraCnpj ?? null,
              transportadora_nome: ext.transportadoraNome ?? null,
              ds_transportes_consta_na_nota:
                ext.dsTransportesConstaNaNota ?? null,
              origem_dados: "EXTERNAL_API",
              status_consulta: ext.statusConsulta ?? "COMPLETA",
            })
            .eq("id", existingNf.id);

          if (ext.itens && ext.itens.length > 0) {
            const { count } = await admin
              .from("nf_itens")
              .select("id", { count: "exact", head: true })
              .eq("nf_id", existingNf.id)
              .eq("ativo", true);
            if (!count || count === 0) {
              await admin.from("nf_itens").insert(
                ext.itens.map((it) => ({
                  nf_id: existingNf.id,
                  c_prod: it.cProd,
                  c_ean: it.cEan,
                  c_ean_trib: it.cEanTrib,
                  x_prod: it.xProd,
                  u_com: it.uCom,
                  q_com: it.qCom,
                  lote: it.lote ?? null,
                  q_conferida: 0,
                  status: "PENDENTE",
                }))
              );
            }
          }

          await writeServerAuditLog(admin, ctx.currentUser, {
            categoria: "OPERACAO",
            acao: "CONSULTA_INFOSIMPLES_ATUALIZADA",
            tabelaAfetada: "notas_fiscais",
            registroId: String(existingNf.id),
            detalhes: `NF ${ext.numeroNf} atualizada automaticamente via API Infosimples.`,
          });
        }

        return NextResponse.json({
          ok: true,
          fonte: "INFOSIMPLES",
          data: { ...ext, nfExistenteId: existingNf ? String(existingNf.id) : await persistEtapa1NfInSupabase({ admin, actor: ctx.currentUser, nf: ext, existingNf: null }) },
          integrationStatus,
        });
      }
    }

    // Fallback opcional em Supabase quando em modo mock
    if (
      body.allowMockPreset &&
      integrationStatus.providerMode === "mock" &&
      !body.simulateFailure
    ) {
      const mockRes = parseNfeAccessKey(check.chaveLimpa, {
        simulateLookupFailure: false,
      });
      if (mockRes.ok) {
        const mockData: NFeParsedData = {
          ...mockRes.data,
          origemDados: "MOCK",
          statusConsulta: "RESUMIDA",
        };
        const persistedId = await persistEtapa1NfInSupabase({
          admin,
          actor: ctx.currentUser,
          nf: mockData,
          existingNf: (existingNf as Record<string, unknown> | null) ?? null,
        });
        return NextResponse.json({
          ok: true,
          fonte: "MOCK",
          data: { ...mockData, nfExistenteId: persistedId },
          integrationStatus,
        });
      }
    }

    const pendingFallback = buildPendingXmlFallback(check.chaveLimpa);
    if (!pendingFallback.ok) {
      return NextResponse.json(
        { ok: false, error: pendingFallback.error },
        { status: 422 }
      );
    }
    const persistedId = await persistEtapa1NfInSupabase({
      admin,
      actor: ctx.currentUser,
      nf: pendingFallback.data,
      existingNf: (existingNf as Record<string, unknown> | null) ?? null,
    });
    return NextResponse.json({
      ok: true,
      fonte: "PENDENTE_XML",
      data: { ...pendingFallback.data, nfExistenteId: persistedId },
      integrationStatus,
    });
  } else if (integrationStatus.externalApiActive && !body.simulateFailure) {
    // Em modo prototype também consulta Infosimples no servidor caso NFE_API_KEY esteja configurada
    const ext = await queryInfosimplesNfe({
      chaveLimpa: check.chaveLimpa,
      companyCnpj,
    });
    if (ext) {
      return NextResponse.json({
        ok: true,
        fonte: "INFOSIMPLES",
        data: ext,
        integrationStatus,
      });
    }
  }

  // Fallback opcional para simulação de demonstração caso habilitado explicitamente em modo mock
  if (
    body.allowMockPreset &&
    integrationStatus.providerMode === "mock" &&
    !body.simulateFailure
  ) {
    const mockRes = parseNfeAccessKey(check.chaveLimpa, {
      simulateLookupFailure: false,
    });
    if (mockRes.ok) {
      return NextResponse.json({
        ok: true,
        fonte: "MOCK",
        data: {
          ...mockRes.data,
          origemDados: "MOCK",
          statusConsulta: "RESUMIDA",
        },
        integrationStatus,
      });
    }
  }

  // Prioridade 3: Sem XML e sem API ativada -> Extrai dados básicos da chave como PENDENTE_XML sem travar doca
  const pendingFallback = buildPendingXmlFallback(check.chaveLimpa);
  if (!pendingFallback.ok) {
    return NextResponse.json(
      { ok: false, error: pendingFallback.error },
      { status: 422 }
    );
  }

  return NextResponse.json({
    ok: true,
    fonte: "PENDENTE_XML",
    data: pendingFallback.data,
    integrationStatus,
  });
}
