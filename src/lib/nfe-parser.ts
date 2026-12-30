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
}

// Base simulada realista para destrinchamento de NFs no protótipo
const SIMULATED_SEFAZ_CATALOG: Record<string, CatalogPreset> = {
  "12345678000190": {
    emitenteRazaoSocial: "INDÚSTRIA METALÚRGICA PAULISTA LTDA",
    emitenteNomeFantasia: "MetalPaulista",
    destinatarioNome: "CONSTRUTORA HORIZONTE SUL S.A.",
    destinatarioDocumento: "33.412.890/0001-44",
    destinatarioCidade: "Curitiba",
    destinatarioUf: "PR",
    quantidadeVolumesEsperada: 4,
  },
  "45987123000115": {
    emitenteRazaoSocial: "DISTRIBUIDORA ALIMENTOS VALE VERDE LTDA",
    emitenteNomeFantasia: "Vale Verde Atacado",
    destinatarioNome: "SUPERMERCADOS NOVA ESTAÇÃO LTDA",
    destinatarioDocumento: "21.908.345/0002-18",
    destinatarioCidade: "Campinas",
    destinatarioUf: "SP",
    quantidadeVolumesEsperada: 3,
  },
  "78654321000109": {
    emitenteRazaoSocial: "TECHPACK EMBALAGENS INDUSTRIAIS S.A.",
    emitenteNomeFantasia: "TechPack Brasil",
    destinatarioNome: "FÁBRICA DE BEBIDAS SERRA AZUL LTDA",
    destinatarioDocumento: "56.114.220/0001-72",
    destinatarioCidade: "Belo Horizonte",
    destinatarioUf: "MG",
    quantidadeVolumesEsperada: 5,
  },
  "91234567000188": {
    emitenteRazaoSocial: "QUÍMICA ATLÂNTICA COMPONENTES LTDA",
    emitenteNomeFantasia: "Atlântica Químicos",
    destinatarioNome: "AUTOPEÇAS IMPERIAL DO SUL LTDA",
    destinatarioDocumento: "64.882.103/0001-51",
    destinatarioCidade: "Joinville",
    destinatarioUf: "SC",
    quantidadeVolumesEsperada: 2,
  },
};

export function parseNfeAccessKey(
  rawKey: string,
  options?: { simulateLookupFailure?: boolean; defaultFallbackVolumes?: number }
): { ok: true; data: NFeParsedData } | { ok: false; error: string } {
  const key = sanitizeDigits(sanitizeBarcodeOrKeyPostel(rawKey));

  if (key.length !== 44) {
    return {
      ok: false,
      error: `Chave NF-e inválida (${key.length}/44 dígitos). A leitura exige exatamente 44 dígitos numéricos.`,
    };
  }

  const ufCode = key.slice(0, 2);
  const aamm = key.slice(2, 6);
  const cnpjDigits = key.slice(6, 20);
  const modelo = key.slice(20, 22);
  const serie = String(Number(key.slice(22, 25)));
  const numeroNf = key.slice(25, 34);
  const dvInformed = Number(key[43]);
  const dvExpected = calculateNfeCheckDigit(key.slice(0, 43));

  if (dvInformed !== dvExpected) {
    return {
      ok: false,
      error: `Dígito verificador (DV) da chave NF-e inválido (esperado ${dvExpected}, lido ${dvInformed}).`,
    };
  }

  const ufEmitente = UF_BY_CODE[ufCode] ?? "SP";
  const emitenteCnpj = formatCNPJ(cnpjDigits);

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
        emitenteRazaoSocial: `Pendente de consulta (CNPJ ${emitenteCnpj})`,
        emitenteNomeFantasia: null,
        destinatarioNome: "Pendente de consulta",
        destinatarioDocumento: "Pendente de consulta",
        destinatarioCidade: "Pendente de consulta",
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
