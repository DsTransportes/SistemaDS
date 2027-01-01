if (typeof window !== "undefined") {
  throw new Error(
    "tree-persistence.ts é exclusivo de código server-side (Route Handlers / Server Actions)."
  );
}

import { writeServerAuditLog } from "@/lib/supabase/api-helpers";
import type {
  CteParsedData,
  MdfeParsedData,
  NFeParsedData,
  Usuario,
} from "@/types/wms";

type AdminClient = ReturnType<
  typeof import("@/lib/supabase/server").createWmsAdminClient
>;

/**
 * Busca vínculos pendentes ou ativos em `documentos_vinculados` para uma chave de NF-e (55),
 * marca como `VINCULADO` e retorna `{ cteId, mdfeId }`.
 */
export async function resolveTreeLinksForNfKeyInSupabase(
  admin: AdminClient,
  chaveAcesso: string
): Promise<{ cteId: string | null; mdfeId: string | null }> {
  const now = new Date().toISOString();
  const { data: links } = await admin
    .from("documentos_vinculados")
    .select("id, documento_pai_tipo, documento_pai_id")
    .eq("chave_filha", chaveAcesso)
    .eq("modelo_filho", "55")
    .eq("ativo", true);

  let cteId: string | null = null;
  let mdfeId: string | null = null;

  for (const row of links ?? []) {
    if (String(row.documento_pai_tipo) === "CTE") {
      cteId = String(row.documento_pai_id);
    } else if (String(row.documento_pai_tipo) === "MDFE") {
      mdfeId = String(row.documento_pai_id);
    }
  }

  if (cteId && !mdfeId) {
    const { data: cteRow } = await admin
      .from("cte_documentos")
      .select("mdfe_id")
      .eq("id", cteId)
      .maybeSingle();
    if (cteRow?.mdfe_id) {
      mdfeId = String(cteRow.mdfe_id);
    }
  }

  if (links && links.length > 0) {
    await admin
      .from("documentos_vinculados")
      .update({ status: "VINCULADO", atualizado_em: now })
      .in(
        "id",
        links.map((l) => l.id)
      );
  }

  return { cteId, mdfeId };
}

/**
 * Upsert de MDF-e (Modelo 58) + vínculos de CT-es (57) e NF-es (55) na árvore.
 */
