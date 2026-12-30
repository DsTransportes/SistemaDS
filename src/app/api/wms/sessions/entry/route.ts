import { NextResponse } from "next/server";
import { z } from "zod";
import { validarChaveNFe } from "@/lib/nfe/nf-data-provider";
import {
  aberturaSessaoSchema,
  nfeChaveSchema,
} from "@/lib/security/validation";
import {
  ensureSupabaseApiContext,
  writeServerAuditLog,
} from "@/lib/supabase/api-helpers";

const parsedNfInputSchema = z.object({
  chaveAcesso: nfeChaveSchema,
  ufEmitente: z.string().trim().min(2).max(2).default("SP"),
  aammEmissao: z.string().trim().min(4).max(4).default("2612"),
  emitenteCnpj: z.string().trim().min(4).max(32),
  serie: z.string().trim().min(1).max(10),
  numeroNf: z.string().trim().min(1).max(20),
  emitenteRazaoSocial: z.string().trim().min(2).max(200),
  emitenteNomeFantasia: z.string().trim().max(200).nullable().optional(),
  destinatarioNome: z.string().trim().min(2).max(200),
  destinatarioDocumento: z.string().trim().min(2).max(40),
  destinatarioCidade: z.string().trim().min(2).max(120),
  destinatarioUf: z.string().trim().min(2).max(2),
  quantidadeVolumesEsperada: z.number().int().min(1).max(5000),
  codigosVolumes: z.array(z.string().trim().min(3).max(120)).min(1),
  origemDados: z
    .enum(["CONSULTA_SEFAZ", "PENDENTE_CONSULTA", "FALLBACK_MANUAL_CAMERA"])
    .default("CONSULTA_SEFAZ"),
});

const entrySessionBodySchema = aberturaSessaoSchema.extend({
  auxiliaresIds: z.array(z.string().uuid()).default([]),
  nfs: z
    .array(parsedNfInputSchema)
    .min(1, "Leia ao menos uma NF-e de 44 dígitos para iniciar."),
});

