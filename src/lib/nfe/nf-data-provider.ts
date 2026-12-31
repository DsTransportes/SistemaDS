import { XMLParser } from "fast-xml-parser";
import {
  extractClean44KeyPostel,
  formatCNPJ,
  getDocumentoFiscalInfo,
  parseNfeAccessKey,
  sanitizeDigits,
  type DocumentoFiscalInfo,
} from "@/lib/nfe-parser";
import { sanitizeBarcodeOrKeyPostel } from "@/lib/postel";
import type {
  NfeIntegrationStatus,
  NFeParsedData,
  ParsedNFeItemInput,
} from "@/types/wms";

export type NfeProviderMode = "mock" | "xml_upload" | "external_api";

const INFOSIMPLES_DEFAULT_URL =
  "https://api.infosimples.com/api/v2/consultas/sefaz/nfe";

export function validarChaveNFe(rawInput: string):
  | {
      valid: true;
      chaveLimpa: string;
      extractedFromNoise: boolean;
      ufCode: string;
      aamm: string;
      cnpjEmitente: string;
      modelo: string;
      docInfo: DocumentoFiscalInfo;
      serie: string;
      numeroNf: string;
    }
  | { valid: false; hasExcessDigits: boolean; error: string } {
  const extracted = extractClean44KeyPostel(rawInput);
  if (!extracted.ok) {
    return {
      valid: false,
      hasExcessDigits: extracted.hasExcessDigits,
      error: extracted.error,
    };
  }

  const digits = extracted.chaveLimpa;
  return {
    valid: true,
    chaveLimpa: digits,
    extractedFromNoise: extracted.extractedFromNoise,
    ufCode: digits.slice(0, 2),
    aamm: digits.slice(2, 6),
    cnpjEmitente: digits.slice(6, 20),
    modelo: digits.slice(20, 22),
    docInfo: getDocumentoFiscalInfo(digits),
    serie: String(Number(digits.slice(22, 25))),
    numeroNf: digits.slice(25, 34),
  };
}