export async function upsertMdfeTreeInSupabase(params: {
  admin: AdminClient;
  actor: Usuario;
  parsed: MdfeParsedData;
}): Promise<{ ok: true; mdfeId: string; linkedCount: number } | { ok: false; error: string }> {
  const { admin, actor, parsed } = params;
  const now = new Date().toISOString();

  const { data: existing } = await admin
    .from("mdfe_documentos")
    .select("id, numero, serie, motorista_nome, placa, origem_dados")
    .eq("chave", parsed.chave)
    .maybeSingle();

  let mdfeId = existing ? String(existing.id) : "";

  if (existing) {
    const { error } = await admin
      .from("mdfe_documentos")
      .update({
        numero: parsed.numero || existing.numero,
        serie: parsed.serie || existing.serie,
        cnpj_emitente: parsed.cnpjEmitente,
        motorista_nome: parsed.motoristaNome ?? existing.motorista_nome ?? null,
        placa: parsed.placa ?? existing.placa ?? null,
        origem_dados: parsed.origemDados,
        atualizado_em: now,
      })
      .eq("id", mdfeId);
    if (error) return { ok: false, error: error.message };
  } else {
    const { data: created, error } = await admin
      .from("mdfe_documentos")
      .insert({
        chave: parsed.chave,
        numero: parsed.numero,
        serie: parsed.serie,
        cnpj_emitente: parsed.cnpjEmitente,
        motorista_nome: parsed.motoristaNome ?? null,
        placa: parsed.placa ?? null,
        origem_dados: parsed.origemDados,
        ativo: true,
        criado_em: now,
        atualizado_em: now,
      })
      .select("id")
      .single();

    if (error || !created) {
      return { ok: false, error: error?.message || "Falha ao salvar MDF-e." };
    }
    mdfeId = String(created.id);
  }

  let linkedCount = 0;

  if (parsed.chavesCteVinculadas.length > 0) {
    const { data: existingCtes } = await admin
      .from("cte_documentos")
      .select("id, chave")
      .in("chave", parsed.chavesCteVinculadas)
      .eq("ativo", true);

    const existingCteMap = new Map(
      (existingCtes ?? []).map((c) => [String(c.chave), String(c.id)])
    );

    if (existingCtes && existingCtes.length > 0) {
      const cteIds = existingCtes.map((c) => String(c.id));
      await admin
        .from("cte_documentos")
        .update({ mdfe_id: mdfeId, atualizado_em: now })
        .in("id", cteIds);
      await admin
        .from("notas_fiscais")
        .update({ mdfe_id: mdfeId, atualizado_em: now })
        .in("cte_id", cteIds)
        .is("mdfe_id", null);
    }

    const vinculosRows = parsed.chavesCteVinculadas.map((chaveFilha) => {
      const matched = existingCteMap.has(chaveFilha);
      if (matched) linkedCount++;
      return {
        documento_pai_tipo: "MDFE",
        documento_pai_id: mdfeId,
        chave_filha: chaveFilha,
        modelo_filho: "57",
        status: matched ? "VINCULADO" : "AGUARDANDO_XML",
        ativo: true,
        atualizado_em: now,
      };
    });

    await admin
      .from("documentos_vinculados")
      .upsert(vinculosRows, {
        onConflict: "documento_pai_tipo,documento_pai_id,chave_filha",
      });
  }

  if (parsed.chavesNfeVinculadas.length > 0) {
    const { data: existingNfs } = await admin
      .from("notas_fiscais")
      .select("id, chave_acesso")
      .in("chave_acesso", parsed.chavesNfeVinculadas)
      .eq("ativo", true);

    const existingNfMap = new Map(
      (existingNfs ?? []).map((n) => [String(n.chave_acesso), String(n.id)])
    );

    if (existingNfs && existingNfs.length > 0) {
      await admin
        .from("notas_fiscais")
        .update({ mdfe_id: mdfeId, atualizado_em: now })
        .in(
          "id",
          existingNfs.map((n) => n.id)
        );
    }

    const nfVinculos = parsed.chavesNfeVinculadas.map((chaveFilha) => {
      const matched = existingNfMap.has(chaveFilha);
      if (matched) linkedCount++;
      return {
        documento_pai_tipo: "MDFE",
        documento_pai_id: mdfeId,
        chave_filha: chaveFilha,
        modelo_filho: "55",
        status: matched ? "VINCULADO" : "AGUARDANDO_XML",
        ativo: true,
        atualizado_em: now,
      };
    });

    await admin
      .from("documentos_vinculados")
      .upsert(nfVinculos, {
        onConflict: "documento_pai_tipo,documento_pai_id,chave_filha",
      });
  }

  await writeServerAuditLog(admin, actor, {
    categoria: "OPERACAO",
    acao: "MDFE_IMPORTADO_TREE",
    tabelaAfetada: "mdfe_documentos",
    registroId: mdfeId,
    detalhes: `MDF-e ${parsed.numero} (${parsed.origemDados}) salvo com ${parsed.chavesCteVinculadas.length} CT-e(s) e ${parsed.chavesNfeVinculadas.length} NF-e(s) referenciada(s).`,
  });

  return { ok: true, mdfeId, linkedCount };
}

/**
 * Upsert de CT-e (Modelo 57) + registro/vínculo automático de todas as NF-es filhas.
 */
export async function upsertCteTreeInSupabase(params: {
  admin: AdminClient;
  actor: Usuario;
  parsed: CteParsedData;
}): Promise<
  | { ok: true; cteId: string; mdfeId: string | null; linkedCount: number }
  | { ok: false; error: string }
