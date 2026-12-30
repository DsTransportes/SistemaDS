import { z } from "zod";
import { sanitizeDigits } from "@/lib/nfe-parser";
import {
  normalizeDriverNamePostel,
  normalizePlatePostel,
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
  .transform((v) => sanitizeDigits(sanitizeBarcodeOrKeyPostel(v)))
  .refine((v) => v.length === 44, "A chave da NF-e deve conter 44 dígitos.");

export const bipagemSchema = z.object({
  sessaoId: z.string().min(1, "Sessão inválida."),
  codigoBarras: z
    .string()
    .transform((v) => sanitizeBarcodeOrKeyPostel(v))
    .pipe(z.string().min(3, "Código de barras inválido.").max(120)),
  metodoLeitura: z
    .enum(["CAMERA", "OCR_IMAGEM", "TESTE_SIMULADO"])
    .default("CAMERA"),
});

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

export const createUserSchema = z.object({
  nome: z
    .string()
    .transform((v) => normalizeDriverNamePostel(v))
    .pipe(z.string().min(2, "Nome obrigatório.").max(120)),
  email: z
    .string()
    .transform((v) => sanitizeBarcodeOrKeyPostel(v).toLowerCase())
    .pipe(z.string().email("E-mail inválido.")),
  perfil: z.enum(["ADMIN", "AUTORIZADO_GESTAO", "CONFERENTE"]),
  senhaInicial: z.string().min(6, "Senha inicial deve ter ao menos 6 caracteres."),
  permissoes: permissoesUsuarioSchema,
});