function formatCpfOrCnpj(raw: string): string {
  const d = sanitizeDigits(raw);
  if (d.length === 11) {
    return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9, 11)}`;
  }
  if (!d) return "Não informado";
  return formatCNPJ(d);
}

function normalizeGtin(raw: unknown): string {
  const clean = sanitizeBarcodeOrKeyPostel(String(raw ?? ""));
  if (!clean || clean.toUpperCase() === "SEM GTIN") {
    return "SEM GTIN";
  }
  return clean.toUpperCase();
}

function verifyDsTransportesOnCarrier(
  transportadoraCnpjDigits: string,
  transportadoraNome: string | null,
  companyCnpj?: string | null
): boolean | null {
  const expectedDigits = sanitizeDigits(companyCnpj || "");
  if (transportadoraCnpjDigits && expectedDigits.length === 14) {
    return transportadoraCnpjDigits === expectedDigits;
  }
  if (transportadoraNome) {
    return transportadoraNome.toUpperCase().includes("DS TRANSPORTES");
  }
  return null;
}

/**
 * Parser oficial de XML de NF-e (SEFAZ) usando fast-xml-parser.
 * Extrai emitente, destinatário (Cidade/UF), transportadora, qVol e lista completa de produtos (<det><prod>).
 */
export function parseNFeXml(
  xmlContent: string,
  options?: { companyCnpj?: string | null }
): { ok: true; data: NFeParsedData } | { ok: false; error: string } {
  try {
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: "@_",
      parseTagValue: false,
      trimValues: true,
      isArray: (tagName) => tagName === "det" || tagName === "vol",
    });

    const parsed = parser.parse(xmlContent) as Record<string, unknown>;
    const nfeProc = (parsed.nfeProc ?? parsed.procNFe) as
      | Record<string, unknown>
      | undefined;
    const nfeRoot = (nfeProc?.NFe ?? parsed.NFe) as
      | Record<string, unknown>
      | undefined;
    const infNFe = nfeRoot?.infNFe as Record<string, unknown> | undefined;

    if (!infNFe) {
      return {
        ok: false,
        error: "Arquivo XML não contém a estrutura válida <NFe><infNFe>.",
      };
    }

    const protInf = (
      (nfeProc?.protNFe as Record<string, unknown> | undefined)?.infProt ?? {}
    ) as Record<string, unknown>;
    const rawId = String(infNFe["@_Id"] ?? protInf.chNFe ?? "");
    const keyDigits = sanitizeDigits(rawId.replace(/^NFe/i, ""));
    const check = validarChaveNFe(keyDigits);
    if (!check.valid) {
      return { ok: false, error: check.error };
    }

    const ide = (infNFe.ide ?? {}) as Record<string, unknown>;
    const emit = (infNFe.emit ?? {}) as Record<string, unknown>;
    const dest = (infNFe.dest ?? {}) as Record<string, unknown>;
    const enderEmit = (emit.enderEmit ?? {}) as Record<string, unknown>;
    const enderDest = (dest.enderDest ?? {}) as Record<string, unknown>;
    const transp = (infNFe.transp ?? {}) as Record<string, unknown>;
    const transporta = (transp.transporta ?? {}) as Record<string, unknown>;

    const transportaCnpjDigits = sanitizeDigits(
      String(transporta.CNPJ ?? "")
    );
    const transportadoraCnpj = transportaCnpjDigits
      ? formatCNPJ(transportaCnpjDigits)
      : null;
    const transportadoraNome = transporta.xNome
      ? String(transporta.xNome).trim()
      : null;
    const dsTransportesConstaNaNota = verifyDsTransportesOnCarrier(
      transportaCnpjDigits,
      transportadoraNome,
      options?.companyCnpj
    );

    let qVolTotal = 0;
    const volNode = transp.vol;
    if (Array.isArray(volNode)) {
      for (const item of volNode) {
        qVolTotal += Number((item as Record<string, unknown>)?.qVol ?? 0);
      }
    } else if (volNode && typeof volNode === "object") {
      qVolTotal = Number((volNode as Record<string, unknown>).qVol ?? 0);
    }

    // Produtos individuais (<det><prod>)
    const detRaw = infNFe.det;
    const detArray = Array.isArray(detRaw)
      ? detRaw
      : detRaw && typeof detRaw === "object"
      ? [detRaw]
      : [];

    const itens: ParsedNFeItemInput[] = detArray
      .map((entry): ParsedNFeItemInput | null => {
        const entryObj = (entry ?? {}) as Record<string, unknown>;
        const prod = (entryObj.prod ?? {}) as Record<string, unknown>;
        const xProd = String(prod.xProd ?? "").trim();
        if (!xProd) return null;
        const qComNum = Number(String(prod.qCom ?? "1").replace(",", "."));
        const rastroRaw = prod.rastro;
        const firstRastro = Array.isArray(rastroRaw)
          ? (rastroRaw[0] as Record<string, unknown> | undefined)
          : rastroRaw && typeof rastroRaw === "object"
          ? (rastroRaw as Record<string, unknown>)
          : undefined;
        const infAdProd = String(entryObj.infAdProd ?? "").trim();
        const infLoteMatch = infAdProd.match(/lote[:\s#-]*([A-Z0-9.\-_/]+)/i);
        const lote = firstRastro?.nLote
          ? String(firstRastro.nLote).trim()
          : infLoteMatch?.[1]
          ? infLoteMatch[1].trim()
          : null;
        return {
          cProd: String(prod.cProd ?? "").trim() || "SEM COD",
          cEan: normalizeGtin(prod.cEAN),
          cEanTrib: normalizeGtin(prod.cEANTrib),
          xProd,
          uCom: String(prod.uCom ?? "UN").trim().toUpperCase() || "UN",
          qCom: Number.isFinite(qComNum) && qComNum > 0 ? qComNum : 1,
          lote,
        };
      })
      .filter((x): x is ParsedNFeItemInput => Boolean(x));

    const quantidadeVolumesEsperada =
      qVolTotal > 0 ? Math.round(qVolTotal) : Math.max(1, itens.length || 1);

    const numeroNf = String(ide.nNF ?? check.numeroNf).padStart(9, "0");
    const codigosVolumes = Array.from(
      { length: quantidadeVolumesEsperada },
      (_, idx) => `DS-${numeroNf.slice(-6)}-${String(idx + 1).padStart(2, "0")}`
    );

    const rawDhEmi = String(ide.dhEmi ?? ide.dEmi ?? "").trim();
    const dataEmissao = rawDhEmi ? new Date(rawDhEmi).toISOString() : null;

    return {
      ok: true,
      data: {
        chaveAcesso: check.chaveLimpa,
        validaDigito: true,
        ufEmitente: String(enderEmit.UF ?? "SP").slice(0, 2).toUpperCase(),
        aammEmissao: check.aamm,
        emitenteCnpj: formatCNPJ(String(emit.CNPJ ?? check.cnpjEmitente)),
        modelo: String(ide.mod ?? check.modelo),
        serie: String(ide.serie ?? check.serie),
        numeroNf,
        dataEmissao:
          dataEmissao && !Number.isNaN(Date.parse(dataEmissao))
            ? dataEmissao
            : null,
        emitenteRazaoSocial: String(
          emit.xNome ?? `EMITENTE CNPJ ${check.cnpjEmitente}`
        ),
        emitenteNomeFantasia: emit.xFant ? String(emit.xFant) : null,
        destinatarioNome: String(dest.xNome ?? "Destinatário não informado"),
        destinatarioDocumento: formatCpfOrCnpj(
          String(dest.CNPJ ?? dest.CPF ?? "")
        ),
        destinatarioCidade: String(enderDest.xMun ?? "Não informada"),
        destinatarioUf: String(enderDest.UF ?? "SP").slice(0, 2).toUpperCase(),
        quantidadeVolumesEsperada,
        codigosVolumes,
        transportadoraCnpj,
        transportadoraNome,
        dsTransportesConstaNaNota,
        itens,
        origemDados: "XML_UPLOAD",
        statusConsulta: "COMPLETA",
      },
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Erro ao interpretar XML NF-e: ${err.message}`
          : "Arquivo XML inválido.",
    };
  }
}

