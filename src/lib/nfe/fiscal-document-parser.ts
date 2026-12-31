import { XMLParser } from "fast-xml-parser";
import {
  parseNFeXml,
  validarChaveNFe,
} from "@/lib/nfe/nf-data-provider";
import {
  formatCNPJ,
  isValidNfeCandidateWindow,
  sanitizeDigits,
} from "@/lib/nfe-parser";
import {
  normalizeDriverNamePostel,
  normalizePlatePostel,
  normalizeSingleLinePostel,
} from "@/lib/postel";
import type {
  CteParsedData,
  MdfeParsedData,
  NFeParsedData,
} from "@/types/wms";

const UF_BY_CODE: Record<string, string> = {
  "11": "RO",
  "12": "AC",
  "13": "AM",
  "14": "RR",
  "15": "PA",
  "16": "AP",
  "17": "TO",
  "21": "MA",
  "22": "PI",
  "23": "CE",
  "24": "RN",
  "25": "PB",
  "26": "PE",
  "27": "AL",
  "28": "SE",
  "29": "BA",
  "31": "MG",
  "32": "ES",
  "33": "RJ",
  "35": "SP",
  "41": "PR",
  "42": "SC",
  "43": "RS",
  "50": "MS",
  "51": "MT",
  "52": "GO",
  "53": "DF",
};

export type UnifiedFiscalDocumentResult =
  | {
      ok: true;
      docType: "NFE";
      sourceType: "XML" | "PDF_FALLBACK";
      nfe: NFeParsedData;
    }
  | {
      ok: true;
      docType: "CTE";
      sourceType: "XML" | "PDF_FALLBACK";
      cte: CteParsedData;
    }
  | {
      ok: true;
      docType: "MDFE";
      sourceType: "XML" | "PDF_FALLBACK";
      mdfe: MdfeParsedData;
    }
  | {
      ok: false;
      isScannedPdf?: boolean;
      error: string;
    };

