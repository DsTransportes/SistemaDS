/**
 * Utilitário centralizado de mascaramento de PII (LGPD / AppSec).
 * Aplicado em listagens, logs de auditoria e respostas para perfis sem necessidade operacional.
 */

const NON_PII_PLACEHOLDERS = new Set([
  "",
  "-",
  "—",
  "nao informado",
  "não informado",
  "pendente",
  "pendente de xml",
  "pendente de consulta",
  "sem documento",
]);

/**
 * Mascara um CPF preservando apenas os 3 primeiros e os 2 últimos dígitos.
 * Ex.: "123.456.789-01" -> "123.***.***-01"
 */
export function maskCpf(raw?: string | null): string {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length !== 11) {
    return maskGenericToken(String(raw ?? ""));
  }
  return `${digits.slice(0, 3)}.***.***-${digits.slice(9, 11)}`;
}

// Mascara um CNPJ ocultando os blocos intermediários em listas gerais.
// Ex.: "12.345.678/0001-90" -> "12.***.***/****-90"
export function maskCnpj(raw?: string | null): string {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length !== 14) {
    return maskGenericToken(String(raw ?? ""));
  }
  return `${digits.slice(0, 2)}.***.***/****-${digits.slice(12, 14)}`;
}

/**
 * Mascara CPF, CNPJ, CNH ou documento genérico mantendo textos neutros (ex.: "Pendente de XML").
 */
export function maskDocument(raw?: string | null): string {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  if (NON_PII_PLACEHOLDERS.has(text.toLowerCase())) {
    return text;
  }
  const digits = text.replace(/\D/g, "");
  if (digits.length === 11) return maskCpf(digits);
  if (digits.length === 14) return maskCnpj(digits);
  if (digits.length >= 6) {
    return `${digits.slice(0, 2)}${"*".repeat(Math.max(2, digits.length - 4))}${digits.slice(-2)}`;
  }
  return maskGenericToken(text);
}

/**
 * Mascara telefone preservando DDD (quando houver) e os últimos 4 dígitos.
 * Ex.: "(11) 98765-4321" -> "(11) *****-4321"
 */
export function maskPhone(raw?: string | null): string {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  let digits = text.replace(/\D/g, "");
  if (digits.length >= 12 && digits.startsWith("55")) {
    digits = digits.slice(2);
  }
  if (digits.length === 11) {
    return `(${digits.slice(0, 2)}) *****-${digits.slice(7, 11)}`;
  }
  if (digits.length === 10) {
    return `(${digits.slice(0, 2)}) ****-${digits.slice(6, 10)}`;
  }
  if (digits.length >= 6) {
    return `${"*".repeat(digits.length - 4)}-${digits.slice(-4)}`;
  }
  return "****";
}

/**
 * Mascara endereço de e-mail preservando início curto do usuário e o domínio.
 * Ex.: "matheus@dstransportes.com.br" -> "ma***@dstransportes.com.br"
 */
export function maskEmail(raw?: string | null): string {
  const email = String(raw ?? "").trim().toLowerCase();
  if (!email) return "";
  const atIdx = email.indexOf("@");
  if (atIdx <= 0) return maskGenericToken(email);
  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx + 1);
  if (!domain) return maskGenericToken(email);
  const prefix = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${prefix}***@${domain}`;
}

/**
 * Mascara chave de acesso ou código sensível mantendo apenas prefixo e sufixo.
 */
export function maskChaveNfe(raw?: string | null): string {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length < 16) return maskGenericToken(String(raw ?? ""));
  return `${digits.slice(0, 6)}...${digits.slice(-6)}`;
}

function maskGenericToken(text: string): string {
  const clean = text.trim();
  if (!clean) return "";
  if (clean.length <= 4) return "*".repeat(clean.length);
  return `${clean.slice(0, 2)}${"*".repeat(Math.min(8, clean.length - 4))}${clean.slice(-2)}`;
}