/**
 * Fallback resiliente sem travamento de doca quando não há XML nem API externa ativa.
 * Extrai diretamente da chave de 44 dígitos (UF, AAMM, CNPJ emitente, série, número NF).
 */
export function buildPendingXmlFallback(rawChave: string):
  | { ok: true; data: NFeParsedData }
  | { ok: false; error: string } {
  const base = parseNfeAccessKey(rawChave, {
    simulateLookupFailure: true,
    defaultFallbackVolumes: 1,
  });
  if (!base.ok) return base;

  const isCte = base.data.modelo === "57";

  return {
    ok: true,
    data: {
      ...base.data,
      emitenteRazaoSocial: isCte
        ? `CT-e DACTE (CNPJ ${base.data.emitenteCnpj})`
        : `Pendente XML (CNPJ ${base.data.emitenteCnpj})`,
      emitenteNomeFantasia: isCte ? `CT-e ${base.data.numeroNf}` : null,
      destinatarioNome: isCte
        ? "Conhecimento de Transporte vinculado à carga"
        : "Pendente de XML",
      destinatarioDocumento: isCte ? base.data.emitenteCnpj : "Pendente de XML",
      destinatarioCidade: isCte ? "Carga Vinculada" : "Pendente de XML",
      origemDados: "PENDENTE_XML",
      statusConsulta: isCte ? "RESUMIDA" : "PENDENTE_XML",
      itens: [],
    },
  };
}

/**
 * Lê configurações de integração NF-e exclusivamente do servidor.
 * Nunca expõe NFE_API_KEY ao cliente.
 */
export function getNfeServerIntegrationStatus(): NfeIntegrationStatus {
  const modeRaw = (
    process.env.NFE_PROVIDER_MODE ||
    process.env.DS_TRANSPORTES_WMS_NFE_PROVIDER_MODE ||
    "xml_upload"
  )
    .trim()
    .toLowerCase();
  const apiKey = (
    process.env.NFE_API_KEY ||
    process.env.DS_TRANSPORTES_WMS_NFE_API_KEY ||
    process.env.DS_TRANSPORTES_WMS_NFE_LOOKUP_API_TOKEN ||
    ""
  ).trim();

  const externalApiActive =
    apiKey.length > 0 && (modeRaw === "external_api" || !process.env.NFE_PROVIDER_MODE);

  const providerMode: NfeIntegrationStatus["providerMode"] =
    modeRaw === "external_api"
      ? "external_api"
      : modeRaw === "mock"
      ? "mock"
      : "xml_upload";

  return {
    xmlParserActive: true,
    externalApiActive,
    providerMode,
  };
}