function toArray<T>(val: T | T[] | undefined | null): T[] {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

function formatCpfOrCnpjDigits(digits: string): string {
  const clean = sanitizeDigits(digits);
  if (clean.length === 11) {
    return `${clean.slice(0, 3)}.${clean.slice(3, 6)}.${clean.slice(6, 9)}-${clean.slice(9, 11)}`;
  }
  if (clean.length >= 14) {
    return formatCNPJ(clean.slice(0, 14));
  }
  return clean || "Não informado";
}

function verifyCarrierMatchesCompany(
  carrierDigits: string,
  carrierName: string | null,
  companyCnpj?: string | null
): boolean | null {
  const expectedDigits = sanitizeDigits(companyCnpj || "");
  if (carrierDigits && expectedDigits.length === 14) {
    return carrierDigits === expectedDigits;
  }
  if (carrierName) {
    return carrierName.toUpperCase().includes("DS TRANSPORTES");
  }
  return null;
}

/**
 * Parser oficial de XML de CT-e (Modelo 57 - <cteProc>/<CTe>).
 * Extrai dados do conhecimento e todas as chaves de NF-e referenciadas em <infNFe><chave>.
 */
export function parseCteXml(
  xmlContent: string,
  options?: { companyCnpj?: string | null }
): { ok: true; data: CteParsedData } | { ok: false; error: string } {
  try {
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: "@_",
      parseTagValue: false,
      trimValues: true,
      isArray: (tagName) =>
        ["infNFe", "infNF", "infOutros", "infQ"].includes(tagName),
    });

    const parsed = parser.parse(xmlContent) as Record<string, unknown>;
    const cteProc = (parsed.cteProc ?? parsed.procCTe) as
      | Record<string, unknown>
      | undefined;
    const cteRoot = (cteProc?.CTe ?? parsed.CTe) as
      | Record<string, unknown>
      | undefined;
    const infCte = cteRoot?.infCte as Record<string, unknown> | undefined;

    if (!infCte) {
      return {
        ok: false,
        error: "Arquivo XML não contém estrutura válida <CTe><infCte>.",
      };
    }

    const protInf = (
      (cteProc?.protCTe as Record<string, unknown> | undefined)?.infProt ?? {}
    ) as Record<string, unknown>;
    const rawId = String(infCte["@_Id"] ?? protInf.chCTe ?? "");
    const keyDigits = sanitizeDigits(rawId.replace(/^CTe/i, ""));
    const check = validarChaveNFe(keyDigits);
    if (!check.valid) {
      return { ok: false, error: check.error };
    }

    const ide = (infCte.ide ?? {}) as Record<string, unknown>;
    const emit = (infCte.emit ?? {}) as Record<string, unknown>;
    const rem = (infCte.rem ?? {}) as Record<string, unknown>;
    const exped = (infCte.exped ?? {}) as Record<string, unknown>;
    const dest = (infCte.dest ?? {}) as Record<string, unknown>;
    const receb = (infCte.receb ?? {}) as Record<string, unknown>;
    const infCTeNorm = (infCte.infCTeNorm ?? {}) as Record<string, unknown>;
    const infCarga = (infCTeNorm.infCarga ?? {}) as Record<string, unknown>;

    const carrierDigits = sanitizeDigits(String(emit.CNPJ ?? check.cnpjEmitente));
    const carrierName = emit.xNome ? String(emit.xNome).trim() : null;

    let pesoTotal: number | null = null;
    let volumesTotal = 0;

    for (const qItem of toArray(
      infCarga.infQ as Record<string, unknown> | Record<string, unknown>[]
    )) {
      const cUnid = String(qItem?.cUnid ?? "").trim();
      const tpMed = String(qItem?.tpMed ?? "").toUpperCase();
      const val = Number(String(qItem?.qCarga ?? "0").replace(",", "."));
      if (!Number.isFinite(val) || val <= 0) continue;

      if (
        cUnid === "03" ||
        tpMed.includes("VOL") ||
        tpMed.includes("CAIXA") ||
        tpMed.includes("UNID") ||
        tpMed.includes("QTD")
      ) {
        volumesTotal += Math.round(val);
      } else if (cUnid === "01" || tpMed.includes("PESO") || tpMed.includes("KG")) {
        pesoTotal = (pesoTotal ?? 0) + val;
      } else if (cUnid === "02" || tpMed.includes("TON")) {
        pesoTotal = (pesoTotal ?? 0) + val * 1000;
      }
    }

    const chavesSet = new Set<string>();
    const infDoc = (infCTeNorm.infDoc ?? {}) as Record<string, unknown>;
    for (const nfRef of toArray(
      infDoc.infNFe as Record<string, unknown> | Record<string, unknown>[]
    )) {
      const candidate = sanitizeDigits(String(nfRef?.chave ?? ""));
      if (isValidNfeCandidateWindow(candidate)) {
        chavesSet.add(candidate);
      }
    }

    // Fallback caso alguma tag aninhada traga outra chave 55 dentro de infDoc
    const docChunkMatches = xmlContent.match(/\b\d{44}\b/g) ?? [];
    if (chavesSet.size === 0) {
      for (const m of docChunkMatches) {
        if (m !== check.chaveLimpa && m.slice(20, 22) === "55" && isValidNfeCandidateWindow(m)) {
          chavesSet.add(m);
        }
      }
    }

    const numero = String(ide.nCT ?? check.numeroNf).padStart(9, "0");
    const serie = String(ide.serie ?? check.serie);

    return {
      ok: true,
      data: {
        chave: check.chaveLimpa,
        numero,
        serie,
        cnpjTransportadora: formatCNPJ(carrierDigits),
        remetente: normalizeSingleLinePostel(
          String(
            rem.xNome ?? exped.xNome ?? emit.xNome ?? "Remetente não informado"
          )
        ),
        destinatario: normalizeSingleLinePostel(
          String(dest.xNome ?? receb.xNome ?? "Destinatário não informado")
        ),
        pesoTotal: pesoTotal !== null ? Number(pesoTotal.toFixed(3)) : null,
        volumesTotal: volumesTotal > 0 ? volumesTotal : Math.max(1, chavesSet.size),
        chavesNfeVinculadas: Array.from(chavesSet),
        origemDados: "XML_UPLOAD",
        dsTransportesConstaNaNota: verifyCarrierMatchesCompany(
          carrierDigits,
          carrierName,
          options?.companyCnpj
        ),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Erro ao interpretar XML CT-e: ${err.message}`
          : "Falha ao interpretar XML CT-e.",
    };
  }
}

/**
 * Parser oficial de XML de MDF-e (Modelo 58 - <mdfeProc>/<MDFe>).
 * Extrai motorista, placa e todas as chaves de CT-e (<infCTe><chCTe>) e NF-e (<infNFe><chNFe>).
 */
export function parseMdfeXml(
  xmlContent: string
): { ok: true; data: MdfeParsedData } | { ok: false; error: string } {
  try {
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: "@_",
      parseTagValue: false,
      trimValues: true,
      isArray: (tagName) =>
        [
          "infMunDescarga",
          "infCTe",
          "infNFe",
          "condutor",
          "veicReboque",
        ].includes(tagName),
    });

    const parsed = parser.parse(xmlContent) as Record<string, unknown>;
    const mdfeProc = (parsed.mdfeProc ?? parsed.procMDFe) as
      | Record<string, unknown>
      | undefined;
    const mdfeRoot = (mdfeProc?.MDFe ?? parsed.MDFe) as
      | Record<string, unknown>
      | undefined;
    const infMdfe = mdfeRoot?.infMDFe as Record<string, unknown> | undefined;

    if (!infMdfe) {
      return {
        ok: false,
        error: "Arquivo XML não contém estrutura válida <MDFe><infMDFe>.",
      };
    }

    const protInf = (
      (mdfeProc?.protMDFe as Record<string, unknown> | undefined)?.infProt ?? {}
    ) as Record<string, unknown>;
    const rawId = String(infMdfe["@_Id"] ?? protInf.chMDFe ?? "");
    const keyDigits = sanitizeDigits(rawId.replace(/^MDFe/i, ""));
    const check = validarChaveNFe(keyDigits);
    if (!check.valid) {
      return { ok: false, error: check.error };
    }

    const ide = (infMdfe.ide ?? {}) as Record<string, unknown>;
    const emit = (infMdfe.emit ?? {}) as Record<string, unknown>;
    const infModal = (infMdfe.infModal ?? {}) as Record<string, unknown>;
    const rodo = (infModal.rodo ?? {}) as Record<string, unknown>;
    const veicTracao = (rodo.veicTracao ?? {}) as Record<string, unknown>;
    const condutores = toArray(
      veicTracao.condutor as Record<string, unknown> | Record<string, unknown>[]
    );
    const firstDriver = condutores[0]?.xNome
      ? normalizeDriverNamePostel(String(condutores[0].xNome))
      : null;
    const rawPlate = veicTracao.placa ? String(veicTracao.placa) : "";
    const placa = rawPlate ? normalizePlatePostel(rawPlate) : null;

    const ctesSet = new Set<string>();
    const nfesSet = new Set<string>();
    const infDoc = (infMdfe.infDoc ?? {}) as Record<string, unknown>;

    for (const mun of toArray(
      infDoc.infMunDescarga as Record<string, unknown> | Record<string, unknown>[]
    )) {
      for (const cteItem of toArray(
        mun?.infCTe as Record<string, unknown> | Record<string, unknown>[]
      )) {
        const key = sanitizeDigits(String(cteItem?.chCTe ?? cteItem?.chave ?? ""));
        if (isValidNfeCandidateWindow(key)) {
          ctesSet.add(key);
        }
      }
      for (const nfeItem of toArray(
        mun?.infNFe as Record<string, unknown> | Record<string, unknown>[]
      )) {
        const key = sanitizeDigits(String(nfeItem?.chNFe ?? nfeItem?.chave ?? ""));
        if (isValidNfeCandidateWindow(key)) {
          nfesSet.add(key);
        }
      }
    }

    const numero = String(ide.nMDF ?? check.numeroNf).padStart(9, "0");
    const serie = String(ide.serie ?? check.serie);

    return {
      ok: true,
      data: {
        chave: check.chaveLimpa,
        numero,
        serie,
        cnpjEmitente: formatCNPJ(String(emit.CNPJ ?? check.cnpjEmitente)),
        motoristaNome: firstDriver,
        placa,
        chavesCteVinculadas: Array.from(ctesSet),
        chavesNfeVinculadas: Array.from(nfesSet),
        origemDados: "XML_UPLOAD",
      },
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Erro ao interpretar XML MDF-e: ${err.message}`
          : "Falha ao interpretar XML MDF-e.",
    };
  }
}

