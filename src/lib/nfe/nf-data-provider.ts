import { XMLParser } from "fast-xml-parser";
import {
  calculateNfeCheckDigit,
  formatCNPJ,
  parseNfeAccessKey,
  sanitizeDigits,
} from "@/lib/nfe-parser";
import { sanitizeBarcodeOrKeyPostel } from "@/lib/postel";
import type { NFeParsedData } from "@/types/wms";

export type NfeProviderMode = "mock" | "xml_upload" | "external_api";

export function validarChaveNFe(rawInput: string):
  | {
      valid: true;
      chaveLimpa: string;
      ufCode: string;
      aamm: string;
      cnpjEmitente: string;
      modelo: string;
      serie: string;
      numeroNf: string;
    }
  | { valid: false; error: string } {
  const cleaned = sanitizeBarcodeOrKeyPostel(rawInput);
  const digits = sanitizeDigits(cleaned);

  if (digits.length !== 44) {
    return {
      valid: false,
      error: `Chave NF-e inválida (${digits.length}/44 dígitos). A chave deve possuir exatamente 44 dígitos numéricos.`,
    };
  }

  const dvInformed = Number(digits[43]);
  const dvExpected = calculateNfeCheckDigit(digits.slice(0, 43));

  if (dvInformed !== dvExpected) {
    return {
      valid: false,
      error: `Dígito verificador (Módulo 11) inválido: esperado ${dvExpected}, lido ${dvInformed}.`,
    };
  }

  return {
    valid: true,
    chaveLimpa: digits,
    ufCode: digits.slice(0, 2),
    aamm: digits.slice(2, 6),
    cnpjEmitente: digits.slice(6, 20),
    modelo: digits.slice(20, 22),
    serie: String(Number(digits.slice(22, 25))),
    numeroNf: digits.slice(25, 34),
  };
}

function formatCpfOrCnpj(raw: string): string {
  const d = sanitizeDigits(raw);
  if (d.length === 11) {
    return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9, 11)}`;
  }
  return formatCNPJ(d);
}

/**
 * Parser oficial de XML de NF-e (SEFAZ) usando fast-xml-parser.
 * Extrai emitente, destinatário (incluindo Cidade/UF) e quantidade de volumes (qVol).
 */
export function parseNFeXml(xmlContent: string):
  | { ok: true; data: NFeParsedData }
  | { ok: false; error: string } {
  try {
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: "@_",
      parseTagValue: false,
      trimValues: true,
    });

    const parsed = parser.parse(xmlContent) as Record<string, unknown>;
    const nfeProc = parsed.nfeProc as Record<string, unknown> | undefined;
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

    const rawId = String(infNFe["@_Id"] ?? "");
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

    let qVolTotal = 0;
    const volNode = transp.vol;
    if (Array.isArray(volNode)) {
      for (const item of volNode) {
        qVolTotal += Number((item as Record<string, unknown>)?.qVol ?? 0);
      }
    } else if (volNode && typeof volNode === "object") {
      qVolTotal = Number((volNode as Record<string, unknown>).qVol ?? 0);
    }
    const quantidadeVolumesEsperada = qVolTotal > 0 ? qVolTotal : 1;

    const numeroNf = String(ide.nNF ?? check.numeroNf).padStart(9, "0");
    const codigosVolumes = Array.from(
      { length: quantidadeVolumesEsperada },
      (_, idx) => `DS-${numeroNf.slice(-6)}-${String(idx + 1).padStart(2, "0")}`
    );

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
        origemDados: "CONSULTA_SEFAZ",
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

export async function resolveNfeFromProvider(params: {
  chaveAcesso: string;
  simulateFailure?: boolean;
}): Promise<{ ok: true; data: NFeParsedData; modeUsed: NfeProviderMode } | { ok: false; error: string }> {
  const validation = validarChaveNFe(params.chaveAcesso);
  if (!validation.valid) {
    return { ok: false, error: validation.error };
  }

  const mode = (process.env.DS_TRANSPORTES_WMS_NFE_PROVIDER_MODE ||
    "mock") as NfeProviderMode;

  if (mode === "external_api" && !params.simulateFailure) {
    const apiUrl =
      process.env.DS_TRANSPORTES_WMS_NFE_API_URL ||
      process.env.DS_TRANSPORTES_WMS_NFE_LOOKUP_API_URL;
    const apiKey =
      process.env.DS_TRANSPORTES_WMS_NFE_API_KEY ||
      process.env.DS_TRANSPORTES_WMS_NFE_LOOKUP_API_TOKEN;

    if (apiUrl) {
      try {
        const res = await fetch(`${apiUrl}?chave=${validation.chaveLimpa}`, {
          headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
          signal: AbortSignal.timeout(4500),
        });
        if (res.ok) {
          const payload = (await res.json()) as NFeParsedData;
          return { ok: true, data: payload, modeUsed: "external_api" };
        }
      } catch {
        // Fallback seguro abaixo: nunca trava a descarga!
      }
    }

    const fallback = parseNfeAccessKey(validation.chaveLimpa, {
      simulateLookupFailure: true,
    });
    if (!fallback.ok) return fallback;
    return { ok: true, data: fallback.data, modeUsed: "external_api" };
  }

  const parsed = parseNfeAccessKey(validation.chaveLimpa, {
    simulateLookupFailure: Boolean(params.simulateFailure),
  });
  if (!parsed.ok) return parsed;
  return { ok: true, data: parsed.data, modeUsed: mode };
}