/**
 * Integração pronta compatível com Infosimples (SEFAZ / NFE Unificada).
 * Caso retorne o XML completo (`nfe_proc`), reutiliza `parseNFeXml`. Caso retorne JSON estruturado, mapeia todos os itens.
 */
export async function queryInfosimplesNfe(params: {
  chaveLimpa: string;
  companyCnpj?: string | null;
}): Promise<NFeParsedData | null> {
  const apiKey = (
    process.env.NFE_API_KEY ||
    process.env.DS_TRANSPORTES_WMS_NFE_API_KEY ||
    process.env.DS_TRANSPORTES_WMS_NFE_LOOKUP_API_TOKEN ||
    ""
  ).trim();
  if (!apiKey) return null;

  const apiUrl = (
    process.env.NFE_API_URL ||
    process.env.DS_TRANSPORTES_WMS_NFE_API_URL ||
    process.env.DS_TRANSPORTES_WMS_NFE_LOOKUP_API_URL ||
    INFOSIMPLES_DEFAULT_URL
  ).trim();

  const check = validarChaveNFe(params.chaveLimpa);
  if (!check.valid) return null;

  try {
    const res = await fetch(apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        token: apiKey,
        nfe: check.chaveLimpa,
        timeout: 300,
      }),
      signal: AbortSignal.timeout(12000),
    });

    if (!res.ok) return null;
    const payload = (await res.json()) as {
      code?: number;
      data?: Array<Record<string, unknown>>;
    };

    if (payload.code !== 200 || !Array.isArray(payload.data) || !payload.data[0]) {
      return null;
    }

    const record = payload.data[0];
    const xmlCandidate = record.xml ?? record.nfe_proc;
    if (typeof xmlCandidate === "string" && xmlCandidate.includes("<infNFe")) {
      const xmlParsed = parseNFeXml(xmlCandidate, {
        companyCnpj: params.companyCnpj,
      });
      if (xmlParsed.ok) {
        return {
          ...xmlParsed.data,
          origemDados: "EXTERNAL_API",
          statusConsulta: "COMPLETA",
        };
      }
    }

    const emit = (record.emitente ?? record.emit ?? {}) as Record<
      string,
      unknown
    >;
    const dest = (record.destinatario ?? record.dest ?? {}) as Record<
      string,
      unknown
    >;
    const transp = (record.transporte ?? record.transp ?? {}) as Record<
      string,
      unknown
    >;
    const transporta = (transp.transportador ?? transp.transporta ?? {}) as Record<
      string,
      unknown
    >;
    const rawItems = Array.isArray(record.produtos)
      ? record.produtos
      : Array.isArray(record.itens)
      ? record.itens
      : [];

    const itens: ParsedNFeItemInput[] = rawItems
      .map((item): ParsedNFeItemInput | null => {
        const obj = (item ?? {}) as Record<string, unknown>;
        const xProd = String(obj.descricao ?? obj.xProd ?? "").trim();
        if (!xProd) return null;
        const qComNum = Number(
          String(obj.quantidade ?? obj.qCom ?? "1").replace(",", ".")
        );
        return {
          cProd: String(obj.codigo ?? obj.cProd ?? "").trim() || "SEM COD",
          cEan: normalizeGtin(obj.ean_comercial ?? obj.cEAN ?? obj.codigo_barras),
          cEanTrib: normalizeGtin(obj.ean_tributavel ?? obj.cEANTrib),
          xProd,
          uCom:
            String(obj.unidade ?? obj.uCom ?? "UN")
              .trim()
              .toUpperCase() || "UN",
          qCom: Number.isFinite(qComNum) && qComNum > 0 ? qComNum : 1,
          lote: obj.lote || obj.nLote ? String(obj.lote ?? obj.nLote).trim() : null,
        };
      })
      .filter((x): x is ParsedNFeItemInput => Boolean(x));

    const qVol = Number(transp.quantidade_volumes ?? transp.qVol ?? 0);
    const qty = qVol > 0 ? Math.round(qVol) : Math.max(1, itens.length || 1);
    const codigosVolumes = Array.from(
      { length: qty },
      (_, idx) => `DS-${check.numeroNf.slice(-6)}-${String(idx + 1).padStart(2, "0")}`
    );

    const tCnpjDigits = sanitizeDigits(String(transporta.cnpj ?? transporta.CNPJ ?? ""));
    const tNome = transporta.razao_social || transporta.xNome
      ? String(transporta.razao_social ?? transporta.xNome).trim()
      : null;

    return {
      chaveAcesso: check.chaveLimpa,
      validaDigito: true,
      ufEmitente: String(emit.uf ?? "SP").slice(0, 2).toUpperCase(),
      aammEmissao: check.aamm,
      emitenteCnpj: formatCNPJ(String(emit.cnpj ?? check.cnpjEmitente)),
      modelo: check.modelo,
      serie: check.serie,
      numeroNf: check.numeroNf,
      dataEmissao: record.data_emissao ? String(record.data_emissao) : null,
      emitenteRazaoSocial: String(
        emit.razao_social ?? emit.xNome ?? `EMITENTE CNPJ ${check.cnpjEmitente}`
      ),
      emitenteNomeFantasia: emit.nome_fantasia
        ? String(emit.nome_fantasia)
        : null,
      destinatarioNome: String(
        dest.razao_social ?? dest.nome ?? dest.xNome ?? "Destinatário Infosimples"
      ),
      destinatarioDocumento: formatCpfOrCnpj(
        String(dest.cnpj ?? dest.cpf ?? "")
      ),
      destinatarioCidade: String(dest.municipio ?? dest.cidade ?? "Não informada"),
      destinatarioUf: String(dest.uf ?? "SP").slice(0, 2).toUpperCase(),
      quantidadeVolumesEsperada: qty,
      codigosVolumes,
      transportadoraCnpj: tCnpjDigits ? formatCNPJ(tCnpjDigits) : null,
      transportadoraNome: tNome,
      dsTransportesConstaNaNota: verifyDsTransportesOnCarrier(
        tCnpjDigits,
        tNome,
        params.companyCnpj
      ),
      itens,
      origemDados: "EXTERNAL_API",
      statusConsulta: itens.length > 0 ? "COMPLETA" : "RESUMIDA",
    };
  } catch {
    return null;
  }
}