function extractValid44KeysFromText(rawText: string): string[] {
  const keys = new Set<string>();

  // 1) Grupos separados por espaço/hífen/ponto (típico de DANFE/DACTE impressa em PDF)
  const chunkMatches = rawText.match(/(?:\d[\s.\-\/]*){44,54}/g) ?? [];
  for (const chunk of chunkMatches) {
    const digits = sanitizeDigits(chunk);
    for (let i = 0; i <= digits.length - 44; i++) {
      const candidate = digits.slice(i, i + 44);
      const model = candidate.slice(20, 22);
      if ((model === "55" || model === "57" || model === "58") && isValidNfeCandidateWindow(candidate)) {
        keys.add(candidate);
      }
    }
  }

  // 2) Fallback no stream contínuo sem pontuações
  if (keys.size === 0) {
    const allDigits = sanitizeDigits(rawText);
    for (let i = 0; i <= allDigits.length - 44; i++) {
      const candidate = allDigits.slice(i, i + 44);
      const model = candidate.slice(20, 22);
      if ((model === "55" || model === "57" || model === "58") && isValidNfeCandidateWindow(candidate)) {
        keys.add(candidate);
      }
    }
  }

  return Array.from(keys);
}

function extractCnpjsFormattedFromText(rawText: string): string[] {
  const found = new Set<string>();
  const matches = rawText.match(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g) ?? [];
  for (const m of matches) {
    const d = sanitizeDigits(m);
    if (d.length === 14) {
      found.add(formatCNPJ(d));
    }
  }
  return Array.from(found);
}