> {
  const { admin, actor, parsed } = params;
  const now = new Date().toISOString();

  const { data: parentMdfeLinks } = await admin
    .from("documentos_vinculados")
    .select("id, documento_pai_id")
    .eq("documento_pai_tipo", "MDFE")
    .eq("modelo_filho", "57")
    .eq("chave_filha", parsed.chave)
    .eq("ativo", true)
    .limit(1);

  const { data: existing } = await admin
    .from("cte_documentos")
    .select("id, mdfe_id, origem_dados, volumes_total")
    .eq("chave", parsed.chave)
    .maybeSingle();

  const resolvedMdfeId =
    parentMdfeLinks?.[0]?.documento_pai_id
      ? String(parentMdfeLinks[0].documento_pai_id)
      : existing?.mdfe_id
      ? String(existing.mdfe_id)
      : null;

  let cteId = existing ? String(existing.id) : "";

  if (existing) {
    const nextOrigem =
      parsed.origemDados === "XML_UPLOAD" || existing.origem_dados !== "XML_UPLOAD"
        ? parsed.origemDados
        : String(existing.origem_dados);
    const { error } = await admin
      .from("cte_documentos")
      .update({
        numero: parsed.numero,
        serie: parsed.serie,
        cnpj_transportadora: parsed.cnpjTransportadora,
        remetente: parsed.remetente,
        destinatario: parsed.destinatario,
        peso_total: parsed.pesoTotal,
        volumes_total: Math.max(parsed.volumesTotal, Number(existing.volumes_total ?? 0)),
        mdfe_id: resolvedMdfeId,
        origem_dados: nextOrigem,
        atualizado_em: now,
      })
      .eq("id", cteId);

    if (error) return { ok: false, error: error.message };
  } else {
    const { data: created, error } = await admin
      .from("cte_documentos")
      .insert({
        chave: parsed.chave,
        numero: parsed.numero,
        serie: parsed.serie,
        cnpj_transportadora: parsed.cnpjTransportadora,
        remetente: parsed.remetente,
        destinatario: parsed.destinatario,
        peso_total: parsed.pesoTotal,
        volumes_total: parsed.volumesTotal,
        mdfe_id: resolvedMdfeId,
        origem_dados: parsed.origemDados,
        ativo: true,
        criado_em: now,
        atualizado_em: now,
      })
      .select("id")
      .single();

    if (error || !created) {
      return { ok: false, error: error?.message || "Falha ao salvar CT-e." };
    }
    cteId = String(created.id);
  }

  if (parentMdfeLinks && parentMdfeLinks.length > 0) {
    await admin
      .from("documentos_vinculados")
      .update({ status: "VINCULADO", atualizado_em: now })
      .eq("id", parentMdfeLinks[0].id);
  }

  let linkedCount = 0;

  if (parsed.chavesNfeVinculadas.length > 0) {
    const { data: existingNfs } = await admin
      .from("notas_fiscais")
      .select("id, chave_acesso, mdfe_id")
      .in("chave_acesso", parsed.chavesNfeVinculadas)
      .eq("ativo", true);

    const existingNfMap = new Map(
      (existingNfs ?? []).map((n) => [String(n.chave_acesso), n])
    );

    if (existingNfs && existingNfs.length > 0) {
      for (const nfRow of existingNfs) {
        await admin
          .from("notas_fiscais")
          .update({
            cte_id: cteId,
            mdfe_id: nfRow.mdfe_id ?? resolvedMdfeId ?? null,
            atualizado_em: now,
          })
          .eq("id", nfRow.id);
      }
    }

    const vinculosRows = parsed.chavesNfeVinculadas.map((chaveFilha) => {
      const matched = existingNfMap.has(chaveFilha);
      if (matched) linkedCount++;
      return {
        documento_pai_tipo: "CTE",
        documento_pai_id: cteId,
        chave_filha: chaveFilha,
        modelo_filho: "55",
        status: matched ? "VINCULADO" : "AGUARDANDO_XML",
        ativo: true,
        atualizado_em: now,
      };
    });

    await admin
      .from("documentos_vinculados")
      .upsert(vinculosRows, {
        onConflict: "documento_pai_tipo,documento_pai_id,chave_filha",
      });
  }

  await writeServerAuditLog(admin, actor, {
    categoria: "OPERACAO",
    acao: "CTE_IMPORTADO_TREE",
    tabelaAfetada: "cte_documentos",
    registroId: cteId,
    detalhes: `CT-e ${parsed.numero} (${parsed.origemDados}) salvo com ${parsed.chavesNfeVinculadas.length} NF-e(s) vinculada(s) (${linkedCount} já localizada(s) no sistema).`,
  });

  return { ok: true, cteId, mdfeId: resolvedMdfeId, linkedCount };
}

/**
 * Persiste NF-e (55) por upsert pela chave de 44 dígitos (XML ou PDF_FALLBACK),
 * preenchendo automaticamente cte_id/mdfe_id e cruzando itens já bipados.
 */
export async function upsertNfDocumentInSupabase(params: {
  admin: AdminClient;
  actor: Usuario;
  d: NFeParsedData;
}): Promise<
  | {
      ok: true;
      nfId: string;
      action: "CREATED" | "UPDATED_CROSS_MATCHED";
      crossedItemsCount: number;
      cteId: string | null;
      mdfeId: string | null;
    }
  | { ok: false; error: string }
