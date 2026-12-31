import { sanitizeBarcodeOrKeyPostel } from "@/lib/postel";
import type { NFeParsedData, PrazoInfo } from "@/types/wms";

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

export function sanitizeDigits(value: string): string {
  return value.replace(/\D/g, "");
}

export function normalizePlate(plate: string): string {
  return plate.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function isValidBrazilianPlate(plate: string): boolean {
  const clean = normalizePlate(plate);
  return /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(clean);
}

export function formatPlate(plate: string): string {
  const clean = normalizePlate(plate);
  if (clean.length === 7) {
    return `${clean.slice(0, 3)}-${clean.slice(3)}`;
  }
  return clean;
}

export function formatCNPJ(digits: string): string {
  const clean = sanitizeDigits(digits).padStart(14, "0").slice(0, 14);
  return `${clean.slice(0, 2)}.${clean.slice(2, 5)}.${clean.slice(5, 8)}/${clean.slice(8, 12)}-${clean.slice(12, 14)}`;
}

export interface DocumentoFiscalInfo {
  modelo: string;
  tipo: "NFE" | "CTE" | "MDFE" | "OUTRO";
  badge: string;
  descricao: string;
}

/**
 * Identifica o modelo fiscal pelas posições 21 e 22 da chave de 44 dígitos (índices 20..22):
 * - 55 -> NF-e (DANFE)
 * - 57 -> CT-e (DACTE)
 * - 58 -> MDF-e (DAMDFE)
 */
export function getDocumentoFiscalInfo(modeloOuChave: string): DocumentoFiscalInfo {
  const raw = sanitizeDigits(modeloOuChave);
  const modelo = raw.length === 44 ? raw.slice(20, 22) : raw.padStart(2, "0").slice(0, 2);

  if (modelo === "55") {
    return {
      modelo: "55",
      tipo: "NFE",
      badge: "NF-e",
      descricao: "NF-e (DANFE)",
    };
  }
  if (modelo === "57") {
    return {
      modelo: "57",
      tipo: "CTE",
      badge: "CT-e",
      descricao: "CT-e (DACTE)",
    };
  }
  if (modelo === "58") {
    return {
      modelo: "58",
      tipo: "MDFE",
      badge: "MDF-e",
      descricao: "MDF-e (DAMDFE)",
    };
  }
  return {
    modelo,
    tipo: "OUTRO",
    badge: `Doc ${modelo}`,
    descricao: `Documento Fiscal Modelo ${modelo}`,
  };
}

export function isValidNfeCandidateWindow(candidate: string): boolean {
  if (candidate.length !== 44) return false;
  const uf = candidate.slice(0, 2);
  if (!UF_BY_CODE[uf]) return false;
  const month = Number(candidate.slice(4, 6));
  if (month < 1 || month > 12) return false;
  const dvInformed = Number(candidate[43]);
  const dvExpected = calculateNfeCheckDigit(candidate.slice(0, 43));
  return dvInformed === dvExpected;
}

/**
 * Lei de Postel na leitura da chave de acesso:
 * 1) Limpa tudo que não for dígito numérico (`replace(/\D/g, '')`) antes de contar.
 * 2) Se vier com 45+ dígitos por ruído de leitura/OCR ou QR Code adjacente, extrai a janela
 *    de 44 dígitos válida pelo Módulo 11 (priorizando modelos fiscais 55, 57, 58).
 * 3) Caso não encontre janela válida em 45+ dígitos, instrui claramente o usuário.
 */
export function extractClean44KeyPostel(rawInput: string):
  | {
      ok: true;
      chaveLimpa: string;
      extractedFromNoise: boolean;
      rawDigitsCount: number;
      docInfo: DocumentoFiscalInfo;
    }
  | {
      ok: false;
      rawDigitsCount: number;
      hasExcessDigits: boolean;
      error: string;
    } {
  const digits = sanitizeBarcodeOrKeyPostel(rawInput).replace(/\D/g, "");

  if (digits.length < 44) {
    return {
      ok: false,
      rawDigitsCount: digits.length,
      hasExcessDigits: false,
      error: `Chave inválida (${digits.length}/44 dígitos). Aponte apenas para o código de barras da chave (44 dígitos).`,
    };
  }

  if (digits.length === 44) {
    const dvInformed = Number(digits[43]);
    const dvExpected = calculateNfeCheckDigit(digits.slice(0, 43));
    if (dvInformed !== dvExpected) {
      return {
        ok: false,
        rawDigitsCount: 44,
        hasExcessDigits: false,
        error: `Dígito verificador (Módulo 11) inválido: esperado ${dvExpected}, lido ${dvInformed}.`,
      };
    }
    return {
      ok: true,
      chaveLimpa: digits,
      extractedFromNoise: false,
      rawDigitsCount: 44,
      docInfo: getDocumentoFiscalInfo(digits),
    };
  }

  // 45+ dígitos (ruído de QR Code / texto adjacente de OCR): buscar janela de 44 dígitos válida pelo Módulo 11
  const knownModels = new Set(["55", "57", "58"]);
  for (let i = 0; i <= digits.length - 44; i++) {
    const candidate = digits.slice(i, i + 44);
    if (
      knownModels.has(candidate.slice(20, 22)) &&
      isValidNfeCandidateWindow(candidate)
    ) {
      return {
        ok: true,
        chaveLimpa: candidate,
        extractedFromNoise: true,
        rawDigitsCount: digits.length,
        docInfo: getDocumentoFiscalInfo(candidate),
      };
    }
  }

  for (let i = 0; i <= digits.length - 44; i++) {
    const candidate = digits.slice(i, i + 44);
    if (isValidNfeCandidateWindow(candidate)) {
      return {
        ok: true,
        chaveLimpa: candidate,
        extractedFromNoise: true,
        rawDigitsCount: digits.length,
        docInfo: getDocumentoFiscalInfo(candidate),
      };
    }
  }

  return {
    ok: false,
    rawDigitsCount: digits.length,
    hasExcessDigits: true,
    error: "Leia apenas o código de barras da chave, sem o QR Code",
  };
}

export function calculateNfeCheckDigit(first43: string): number {
  let weight = 2;
  let sum = 0;
  for (let i = first43.length - 1; i >= 0; i--) {
    sum += Number(first43[i]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const mod = sum % 11;
  return mod < 2 ? 0 : 11 - mod;
}

export function buildValidNfeKey(params: {
  ufCode: string;
  aamm: string;
  cnpj: string;
  modelo?: string;
  serie: string;
  numeroNf: string;
  tpEmis?: string;
  cNF: string;
}): string {
  const base43 =
    params.ufCode.padStart(2, "0").slice(0, 2) +
    params.aamm.padStart(4, "0").slice(0, 4) +
    sanitizeDigits(params.cnpj).padStart(14, "0").slice(0, 14) +
    (params.modelo ?? "55").padStart(2, "0").slice(0, 2) +
    params.serie.padStart(3, "0").slice(0, 3) +
    sanitizeDigits(params.numeroNf).padStart(9, "0").slice(0, 9) +
    (params.tpEmis ?? "1").slice(0, 1) +
    params.cNF.padStart(8, "0").slice(0, 8);
  return `${base43}${calculateNfeCheckDigit(base43)}`;
}

interface CatalogPreset {
  emitenteRazaoSocial: string;
  emitenteNomeFantasia: string | null;
  destinatarioNome: string;
  destinatarioDocumento: string;
  destinatarioCidade: string;
  destinatarioUf: string;
  quantidadeVolumesEsperada: number;
  itens: NonNullable<NFeParsedData["itens"]>;
}

// Base simulada realista para destrinchamento de NFs no protótipo (incluindo itens e lote para fluxo em 2 fases)
const SIMULATED_SEFAZ_CATALOG: Record<string, CatalogPreset> = {
  "12345678000190": {
    emitenteRazaoSocial: "INDÚSTRIA METALÚRGICA PAULISTA LTDA",
    emitenteNomeFantasia: "MetalPaulista",
    destinatarioNome: "CONSTRUTORA HORIZONTE SUL S.A.",
    destinatarioDocumento: "33.412.890/0001-44",
    destinatarioCidade: "Curitiba",
    destinatarioUf: "PR",
    quantidadeVolumesEsperada: 6,
    itens: [
      {
        cProd: "4556",
        cEan: "7891234504556",
        cEanTrib: "7891234504556",
        xProd: "Conector Estrutural Aço Inox 4556",
        uCom: "CX",
        qCom: 2,
        lote: "LOT-MP26A",
      },
      {
        cProd: "MP-2010",
        cEan: "7891234502010",
        cEanTrib: "7891234502010",
        xProd: "Perfil Galvanizado Reforçado 2m",
        uCom: "PC",
        qCom: 2,
        lote: "LOT-MP26B",
      },
      {
        cProd: "MP-3090",
        cEan: "SEM GTIN",
        cEanTrib: "SEM GTIN",
        xProd: "Kit Fixação Sextavado M12 (Sem GTIN)",
        uCom: "KT",
        qCom: 1,
        lote: "LOT-MP26C",
      },
      {
        cProd: "MP-4100",
        cEan: "7891234504100",
        cEanTrib: "7891234504100",
        xProd: "Suporte Angular Zincado Pesado",
        uCom: "CX",
        qCom: 1,
        lote: "LOT-MP26D",
      },
    ],
  },
  "45987123000115": {
    emitenteRazaoSocial: "DISTRIBUIDORA ALIMENTOS VALE VERDE LTDA",
    emitenteNomeFantasia: "Vale Verde Atacado",
    destinatarioNome: "SUPERMERCADOS NOVA ESTAÇÃO LTDA",
    destinatarioDocumento: "21.908.345/0002-18",
    destinatarioCidade: "Campinas",
    destinatarioUf: "SP",
    quantidadeVolumesEsperada: 10,
    itens: [
      {
        cProd: "004556",
        cEan: "7892234504556",
        cEanTrib: "7892234504556",
        xProd: "Embalagem Industrial Selada Cód 4556",
        uCom: "FD",
        qCom: 4,
        lote: "LOT-VV26A",
      },
      {
        cProd: "VV-ARZ-005",
        cEan: "7892234500103",
        cEanTrib: "7892234500103",
        xProd: "Fardo Arroz Tipo 1 Vale Verde 5kg",
        uCom: "FD",
        qCom: 4,
        lote: "LOT-VV26B",
      },
      {
        cProd: "VV-OLE-090",
        cEan: "SEM GTIN",
        cEanTrib: "SEM GTIN",
        xProd: "Caixa Óleo Vegetal Industrial 20L",
        uCom: "CX",
        qCom: 2,
        lote: "LOT-VV26C",
      },
    ],
  },
  "78654321000109": {
    emitenteRazaoSocial: "TECHPACK EMBALAGENS INDUSTRIAIS S.A.",
    emitenteNomeFantasia: "TechPack Brasil",
    destinatarioNome: "FÁBRICA DE BEBIDAS SERRA AZUL LTDA",
    destinatarioDocumento: "56.114.220/0001-72",
    destinatarioCidade: "Belo Horizonte",
    destinatarioUf: "MG",
    quantidadeVolumesEsperada: 4,
    itens: [
      {
        cProd: "TP-7100",
        cEan: "7893234507100",
        cEanTrib: "7893234507100",
        xProd: "Bobina Filme Stretch 500mm TechPack",
        uCom: "RL",
        qCom: 2,
        lote: "LOT-TP26A",
      },
      {
        cProd: "TP-7200",
        cEan: "7893234507200",
        cEanTrib: "7893234507200",
        xProd: "Fita Adesiva Logística Transparente",
        uCom: "CX",
        qCom: 2,
        lote: "LOT-TP26B",
      },
    ],
  },
  "91234567000188": {
    emitenteRazaoSocial: "QUÍMICA ATLÂNTICA COMPONENTES LTDA",
    emitenteNomeFantasia: "Atlântica Químicos",
    destinatarioNome: "AUTOPEÇAS IMPERIAL DO SUL LTDA",
    destinatarioDocumento: "64.882.103/0001-51",
    destinatarioCidade: "Joinville",
    destinatarioUf: "SC",
    quantidadeVolumesEsperada: 2,
    itens: [
      {
        cProd: "AT-901",
        cEan: "7894234500901",
        cEanTrib: "7894234500901",
        xProd: "Tambor Solvente Técnico 50L",
        uCom: "UN",
        qCom: 2,
        lote: "LOT-AT26A",
      },
    ],
  },
};

export function parseNfeAccessKey(
  rawKey: string,
  options?: { simulateLookupFailure?: boolean; defaultFallbackVolumes?: number }
): { ok: true; data: NFeParsedData } | { ok: false; error: string } {
  const extracted = extractClean44KeyPostel(rawKey);
  if (!extracted.ok) {
    return { ok: false, error: extracted.error };
  }

  const key = extracted.chaveLimpa;
  const ufCode = key.slice(0, 2);
  const aamm = key.slice(2, 6);
  const cnpjDigits = key.slice(6, 20);
  const modelo = key.slice(20, 22);
  const serie = String(Number(key.slice(22, 25)));
  const numeroNf = key.slice(25, 34);

  const ufEmitente = UF_BY_CODE[ufCode] ?? "SP";
  const emitenteCnpj = formatCNPJ(cnpjDigits);
  const isCte = modelo === "57";

  if (options?.simulateLookupFailure) {
    const qty = Math.max(1, options.defaultFallbackVolumes ?? 2);
    const codigosVolumes = Array.from({ length: qty }, (_, idx) => {
      const seq = String(idx + 1).padStart(2, "0");
      return `VOL-${numeroNf.slice(-6)}-${seq}`;
    });

    return {
      ok: true,
      data: {
        chaveAcesso: key,
        validaDigito: true,
        ufEmitente,
        aammEmissao: aamm,
        emitenteCnpj,
        modelo,
        serie,
        numeroNf,
        emitenteRazaoSocial: isCte
          ? `CT-e DACTE — Transportador (CNPJ ${emitenteCnpj})`
          : `Pendente de consulta (CNPJ ${emitenteCnpj})`,
        emitenteNomeFantasia: isCte ? `CT-e ${numeroNf}` : null,
        destinatarioNome: isCte
          ? "Conhecimento de Transporte vinculado à carga"
          : "Pendente de consulta",
        destinatarioDocumento: "Pendente de consulta",
        destinatarioCidade: isCte ? "Carga Vinculada" : "Pendente de consulta",
        destinatarioUf: ufEmitente,
        quantidadeVolumesEsperada: qty,
        codigosVolumes,
        origemDados: "PENDENTE_CONSULTA",
      },
    };
  }

  const preset = SIMULATED_SEFAZ_CATALOG[cnpjDigits];
  if (preset) {
    const codigosVolumes = Array.from(
      { length: preset.quantidadeVolumesEsperada },
      (_, idx) => {
        const seq = String(idx + 1).padStart(2, "0");
        return `DS-${numeroNf.slice(-6)}-${seq}`;
      }
    );

    return {
      ok: true,
      data: {
        chaveAcesso: key,
        validaDigito: true,
        ufEmitente,
        aammEmissao: aamm,
        emitenteCnpj,
        modelo,
        serie,
        numeroNf,
        emitenteRazaoSocial: preset.emitenteRazaoSocial,
        emitenteNomeFantasia: preset.emitenteNomeFantasia,
        destinatarioNome: preset.destinatarioNome,
        destinatarioDocumento: preset.destinatarioDocumento,
        destinatarioCidade: preset.destinatarioCidade,
        destinatarioUf: preset.destinatarioUf,
        quantidadeVolumesEsperada: preset.quantidadeVolumesEsperada,
        codigosVolumes,
        itens: preset.itens,
        origemDados: "CONSULTA_SEFAZ",
      },
    };
  }

  // Determinístico para chaves válidas não listadas no catálogo de exemplo
  const seedNum = Number(numeroNf.slice(-3)) || 1;
  const cities = [
    { cidade: "Ribeirão Preto", uf: "SP" },
    { cidade: "Londrina", uf: "PR" },
    { cidade: "Uberlândia", uf: "MG" },
    { cidade: "Goiânia", uf: "GO" },
    { cidade: "Porto Alegre", uf: "RS" },
  ];
  const dest = cities[seedNum % cities.length];
  const qty = (seedNum % 4) + 2;
  const codigosVolumes = Array.from({ length: qty }, (_, idx) => {
    const seq = String(idx + 1).padStart(2, "0");
    return `DS-${numeroNf.slice(-6)}-${seq}`;
  });

  return {
    ok: true,
    data: {
      chaveAcesso: key,
      validaDigito: true,
      ufEmitente,
      aammEmissao: aamm,
      emitenteCnpj,
      modelo,
      serie,
      numeroNf,
      emitenteRazaoSocial: `TRANSPORTADORA / FORNECEDOR ${cnpjDigits.slice(0, 4)} LTDA`,
      emitenteNomeFantasia: `Parceiro ${ufEmitente}-${cnpjDigits.slice(0, 4)}`,
      destinatarioNome: `CLIENTE LOGÍSTICO ${dest.cidade.toUpperCase()} LTDA`,
      destinatarioDocumento: formatCNPJ(`88${cnpjDigits.slice(2, 12)}99`),
      destinatarioCidade: dest.cidade,
      destinatarioUf: dest.uf,
      quantidadeVolumesEsperada: qty,
      codigosVolumes,
      itens:
        modelo === "57"
          ? []
          : [
              {
                cProd: `PRD-${numeroNf.slice(-4)}`,
                cEan: `789${numeroNf.slice(-9).padStart(9, "0")}1`,
                cEanTrib: `789${numeroNf.slice(-9).padStart(9, "0")}1`,
                xProd: `Mercadoria Consolidada NF ${numeroNf}`,
                uCom: "CX",
                qCom: qty,
                lote: `LOT-${aamm}-${numeroNf.slice(-3)}`,
              },
            ],
      origemDados: "CONSULTA_SEFAZ",
    },
  };
}

export function computePrazoInfo(
  dataLimiteEntrega?: string | null,
  referenceDate: Date = new Date()
): PrazoInfo {
  if (!dataLimiteEntrega) {
    return {
      cor: "SEM_PRAZO",
      diasRestantes: null,
      label: "Sem prazo cadastrado",
    };
  }

  const todayStart = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );
  const [y, m, d] = dataLimiteEntrega.split("-").map(Number);
  const targetStart = new Date(y, (m || 1) - 1, d || 1);
  const diffMs = targetStart.getTime() - todayStart.getTime();
  const diasRestantes = Math.round(diffMs / (1000 * 60 * 60 * 24));

  if (diasRestantes < 0) {
    return {
      cor: "VERMELHO",
      diasRestantes,
      label: `Vencida há ${Math.abs(diasRestantes)} dia(s)`,
    };
  }
  if (diasRestantes === 0) {
    return {
      cor: "VERMELHO",
      diasRestantes,
      label: "Vence hoje",
    };
  }
  if (diasRestantes < 7) {
    return {
      cor: "VERMELHO",
      diasRestantes,
      label: `Crítico: ${diasRestantes} dia(s)`,
    };
  }
  if (diasRestantes <= 15) {
    return {
      cor: "AMARELO",
      diasRestantes,
      label: `Atenção: ${diasRestantes} dia(s)`,
    };
  }
  return {
    cor: "VERDE",
    diasRestantes,
    label: `No prazo (${diasRestantes}d)`,
  };
}

export function formatDateBR(isoOrDate?: string | null): string {
  if (!isoOrDate) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrDate)) {
    const [y, m, d] = isoOrDate.split("-");
    return `${d}/${m}/${y}`;
  }
  const date = new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) return isoOrDate;
  return date.toLocaleDateString("pt-BR");
}

export function formatDateTimeBR(iso?: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