export async function resolveNfeFromProvider(params: {
  chaveAcesso: string;
  simulateFailure?: boolean;
  companyCnpj?: string | null;
}): Promise<
  | { ok: true; data: NFeParsedData; modeUsed: NfeProviderMode }
  | { ok: false; error: string }
> {
  const validation = validarChaveNFe(params.chaveAcesso);
  if (!validation.valid) {
    return { ok: false, error: validation.error };
  }

  const integration = getNfeServerIntegrationStatus();

  if (integration.externalApiActive && !params.simulateFailure) {
    const extData = await queryInfosimplesNfe({
      chaveLimpa: validation.chaveLimpa,
      companyCnpj: params.companyCnpj,
    });
    if (extData) {
      return { ok: true, data: extData, modeUsed: "external_api" };
    }
  }

  if (integration.providerMode === "mock" && !params.simulateFailure) {
    const parsed = parseNfeAccessKey(validation.chaveLimpa, {
      simulateLookupFailure: false,
    });
    if (!parsed.ok) return parsed;
    return {
      ok: true,
      data: {
        ...parsed.data,
        origemDados: "MOCK",
        statusConsulta: "RESUMIDA",
      },
      modeUsed: "mock",
    };
  }

  const fallback = buildPendingXmlFallback(validation.chaveLimpa);
  if (!fallback.ok) return fallback;
  return {
    ok: true,
    data: fallback.data,
    modeUsed: integration.providerMode,
  };
}