> {
  const { admin, actor, d } = params;
  const now = new Date().toISOString();

  const treeLinks = await resolveTreeLinksForNfKeyInSupabase(admin, d.chaveAcesso);

  const { data: existingNf } = await admin
    .from("notas_fiscais")
    .select("*")
    .eq("chave_acesso", d.chaveAcesso)
    .maybeSingle();

  if (existingNf) {
    const nfId = String(existingNf.id);
    const existingOrigin = String(existingNf.origem_dados ?? "");
    const isExistingFullXmlOrApi =
      existingOrigin === "XML_UPLOAD" || existingOrigin === "EXTERNAL_API";

    const nextCteId = existingNf.cte_id
      ? String(existingNf.cte_id)
      : treeLinks.cteId;
    const nextMdfeId = existingNf.mdfe_id
      ? String(existingNf.mdfe_id)
      : treeLinks.mdfeId;

    // Nunca rebaixa um XML completo já importado para PDF_FALLBACK
    if (d.origemDados === "PDF_FALLBACK" && isExistingFullXmlOrApi) {
      if (nextCteId !== existingNf.cte_id || nextMdfeId !== existingNf.mdfe_id) {
        await admin
          .from("notas_fiscais")
          .update({
            cte_id: nextCteId,
            mdfe_id: nextMdfeId,
            atualizado_em: now,
          })
          .eq("id", nfId);
      }

      return {
        ok: true,
        nfId,
        action: "UPDATED_CROSS_MATCHED",
        crossedItemsCount: 0,
        cteId: nextCteId,
        mdfeId: nextMdfeId,
      };
    }

    const nextExpectedVols = Math.max(
      Number(existingNf.quantidade_volumes_conferida_entrada ?? 0),
      d.quantidadeVolumesEsperada
    );

    const nextStatusConsulta =
      d.statusConsulta ??
      (d.origemDados === "XML_UPLOAD" ? "COMPLETA" : "RESUMIDA");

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
        origem_dados: d.origemDados,
        status_consulta: nextStatusConsulta,
        cte_id: nextCteId,
        mdfe_id: nextMdfeId,
        atualizado_em: now,
      })
      .eq("id", nfId);

    if (updNfErr) {
      return { ok: false, error: updNfErr.message };
    }

    const [{ data: existingItems }, { data: existingVols }, { data: existingCarga }] =
      await Promise.all([
        admin.from("nf_itens").select("*").eq("nf_id", nfId).eq("ativo", true),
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
            conferidoEm: String(v.conferido_entrada_em ?? now),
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
          for (
            let idx = scannedCodes.length - 1;
            idx >= 0 && qConf < it.qCom;
            idx--
          ) {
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

    await writeServerAuditLog(admin, actor, {
      categoria: "OPERACAO",
      acao:
        d.origemDados === "PDF_FALLBACK"
          ? "PDF_IMPORTADO_VINCULADO_NF_EXISTENTE"
          : "XML_IMPORTADO_VINCULADO_NF_EXISTENTE",
      tabelaAfetada: "notas_fiscais",
      registroId: nfId,
      detalhes: `${d.origemDados} da NF ${d.numeroNf} vinculado à nota existente (${existingOrigin} → ${d.origemDados}) com ${d.itens?.length ?? 0} item(ns) e ${crossedItemsCount} cruzamento(s).`,
    });

    return {
      ok: true,
      nfId,
      action: "UPDATED_CROSS_MATCHED",
      crossedItemsCount,
      cteId: nextCteId,
      mdfeId: nextMdfeId,
    };
  }

  const nextStatusConsulta =
    d.statusConsulta ??
    (d.origemDados === "XML_UPLOAD" ? "COMPLETA" : "RESUMIDA");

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
      origem_dados: d.origemDados,
      status_consulta: nextStatusConsulta,
      sessao_entrada_id: null,
      mdfe_id: treeLinks.mdfeId,
      cte_id: treeLinks.cteId,
      quantidade_volumes_esperada: d.quantidadeVolumesEsperada,
      quantidade_volumes_conferida_entrada: 0,
      quantidade_volumes_conferida_saida: 0,
      status: "AGUARDANDO_INICIO",
      ativo: true,
    })
    .select("id")
    .single();

  if (insNfErr || !createdNf) {
    return {
      ok: false,
      error: insNfErr?.message || `Falha ao salvar NF ${d.numeroNf}.`,
    };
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

  await writeServerAuditLog(admin, actor, {
    categoria: "OPERACAO",
    acao:
      d.origemDados === "PDF_FALLBACK"
        ? "PDF_IMPORTADO_PRE_CADASTRO"
        : "XML_IMPORTADO_PRE_CADASTRO",
    tabelaAfetada: "notas_fiscais",
    registroId: String(createdNf.id),
    detalhes: `${d.origemDados} da NF ${d.numeroNf} importado (${d.itens?.length ?? 0} item(ns), ${d.quantidadeVolumesEsperada} vol(s)).`,
  });

  return {
    ok: true,
    nfId: String(createdNf.id),
    action: "CREATED",
    crossedItemsCount: 0,
    cteId: treeLinks.cteId,
    mdfeId: treeLinks.mdfeId,
  };
}