function extractVolumesCountFromPdfText(rawText: string): number {
  const patterns = [
    /QUANTIDADE(?:\s+DE)?\s+VOLUMES?\s*[:\-]?\s*(\d{1,5})/i,
    /QTD\.?\s*VOLUMES?\s*[:\-]?\s*(\d{1,5})/i,
    /VOLUMES?\s*[:\-]?\s*(\d{1,4})\b/i,
    /ESP[EÉ]CIE\s+MARCA[\s\S]{0,120}?\b(\d{1,4})\b\s+(?:CAIXA|CX|VOL|FARDO|PALLET|UN)/i,
  ];
  for (const p of patterns) {
    const m = rawText.match(p);
    if (m?.[1]) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > 0 && n <= 9999) {
        return n;
      }
    }
  }
  return 1;
}

function extractCidadeUfFromPdfText(rawText: string): {
  cidade: string;
  uf: string;
} {
  const match = rawText.match(
    /(?:MUNIC[IÍ]PIO|CIDADE)\s*[:\-]?\s*([A-ZÀ-Úa-zà-ú\s]{2,40})[\s\-\/]+([A-Z]{2})\b/i
  );
  if (match) {
    return {
      cidade: normalizeSingleLinePostel(match[1]),
      uf: match[2].toUpperCase(),
    };
  }
  const slashUf = rawText.match(
    /\b([A-ZÀ-Ú][A-ZÀ-Úa-zà-ú\s]{2,30})\s*[\/\-]\s*(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)\b/
  );
  if (slashUf) {
    return {
      cidade: normalizeSingleLinePostel(slashUf[1]),
      uf: slashUf[2].toUpperCase(),
    };
  }
  return { cidade: "Verificar PDF", uf: "SP" };
}