export async function POST(request: Request) {
  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-entry",
    rateLimitMax: 30,
    requiredPermission: "conferenciaEntrada",
  });
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, message: "JSON inválido." },
      { status: 400 }
    );
  }

  const parsed = entrySessionBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message:
          parsed.error.issues[0]?.message ||
          "Dados da abertura de entrada inválidos.",
      },
      { status: 400 }
    );
  }

  const { motoristaNome, placaVeiculo, auxiliaresIds, nfs } = parsed.data;
  const { ctx, admin } = guard;

  // Revalidar Módulo 11 de cada chave no servidor
  for (const nf of nfs) {
    const check = validarChaveNFe(nf.chaveAcesso);
    if (!check.valid) {
      return NextResponse.json(
        { ok: false, message: `NF ${nf.numeroNf}: ${check.error}` },
        { status: 400 }
      );
    }
  }

  // Verificar chaves duplicadas no banco (cross-RLS com admin client)
  const keys = nfs.map((n) => n.chaveAcesso);
  const { data: existingNfs, error: dupCheckErr } = await admin
    .from("notas_fiscais")
    .select("numero_nf, chave_acesso, status")
    .in("chave_acesso", keys);

  if (dupCheckErr) {
    return NextResponse.json(
      { ok: false, message: dupCheckErr.message },
      { status: 500 }
    );
  }

  if (existingNfs && existingNfs.length > 0) {
    const first = existingNfs[0] as {
      numero_nf: string;
      chave_acesso: string;
      status: string;
    };
    return NextResponse.json(
      {
        ok: false,
        message: `NF ${first.numero_nf} (chave ${first.chave_acesso.slice(-8)}) já está cadastrada no sistema com status ${first.status}.`,
      },
      { status: 409 }
    );
  }

  const now = new Date().toISOString();
  const codigoSessao = `ENT-${now.slice(0, 10).replace(/-/g, "")}-${Math.random()
    .toString(36)
    .slice(2, 6)
    .toUpperCase()}`;

  const { data: sessao, error: sesErr } = await ctx.supabase
    .from("sessoes_conferencia")
    .insert({
      codigo_sessao: codigoSessao,
      tipo_operacao: "ENTRADA",
      motorista_nome: motoristaNome,
      placa_veiculo: placaVeiculo,
      conferente_principal_id: ctx.currentUser.id,
      conferente_principal_nome: ctx.currentUser.nome,
      conferente_principal_codigo: ctx.currentUser.codigoPessoal || "ADM",
      status: "EM_CONFERENCIA",
      data_hora_abertura: now,
      data_hora_inicio: now,
      ativo: true,
    })
    .select("id")
    .single();

  if (sesErr || !sessao) {
    return NextResponse.json(
      {
        ok: false,
        message: sesErr?.message || "Erro ao criar sessão de entrada.",
      },
      { status: 400 }
    );
  }

  // Vincular auxiliares ativos se selecionados
  const uniqueAuxIds = Array.from(
    new Set(auxiliaresIds.filter((id) => id !== ctx.currentUser.id))
  );
  if (uniqueAuxIds.length > 0) {
    const { data: auxUsers } = await admin
      .from("usuarios")
      .select("id, nome, codigo_pessoal")
      .in("id", uniqueAuxIds)
      .eq("ativo", true);

    if (auxUsers && auxUsers.length > 0) {
      await ctx.supabase.from("sessoes_auxiliares").insert(
        auxUsers.map((u) => ({
          sessao_id: sessao.id,
          usuario_id: u.id,
          nome_snapshot: u.nome,
          codigo_pessoal_snapshot: u.codigo_pessoal || "ADM",
          adicionado_por: ctx.currentUser.id,
          ativo: true,
        }))
      );
    }
  }

  // Inserir NFs e seus volumes
  for (const nf of nfs) {
    const { data: createdNf, error: nfErr } = await ctx.supabase
      .from("notas_fiscais")
      .insert({
        chave_acesso: nf.chaveAcesso,
        numero_nf: nf.numeroNf,
        serie: nf.serie,
        uf_emitente: nf.ufEmitente.toUpperCase().slice(0, 2),
        aamm_emissao: nf.aammEmissao,
        emitente_razao_social: nf.emitenteRazaoSocial,
        emitente_nome_fantasia: nf.emitenteNomeFantasia ?? null,
        emitente_cnpj: nf.emitenteCnpj,
        destinatario_nome: nf.destinatarioNome,
        destinatario_documento: nf.destinatarioDocumento,
        destinatario_cidade: nf.destinatarioCidade,
        destinatario_uf: nf.destinatarioUf.toUpperCase().slice(0, 2),
        origem_dados: nf.origemDados,
        sessao_entrada_id: sessao.id,
        quantidade_volumes_esperada: nf.quantidadeVolumesEsperada,
        quantidade_volumes_conferida_entrada: 0,
        quantidade_volumes_conferida_saida: 0,
        status: "EM_CONFERENCIA",
        ativo: true,
      })
      .select("id")
      .single();

    if (nfErr || !createdNf) {
      return NextResponse.json(
        {
          ok: false,
          message:
            nfErr?.message || `Falha ao registrar NF ${nf.numeroNf} na sessão.`,
        },
        { status: 400 }
      );
    }

    const volumeRows = nf.codigosVolumes.map((barcode, idx) => ({
      nota_fiscal_id: createdNf.id,
      numero_sequencial: idx + 1,
      codigo_barras: barcode.toUpperCase(),
      descricao_etiqueta: `Volume ${idx + 1}/${nf.quantidadeVolumesEsperada} — NF ${nf.numeroNf}`,
      ativo: true,
    }));

    const { error: volErr } = await ctx.supabase
      .from("volumes")
      .insert(volumeRows);

    if (volErr) {
      return NextResponse.json(
        {
          ok: false,
          message:
            volErr.code === "23505"
              ? `Código de etiqueta duplicado ao cadastrar NF ${nf.numeroNf}.`
              : volErr.message,
        },
        { status: 400 }
      );
    }
  }

  await writeServerAuditLog(admin, ctx.currentUser, {
    categoria: "OPERACAO",
    acao: "CONFERENCIA_ENTRADA_INICIADA",
    tabelaAfetada: "sessoes_conferencia",
    registroId: sessao.id,
    detalhes: `Sessão ${codigoSessao} iniciada (Placa ${placaVeiculo}, Motorista ${motoristaNome}, ${nfs.length} NF(s)).`,
    dadosNovos: {
      codigoSessao,
      placa: placaVeiculo,
      nfs: nfs.map((n) => n.numeroNf),
    },
  });

  return NextResponse.json(
    { ok: true, sessionId: sessao.id },
    { status: 201 }
  );
}
