// Lei de Postel: "Seja liberal no que aceita e rigoroso no que envia."

const LOWERCASE_CONNECTORS = new Set(["da", "de", "do", "das", "dos", "e"]);

/**
 * Normaliza placas de veículos aceitando com ou sem hífen, espaços e minúsculas.
 * Ex.: "abc 1d23" -> "ABC1D23", "abc-1234" -> "ABC1234"
 */
export function normalizePlatePostel(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * Normaliza nome do motorista removendo espaços duplos e ajustando para Title Case.
 * Ex.: "  joão   da  SILVA  " -> "João da Silva"
 */
export function normalizeDriverNamePostel(input: string): string {
  const collapsed = input.trim().replace(/\s+/g, " ");
  if (!collapsed) return "";
  return collapsed
    .split(" ")
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (index > 0 && LOWERCASE_CONNECTORS.has(lower)) {
        return lower;
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

/**
 * Limpa espaços invisíveis, quebras de linha e caracteres estranhos gerados por
 * leitores USB/câmera/OCR antes da validação rigorosa.
 */
export function sanitizeBarcodeOrKeyPostel(input: string): string {
  return input
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, "")
    .replace(/[\r\n\t]+/g, "")
    .trim();
}

/**
 * Normaliza código de item/etiqueta para conferência (Lei de Postel):
 * remove caracteres de controle e espaços extremos, preservando caixa alta.
 */
export function normalizeItemCodePostel(input: string): string {
  return input
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

/**
 * Normaliza etiqueta de fração tipo "01/06" -> "1/6".
 */
export function normalizeFractionTagPostel(input: string): string {
  const clean = normalizeItemCodePostel(input).replace(/\s+/g, "");
  const fracMatch = clean.match(/^0*(\d+)\/0*(\d+)$/);
  if (fracMatch) {
    return `${Number(fracMatch[1])}/${Number(fracMatch[2])}`;
  }
  return clean;
}

/**
 * Chave canônica para cruzamento antifalha (c_ean, c_prod, lote, volume):
 * remove controle, espaços, hifens/pontos/underscores e zeros à esquerda irrelevantes.
 * Ex.: "004556" -> "4556", "07891000100103" -> "7891000100103", "01/06" -> "1/6".
 */
export function normalizeMatchKeyPostel(input: string): string {
  const clean = normalizeItemCodePostel(input).replace(/\s+/g, "");
  if (!clean) return "";
  const fracMatch = clean.match(/^0*(\d+)\/0*(\d+)$/);
  if (fracMatch) {
    return `${Number(fracMatch[1])}/${Number(fracMatch[2])}`;
  }
  const compact = clean.replace(/[-_.]+/g, "");
  if (!compact) return "";
  return compact.replace(/^0+([0-9A-Z])/, "$1");
}

/**
 * Normaliza texto para fallback por lote/descrição sem acentos nem pontuação.
 */
export function normalizeFallbackTextPostel(input: string): string {
  return input
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Normaliza texto para pesquisa global ignorando acentos, pontos, traços e barras.
 * Ex.: "12.345.678/0001-90" -> "12345678000190", "São Paulo" -> "sao paulo"
 */
export function normalizeSearchTextPostel(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[.\-\/,_]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Verifica se o texto alvo corresponde à query aplicando a Lei de Postel
 * (também compara versão sem espaços para códigos/CNPJs colados).
 */
export function matchesPostelSearch(haystack: string, query: string): boolean {
  const q = normalizeSearchTextPostel(query);
  if (!q) return true;
  const h = normalizeSearchTextPostel(haystack);
  if (h.includes(q)) return true;
  const qCompact = q.replace(/\s+/g, "");
  const hCompact = h.replace(/\s+/g, "");
  return hCompact.includes(qCompact);
}

/**
 * Normaliza razão social / endereço preservando acentos e removendo espaços múltiplos.
 */
export function normalizeSingleLinePostel(input: string): string {
  return input
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, " ")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Formata CNPJ aceitando entrada com ou sem pontuação/espaços.
 * Se possuir 14 dígitos, retorna `00.000.000/0000-00`.
 */
export function normalizeCnpjPostel(input: string): string {
  const digits = input.replace(/\D/g, "").slice(0, 14);
  if (!digits) return "";
  if (digits.length !== 14) return digits;
  return digits.replace(
    /^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,
    "$1.$2.$3/$4-$5"
  );
}

/**
 * Formata telefone brasileiro aceitando `+55`, espaços, traços e parênteses.
 */
export function normalizePhonePostel(input: string): string {
  let digits = input.replace(/\D/g, "");
  if (digits.length >= 12 && digits.startsWith("55")) {
    digits = digits.slice(2);
  }
  digits = digits.slice(0, 11);
  if (!digits) return "";
  if (digits.length === 11) {
    return digits.replace(/^(\d{2})(\d{5})(\d{4})$/, "($1) $2-$3");
  }
  if (digits.length === 10) {
    return digits.replace(/^(\d{2})(\d{4})(\d{4})$/, "($1) $2-$3");
  }
  if (digits.length === 8) {
    return digits.replace(/^(\d{4})(\d{4})$/, "$1-$2");
  }
  return digits;
}
