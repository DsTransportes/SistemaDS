import { z } from "zod";
import { extractClean44KeyPostel } from "@/lib/nfe-parser";
import {
  normalizeCnpjPostel,
  normalizeDriverNamePostel,
  normalizePhonePostel,
  normalizePlatePostel,
  normalizeSingleLinePostel,
  sanitizeBarcodeOrKeyPostel,
} from "@/lib/postel";

export const loginSchema = z.object({
  email: z
    .string()
    .transform((v) => sanitizeBarcodeOrKeyPostel(v).toLowerCase())
    .pipe(z.string().email("Informe um e-mail válido.")),
  password: z.string().min(6, "A senha deve ter no mínimo 6 caracteres."),
});

export const aberturaSessaoSchema = z.object({
  motoristaNome: z
    .string()
    .transform((v) => normalizeDriverNamePostel(v))
    .pipe(
      z
        .string()
        .min(2, "Informe o nome completo do motorista.")
        .max(120, "Nome do motorista muito longo.")
    ),
  placaVeiculo: z
    .string()
    .transform((v) => normalizePlatePostel(v))
    .refine(
      (v) => /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(v),
      "Placa inválida. Use formato padrão (ABC1234) ou Mercosul (ABC1D23)."
    ),
});

export const nfeChaveSchema = z
  .string()
  .transform((v) => {
    const extracted = extractClean44KeyPostel(v);
    return extracted.ok ? extracted.chaveLimpa : v.replace(/\D/g, "");
  })
  .refine(
    (v) => v.length === 44 && extractClean44KeyPostel(v).ok,
    (v) => ({
      message:
        v.length >= 45
          ? "Leia apenas o código de barras da chave, sem o QR Code"
          : "A chave do documento fiscal deve conter 44 dígitos válidos pelo Módulo 11.",
    })
  );

export const bipagemBaseSchema = z.object({
  sessaoId: z.string().min(1, "Sessão inválida."),
  codigoBarras: z
    .string()
    .transform((v) => sanitizeBarcodeOrKeyPostel(v))
    .pipe(z.string().max(120))
    .optional(),
  itemId: z.string().min(1).optional(),
  confirmacaoManual: z.boolean().optional(),
  selectedTargetType: z.enum(["VOLUME", "ITEM"]).optional(),
  selectedTargetId: z.string().min(1).optional(),
  metodoLeitura: z
    .enum(["CAMERA", "OCR_IMAGEM", "TESTE_SIMULADO"])
    .default("CAMERA"),
});

export const bipagemSchema = bipagemBaseSchema.refine(
  (v) =>
    Boolean(v.confirmacaoManual && v.itemId) ||
    Boolean(v.selectedTargetType && v.selectedTargetId) ||
    Boolean(v.codigoBarras && v.codigoBarras.length >= 1),
  "Informe um código de barras válido ou selecione o item para confirmação manual."
);

export const prazoUpdateSchema = z.object({
  notaFiscalId: z.string().min(1),
  localizacaoArmazem: z.string().trim().max(80).optional().nullable(),
  dataLimiteEntrega: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida (AAAA-MM-DD).")
    .optional()
    .nullable(),
  motivoAlteracao: z.string().trim().max(240).optional(),
});

export const permissoesUsuarioSchema = z
  .object({
    conferenciaEntrada: z.boolean().optional(),
    conferenciaSaida: z.boolean().optional(),
    monitoramentoAoVivo: z.boolean().optional(),
    recebimentoPrazos: z.boolean().optional(),
    estoqueAutorizarEnvio: z.boolean().optional(),
    enviadosExportar: z.boolean().optional(),
    auditoriaVer: z.boolean().optional(),
    criarAcessosConferente: z.boolean().optional(),
  })
  .optional();

export const roleUsuarioSchema = z.enum(["ADM", "ESCRITORIO", "CONFERENTE"]);

export const createUserSchema = z.object({
  nome: z
    .string()
    .transform((v) => normalizeDriverNamePostel(v))
    .pipe(z.string().min(2, "Nome obrigatório.").max(120)),
  email: z
    .string()
    .transform((v) => sanitizeBarcodeOrKeyPostel(v).toLowerCase())
    .pipe(z.string().email("E-mail inválido.")),
  role: roleUsuarioSchema.optional(),
  perfil: z.enum(["ADMIN", "AUTORIZADO_GESTAO", "CONFERENTE"]).optional(),
  senhaInicial: z.string().min(6, "Senha inicial deve ter ao menos 6 caracteres."),
  permissoes: permissoesUsuarioSchema,
}).refine(
  (v) => Boolean(v.role || v.perfil),
  "Informe o papel (ADM, ESCRITORIO ou CONFERENTE)."
);

export const empresaConfigSchema = z.object({
  nomeEmpresa: z
    .string()
    .transform((v) => normalizeSingleLinePostel(v))
    .pipe(
      z
        .string()
        .min(2, "Informe o nome / razão social da empresa.")
        .max(140, "Nome da empresa muito longo.")
    ),
  cnpj: z
    .string()
    .transform((v) => normalizeCnpjPostel(v))
    .refine(
      (v) => v === "" || (/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/.test(v) && !/^(\d)\1{13}$/.test(v.replace(/\D/g, ""))),
      "CNPJ inválido. Informe os 14 dígitos (com ou sem pontuação)."
    ),
  enderecoCompleto: z
    .string()
    .transform((v) => normalizeSingleLinePostel(v))
    .pipe(z.string().max(260, "Endereço muito longo.")),
  telefoneContato: z
    .string()
    .transform((v) => normalizePhonePostel(v))
    .refine(
      (v) => v === "" || v.replace(/\D/g, "").length >= 8,
      "Telefone inválido. Informe DDD + número."
    ),
  emailInstitucional: z
    .string()
    .transform((v) => sanitizeBarcodeOrKeyPostel(v).toLowerCase())
    .refine(
      (v) => v === "" || z.string().email().safeParse(v).success,
      "E-mail institucional inválido."
    ),
});

export const reopenSessionSchema = z.object({
  sessaoId: z.string().min(1, "Sessão inválida."),
});

export const removeCargaItemSchema = z.object({
  itemId: z.string().min(1, "Item da planilha inválido."),
  motivo: z
    .string()
    .transform((v) => normalizeSingleLinePostel(v))
    .pipe(
      z
        .string()
        .min(3, "Informe o motivo da remoção (mínimo 3 caracteres).")
        .max(300, "Motivo muito longo.")
    ),
  adminEmail: z
    .string()
    .transform((v) => sanitizeBarcodeOrKeyPostel(v).toLowerCase())
    .optional(),
  adminPassword: z.string().optional(),
});
