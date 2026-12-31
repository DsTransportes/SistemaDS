import { NextResponse } from "next/server";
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
import type { NFeParsedData, ParsedNFeItemInput } from "@/types/wms";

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

  let body: {
    chaveAcesso?: string;
    simulateFailure?: boolean;
    allowMockPreset?: boolean;
  } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { ok: false, error: "JSON inválido." },
      { status: 400 }
    );
  }

  const validated = nfeChaveSchema.safeParse(body.chaveAcesso ?? "");
  if (!validated.success) {
    return NextResponse.json(
      { ok: false, error: validated.error.issues[0]?.message || "Chave inválida." },
      { status: 400 }
    );
  }

  // Validação obrigatória Módulo 11 antes de qualquer consulta no banco ou externa
  const check = validarChaveNFe(validated.data);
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
          .select("c_prod, c_ean, c_ean_trib, x_prod, u_com, q_com")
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
          data: ext,
          integrationStatus,
        });
      }
    }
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
