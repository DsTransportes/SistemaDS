import { NextResponse } from "next/server";
import { parseNFeXml } from "@/lib/nfe/nf-data-provider";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { hasAnyAdminPermission, hasPermission } from "@/lib/security/permissions";
import {
  ensureSupabaseApiContext,
  writeServerAuditLog,
} from "@/lib/supabase/api-helpers";
import type { NFeParsedData } from "@/types/wms";

export interface XmlImportResultItem {
  fileName: string;
  ok: boolean;
  action?: "CREATED" | "UPDATED_CROSS_MATCHED" | "PARSED_ONLY";
  numeroNf?: string;
  chaveAcesso?: string;
  itensCount?: number;
  crossedItemsCount?: number;
  dsTransportesConstaNaNota?: boolean | null;
  data?: NFeParsedData;
  error?: string;
}

export async function POST(request: Request) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = checkRateLimit(`nfe-import-xml:${ip}`, 40);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: "Rate limit excedido no upload de XML." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const contentType = request.headers.get("content-type") || "";
  const rawFiles: Array<{ name: string; content: string }> = [];
  let companyCnpjFromClient: string | null = null;

  if (contentType.includes("multipart/form-data")) {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json(
        { ok: false, message: "Formulário multipart inválido." },
        { status: 400 }
      );
    }

    const cnpjField = formData.get("companyCnpj");
    if (typeof cnpjField === "string") {
      companyCnpjFromClient = cnpjField;
    }

    for (const entry of formData.getAll("files")) {
      if (entry instanceof File && entry.size > 0) {
        if (entry.size > 5 * 1024 * 1024) {
          return NextResponse.json(
            {
              ok: false,
              message: `Arquivo ${entry.name} excede o limite de 5 MB.`,
            },
            { status: 400 }
          );
        }
        rawFiles.push({ name: entry.name, content: await entry.text() });
      }
    }
    const single = formData.get("file");
    if (single instanceof File && single.size > 0 && rawFiles.length === 0) {
      rawFiles.push({ name: single.name, content: await single.text() });
    }
  } else {
    let body: {
      companyCnpj?: string | null;
      files?: Array<{ name?: string; content?: string }>;
    };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json(
        { ok: false, message: "JSON inválido." },
        { status: 400 }
      );
    }
    companyCnpjFromClient = body.companyCnpj ?? null;
    for (const f of body.files ?? []) {
      if (f.content) {
        rawFiles.push({
          name: f.name || "nf-e.xml",
          content: f.content,
        });
      }
    }
  }

  if (rawFiles.length === 0) {
    return NextResponse.json(
      { ok: false, message: "Selecione ao menos um arquivo .xml de NF-e." },
      { status: 400 }
    );
  }

  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE !== "supabase") {
    const results: XmlImportResultItem[] = rawFiles.map((f) => {
      const parsed = parseNFeXml(f.content, {
        companyCnpj: companyCnpjFromClient,
      });
      if (!parsed.ok) {
        return { fileName: f.name, ok: false, error: parsed.error };
      }
      return {
        fileName: f.name,
        ok: true,
        action: "PARSED_ONLY",
        numeroNf: parsed.data.numeroNf,
        chaveAcesso: parsed.data.chaveAcesso,
        itensCount: parsed.data.itens?.length ?? 0,
        dsTransportesConstaNaNota: parsed.data.dsTransportesConstaNaNota,
        data: parsed.data,
      };
    });

    return NextResponse.json({
      ok: results.some((r) => r.ok),
      mode: "prototype",
      results,
    });
  }

  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "nfe-import-xml-db",
    rateLimitMax: 40,
  });
  if (!guard.ok) return guard.response;

  const { ctx, admin } = guard;
  if (
    !hasPermission(ctx.currentUser, "recebimentoPrazos") &&
    !hasPermission(ctx.currentUser, "conferenciaEntrada") &&
    !hasAnyAdminPermission(ctx.currentUser)
  ) {
    return NextResponse.json(
      {
        ok: false,
        message: "Sem permissão para importar XML de NF-e.",
      },
      { status: 403 }
    );
  }

  const { data: empresaRow } = await admin
    .from("empresa_config")
    .select("cnpj")
    .limit(1)
    .maybeSingle();
  const companyCnpj = empresaRow?.cnpj
    ? String(empresaRow.cnpj)
    : companyCnpjFromClient;

  const results: XmlImportResultItem[] = [];

  for (const f of rawFiles) {
    const parsed = parseNFeXml(f.content, { companyCnpj });
    if (!parsed.ok) {
      results.push({ fileName: f.name, ok: false, error: parsed.error });
      continue;
    }

    const d = parsed.data;
    const { data: existingNf } = await admin
      .from("notas_fiscais")
      .select("*")
      .eq("chave_acesso", d.chaveAcesso)
      .maybeSingle();

    if (existingNf) {
      const nfId = String(existingNf.id);
      const nextExpectedVols = Math.max(
        Number(existingNf.quantidade_volumes_conferida_entrada ?? 0),
        d.quantidadeVolumesEsperada
      );

      const { error: updNfErr } = await admin
        .from("notas_fiscais")
        .update({
          numero_nf: d.numeroNf,
          serie: d.serie,
          uf_emitente: d.ufEmitente,
          aamm_emissao: d.aammEmissao,
          emitente_razao_social: d.emitenteRazaoSocial,
          emitente_nome_fantasia: d.emitenteNomeFantasia ?? null,
          emitente_cnpj: d.emitenteCnpj,
          destinatario_nome: d.destinatarioNome,
          destinatario_documento: d.destinatarioDocumento,
          destinatario_cidade: d.destinatarioCidade,
          destinatario_uf: d.destinatarioUf,
          data_emissao: d.dataEmissao ?? null,
          transportadora_cnpj: d.transportadoraCnpj ?? null,
          transportadora_nome: d.transportadoraNome ?? null,
          ds_transportes_consta_na_nota: d.dsTransportesConstaNaNota ?? null,
          quantidade_volumes_esperada: nextExpectedVols,
          origem_dados: "XML_UPLOAD",
          status_consulta: "COMPLETA",
        })
        .eq("id", nfId);

      if (updNfErr) {
        results.push({
          fileName: f.name,
          ok: false,
          error: updNfErr.message,
        });
        continue;
      }

      // Buscar itens já existentes e volumes/bipes já feitos para cruzamento automático
      const [{ data: existingItems }, { data: existingVols }, { data: existingCarga }] =
        await Promise.all([
          admin
            .from("nf_itens")
            .select("*")
            .eq("nf_id", nfId)
            .eq("ativo", true),
          admin
            .from("volumes")
            .select("*")
            .eq("nota_fiscal_id", nfId)
            .eq("ativo", true)
            .order("numero_sequencial", { ascending: true }),
          admin
            .from("conferencia_carga_itens")
            .select("*")
            .eq("nota_fiscal_id", nfId)
            .eq("removido", false),
        ]);

      // Inserir volumes faltantes caso XML traga quantidade maior que fallback anterior
      const currentVols = existingVols ?? [];
      if (d.quantidadeVolumesEsperada > currentVols.length) {
        const extraRows = [];
        const existingBarcodes = new Set(
          currentVols.map((v) => String(v.codigo_barras).toUpperCase())
        );
        for (let i = currentVols.length; i < d.quantidadeVolumesEsperada; i++) {
          const seq = i + 1;
          let candidate = `DS-${d.numeroNf.slice(-6)}-${String(seq).padStart(2, "0")}`;
          if (existingBarcodes.has(candidate)) {
            candidate = `${candidate}-X${seq}`;
          }
          existingBarcodes.add(candidate);
          extraRows.push({
            nota_fiscal_id: nfId,
            numero_sequencial: seq,
            codigo_barras: candidate,
            descricao_etiqueta: `Volume ${seq}/${d.quantidadeVolumesEsperada} — NF ${d.numeroNf}`,
            ativo: true,
          });
        }
        if (extraRows.length > 0) {
          await admin.from("volumes").insert(extraRows);
        }
      }

      let crossedItemsCount = 0;
      const scannedCodes: Array<{
        code: string;
        conferidoEm: string;
        conferidoPorId: string | null;
        conferidoPor: string | null;
      }> = [];

      for (const c of existingCarga ?? []) {
        scannedCodes.push({
          code: String(c.codigo_barras).toUpperCase(),
          conferidoEm: String(c.bipado_em),
          conferidoPorId: c.conferente_id ? String(c.conferente_id) : null,
          conferidoPor: c.conferente_codigo ? String(c.conferente_codigo) : null,
        });
      }
      if (scannedCodes.length === 0) {
        for (const v of currentVols) {
          if (v.conferido_entrada) {
            scannedCodes.push({
              code: String(v.codigo_barras).toUpperCase(),
              conferidoEm: String(
                v.conferido_entrada_em ?? new Date().toISOString()
              ),
              conferidoPorId: v.conferido_entrada_por
                ? String(v.conferido_entrada_por)
                : null,
              conferidoPor: v.conferido_entrada_codigo
                ? String(v.conferido_entrada_codigo)
                : null,
            });
          }
        }
      }

      if ((existingItems ?? []).length === 0 && (d.itens?.length ?? 0) > 0) {
        const itemsToInsert = (d.itens ?? []).map((it) => {
          let qConf = 0;
          let confEm: string | null = null;
          let confPorId: string | null = null;
          let confPor: string | null = null;

          const validEans = new Set(
            [it.cEan.toUpperCase(), it.cEanTrib.toUpperCase()].filter(
              (e) => e !== "" && e !== "SEM GTIN"
            )
          );

          if (validEans.size > 0) {
            for (let idx = scannedCodes.length - 1; idx >= 0 && qConf < it.qCom; idx--) {
              if (validEans.has(scannedCodes[idx].code)) {
                qConf = Math.min(it.qCom, qConf + 1);
                confEm = scannedCodes[idx].conferidoEm;
                confPorId = scannedCodes[idx].conferidoPorId;
                confPor = scannedCodes[idx].conferidoPor;
                crossedItemsCount++;
                scannedCodes.splice(idx, 1);
              }
            }
          }

          return {
            nf_id: nfId,
            c_prod: it.cProd,
            c_ean: it.cEan,
            c_ean_trib: it.cEanTrib,
            x_prod: it.xProd,
            u_com: it.uCom,
            q_com: it.qCom,
            lote: it.lote ?? null,
            q_conferida: qConf,
            status: qConf >= it.qCom ? "CONFERIDO" : "PENDENTE",
            conferido_em: confEm,
            conferido_por_id: confPorId,
            conferido_por: confPor,
            confirmado_manual: false,
            ativo: true,
          };
        });

        await admin.from("nf_itens").insert(itemsToInsert);
      }

      await writeServerAuditLog(admin, ctx.currentUser, {
        categoria: "OPERACAO",
        acao: "XML_IMPORTADO_VINCULADO_NF_EXISTENTE",
        tabelaAfetada: "notas_fiscais",
        registroId: nfId,
        detalhes: `XML da NF ${d.numeroNf} vinculado à nota existente (${existingNf.origem_dados} → XML_UPLOAD) com ${d.itens?.length ?? 0} item(ns) e ${crossedItemsCount} cruzamento(s) automático(s).`,
      });

      results.push({
        fileName: f.name,
        ok: true,
        action: "UPDATED_CROSS_MATCHED",
        numeroNf: d.numeroNf,
        chaveAcesso: d.chaveAcesso,
        itensCount: d.itens?.length ?? 0,
        crossedItemsCount,
        dsTransportesConstaNaNota: d.dsTransportesConstaNaNota,
        data: { ...d, nfExistenteId: nfId },
      });
      continue;
    }

    // Inserção prévia (AGUARDANDO_INICIO) para futura abertura na doca ou consulta
    const { data: createdNf, error: insNfErr } = await admin
      .from("notas_fiscais")
      .insert({
        chave_acesso: d.chaveAcesso,
        numero_nf: d.numeroNf,
        serie: d.serie,
        uf_emitente: d.ufEmitente,
        aamm_emissao: d.aammEmissao,
        emitente_razao_social: d.emitenteRazaoSocial,
        emitente_nome_fantasia: d.emitenteNomeFantasia ?? null,
        emitente_cnpj: d.emitenteCnpj,
        destinatario_nome: d.destinatarioNome,
        destinatario_documento: d.destinatarioDocumento,
        destinatario_cidade: d.destinatarioCidade,
        destinatario_uf: d.destinatarioUf,
        data_emissao: d.dataEmissao ?? null,
        transportadora_cnpj: d.transportadoraCnpj ?? null,
        transportadora_nome: d.transportadoraNome ?? null,
        ds_transportes_consta_na_nota: d.dsTransportesConstaNaNota ?? null,
        origem_dados: "XML_UPLOAD",
        status_consulta: "COMPLETA",
        sessao_entrada_id: null,
        quantidade_volumes_esperada: d.quantidadeVolumesEsperada,
        quantidade_volumes_conferida_entrada: 0,
        quantidade_volumes_conferida_saida: 0,
        status: "AGUARDANDO_INICIO",
        ativo: true,
      })
      .select("id")
      .single();

    if (insNfErr || !createdNf) {
      results.push({
        fileName: f.name,
        ok: false,
        error: insNfErr?.message || `Falha ao salvar XML da NF ${d.numeroNf}.`,
      });
      continue;
    }

    if ((d.itens?.length ?? 0) > 0) {
      await admin.from("nf_itens").insert(
        (d.itens ?? []).map((it) => ({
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
      d.codigosVolumes.map((barcode, idx) => ({
        nota_fiscal_id: createdNf.id,
        numero_sequencial: idx + 1,
        codigo_barras: barcode.toUpperCase(),
        descricao_etiqueta: `Volume ${idx + 1}/${d.quantidadeVolumesEsperada} — NF ${d.numeroNf}`,
        ativo: true,
      }))
    );

    await writeServerAuditLog(admin, ctx.currentUser, {
      categoria: "OPERACAO",
      acao: "XML_IMPORTADO_PRE_CADASTRO",
      tabelaAfetada: "notas_fiscais",
      registroId: String(createdNf.id),
      detalhes: `XML da NF ${d.numeroNf} importado antecipadamente (${d.itens?.length ?? 0} item(ns), ${d.quantidadeVolumesEsperada} vol(s)).`,
    });

    results.push({
      fileName: f.name,
      ok: true,
      action: "CREATED",
      numeroNf: d.numeroNf,
      chaveAcesso: d.chaveAcesso,
      itensCount: d.itens?.length ?? 0,
      crossedItemsCount: 0,
      dsTransportesConstaNaNota: d.dsTransportesConstaNaNota,
      data: { ...d, nfExistenteId: String(createdNf.id) },
    });
  }

  return NextResponse.json({
    ok: results.some((r) => r.ok),
    mode: "supabase",
    results,
  });
}