function extractLineAfterLabel(rawText: string, labels: RegExp[]): string | null {
  for (const rx of labels) {
    const m = rawText.match(rx);
    if (m?.[1]) {
      const cleaned = normalizeSingleLinePostel(m[1]);
      if (
        cleaned.length >= 3 &&
        !/^(CNPJ|CPF|INSCRI|DATA|ENDERE|BAIRRO|CEP|FONE|CHAVE)/i.test(cleaned)
      ) {
        return cleaned.slice(0, 90);
      }
    }
  }
  return null;
}

/**
 * Fallback gratuito para PDF Digital (DANFE PDF / DACTE PDF / DAMDFE PDF) usando unpdf.
 * Caso o PDF seja apenas imagem escaneada (sem texto selecionável), retorna erro orientativo.
 */
export async function parsePdfFallbackDocument(
  buffer: Uint8Array,
  fileName: string,
  options?: { companyCnpj?: string | null }
): Promise<UnifiedFiscalDocumentResult> {
  try {
    const { extractText } = await import("unpdf");
    const extracted = await extractText(buffer, { mergePages: true });
    const rawText = String(extracted?.text ?? "").trim();

    if (rawText.replace(/\s+/g, "").length < 20) {
      return {
        ok: false,
        isScannedPdf: true,
        error: `O arquivo PDF "${fileName}" parece ser apenas imagem escaneada (sem texto selecionável). Envie o .xml original ou utilize a câmera / OCR na leitura da nota.`,
      };
    }

    const keys = extractValid44KeysFromText(rawText);
    if (keys.length === 0) {
      return {
        ok: false,
        isScannedPdf: rawText.length < 60,
        error: `Nenhuma chave de acesso válida (44 dígitos Módulo 11) foi encontrada no texto selecionável do PDF "${fileName}". Se for PDF escaneado/imagem, envie o .xml ou use a câmera.`,
      };
    }

    const textUpper = rawText.toUpperCase();
    const isDacteHint =
      textUpper.includes("DACTE") ||
      textUpper.includes("CONHECIMENTO DE TRANSPORTE") ||
      keys[0].slice(20, 22) === "57";
    const isMdfeHint =
      textUpper.includes("DAMDFE") ||
      textUpper.includes("MANIFESTO ELETRÔNICO") ||
      keys[0].slice(20, 22) === "58";

    const cteKey = keys.find((k) => k.slice(20, 22) === "57");
    const mdfeKey = keys.find((k) => k.slice(20, 22) === "58");
    const nfeKeys = keys.filter((k) => k.slice(20, 22) === "55");
    const cnpjsInDoc = extractCnpjsFormattedFromText(rawText);

    if (isMdfeHint && mdfeKey) {
      const check = validarChaveNFe(mdfeKey);
      if (!check.valid) {
        return { ok: false, error: check.error };
      }
      const plateMatch = rawText.match(/\b([A-Z]{3}[-\s]?\d[A-Z0-9]\d{2})\b/i);
      const driverName = extractLineAfterLabel(rawText, [
        /CONDUTOR(?:\s*\/\s*MOTORISTA)?\s*[:\-]?\s*([A-ZÀ-Úa-zà-ú\s]{4,60})/i,
        /MOTORISTA\s*[:\-]?\s*([A-ZÀ-Úa-zà-ú\s]{4,60})/i,
      ]);

      return {
        ok: true,
        docType: "MDFE",
        sourceType: "PDF_FALLBACK",
        mdfe: {
          chave: check.chaveLimpa,
          numero: check.numeroNf.padStart(9, "0"),
          serie: check.serie,
          cnpjEmitente: formatCNPJ(check.cnpjEmitente),
          motoristaNome: driverName ? normalizeDriverNamePostel(driverName) : null,
          placa: plateMatch?.[1] ? normalizePlatePostel(plateMatch[1]) : null,
          chavesCteVinculadas: cteKey ? [cteKey] : [],
          chavesNfeVinculadas: nfeKeys,
          origemDados: "XML_UPLOAD",
        },
      };
    }

    if (isDacteHint && cteKey) {
      const check = validarChaveNFe(cteKey);
      if (!check.valid) {
        return { ok: false, error: check.error };
      }
      const emitCnpjFormatted = formatCNPJ(check.cnpjEmitente);
      const remetente =
        extractLineAfterLabel(rawText, [
          /REMETENTE\s*[:\-]?\s*([^\n]{4,80})/i,
        ]) ?? `Remetente (DACTE ${check.numeroNf})`;
      const destinatario =
        extractLineAfterLabel(rawText, [
          /DESTINAT[ÁA]RIO\s*[:\-]?\s*([^\n]{4,80})/i,
        ]) ?? "Destinatário (verificar DACTE PDF)";
      const volumesTotal = extractVolumesCountFromPdfText(rawText);

      return {
        ok: true,
        docType: "CTE",
        sourceType: "PDF_FALLBACK",
        cte: {
          chave: check.chaveLimpa,
          numero: check.numeroNf.padStart(9, "0"),
          serie: check.serie,
          cnpjTransportadora: emitCnpjFormatted,
          remetente,
          destinatario,
          pesoTotal: null,
          volumesTotal: Math.max(volumesTotal, nfeKeys.length || 1),
          chavesNfeVinculadas: nfeKeys,
          origemDados: "PDF_FALLBACK",
          dsTransportesConstaNaNota: verifyCarrierMatchesCompany(
            check.cnpjEmitente,
            remetente,
            options?.companyCnpj
          ),
          alertaFallbackPdf:
            "Importado via PDF — confirme se precisar de lista completa de itens",
        },
      };
    }

    // Caso padrão: DANFE PDF (Modelo 55)
    const primaryKey = nfeKeys[0] ?? keys[0];
    const check = validarChaveNFe(primaryKey);
    if (!check.valid) {
      return { ok: false, error: check.error };
    }

    const emitCnpjFormatted = formatCNPJ(check.cnpjEmitente);
    const otherCnpj = cnpjsInDoc.find(
      (c) => sanitizeDigits(c) !== check.cnpjEmitente
    );
    const numeroNf = check.numeroNf.padStart(9, "0");
    const ufSigla = UF_BY_CODE[check.ufCode] ?? "SP";

    const emitenteNome =
      extractLineAfterLabel(rawText, [
        /IDENTIFICA[ÇC][ÃA]O DO EMITENTE\s*[:\-]?\s*([^\n]{4,80})/i,
        /RECEBEMOS DE\s+([^\n]{4,70}?)\s+OS PRODUTOS/i,
      ]) ?? `EMITENTE CNPJ ${emitCnpjFormatted} (PDF)`;

    const destinatarioNome =
      extractLineAfterLabel(rawText, [
        /DESTINAT[ÁA]RIO\s*\/?\s*REMETENTE[\s\S]{0,60}?NOME\s*\/?\s*RAZ[ÃA]O SOCIAL\s*[:\-]?\s*([^\n]{4,80})/i,
        /NOME\s*\/?\s*RAZ[ÃA]O SOCIAL\s*[:\-]?\s*([^\n]{4,80})/i,
      ]) ?? "Destinatário (Importado via PDF)";

    const cidadeUf = extractCidadeUfFromPdfText(rawText);
    const quantidadeVolumesEsperada = extractVolumesCountFromPdfText(rawText);
    const codigosVolumes = Array.from(
      { length: quantidadeVolumesEsperada },
      (_, idx) => `DS-${numeroNf.slice(-6)}-${String(idx + 1).padStart(2, "0")}`
    );

    const dsConsta = verifyCarrierMatchesCompany(
      "",
      rawText,
      options?.companyCnpj
    );

    const nfeData: NFeParsedData = {
      chaveAcesso: check.chaveLimpa,
      validaDigito: true,
      ufEmitente: ufSigla,
      aammEmissao: check.aamm,
      emitenteCnpj: emitCnpjFormatted,
      modelo: check.modelo,
      serie: check.serie,
      numeroNf,
      dataEmissao: null,
      emitenteRazaoSocial: emitenteNome,
      emitenteNomeFantasia: null,
      destinatarioNome,
      destinatarioDocumento: otherCnpj ? formatCpfOrCnpjDigits(otherCnpj) : "Não legível no PDF",
      destinatarioCidade: cidadeUf.cidade,
      destinatarioUf: cidadeUf.uf || ufSigla,
      quantidadeVolumesEsperada,
      codigosVolumes,
      transportadoraCnpj: null,
      transportadoraNome: null,
      dsTransportesConstaNaNota: dsConsta,
      itens: [],
      origemDados: "PDF_FALLBACK",
      statusConsulta: "RESUMIDA",
      alertaFallbackPdf:
        "Importado via PDF — confirme se precisar de lista completa de itens",
    };

    return {
      ok: true,
      docType: "NFE",
      sourceType: "PDF_FALLBACK",
      nfe: nfeData,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Falha ao ler PDF "${fileName}": ${err.message}`
          : `Falha ao ler PDF "${fileName}".`,
    };
  }
}

/**
 * Parser unificado (XML prioritário -> MDF-e 58 / CT-e 57 / NF-e 55; PDF Digital como fallback).
 */
export async function parseUnifiedFiscalDocument(params: {
  fileName: string;
  xmlText?: string | null;
  pdfBuffer?: Uint8Array | null;
  companyCnpj?: string | null;
}): Promise<UnifiedFiscalDocumentResult> {
  const lower = params.fileName.toLowerCase();
  const isPdfByHeader =
    params.pdfBuffer &&
    params.pdfBuffer.length >= 4 &&
    params.pdfBuffer[0] === 0x25 &&
    params.pdfBuffer[1] === 0x50 &&
    params.pdfBuffer[2] === 0x44 &&
    params.pdfBuffer[3] === 0x46;

  if (lower.endsWith(".pdf") || isPdfByHeader) {
    if (!params.pdfBuffer) {
      return {
        ok: false,
        error: `Conteúdo binário ausente para leitura do PDF "${params.fileName}".`,
      };
    }
    return parsePdfFallbackDocument(params.pdfBuffer, params.fileName, {
      companyCnpj: params.companyCnpj,
    });
  }

  const text = (params.xmlText ?? "").trim();
  if (!text) {
    return {
      ok: false,
      error: `Arquivo "${params.fileName}" está vazio ou em formato não suportado (.xml / .pdf).`,
    };
  }

  // Detecção automática pelo conteúdo XML (MDF-e 58 -> CT-e 57 -> NF-e 55)
  if (/<(?:mdfeProc|MDFe|infMDFe)\b/i.test(text)) {
    const res = parseMdfeXml(text);
    if (!res.ok) return { ok: false, error: res.error };
    return { ok: true, docType: "MDFE", sourceType: "XML", mdfe: res.data };
  }

  if (/<(?:cteProc|CTe|infCte)\b/i.test(text)) {
    const res = parseCteXml(text, { companyCnpj: params.companyCnpj });
    if (!res.ok) return { ok: false, error: res.error };
    return { ok: true, docType: "CTE", sourceType: "XML", cte: res.data };
  }

  if (/<(?:nfeProc|NFe|infNFe)\b/i.test(text)) {
    const res = parseNFeXml(text, { companyCnpj: params.companyCnpj });
    if (!res.ok) return { ok: false, error: res.error };
    return { ok: true, docType: "NFE", sourceType: "XML", nfe: res.data };
  }

  return {
    ok: false,
    error: `XML "${params.fileName}" não corresponde a nenhum documento fiscal suportado (NF-e 55, CT-e 57 ou MDF-e 58).`,
  };
}
