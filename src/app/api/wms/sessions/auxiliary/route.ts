import { NextResponse } from "next/server";
import { z } from "zod";
import { sanitizeBarcodeOrKeyPostel } from "@/lib/postel";
import { ensureSupabaseApiContext } from "@/lib/supabase/api-helpers";

const auxiliaryBodySchema = z.object({
  sessaoId: z.string().uuid().optional(),
  identificador: z
    .string()
    .transform((v) => sanitizeBarcodeOrKeyPostel(v).trim())
    .pipe(z.string().min(2, "Informe código pessoal ou e-mail válido.")),
});

export async function POST(request: Request) {
  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-aux",
    rateLimitMax: 40,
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

  const parsed = auxiliaryBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message: parsed.error.issues[0]?.message || "Identificador inválido.",
      },
      { status: 400 }
    );
  }

  const { ctx, admin } = guard;
  const { sessaoId, identificador } = parsed.data;

  // Pré-busca segura (sem expor listagem) para telas de abertura antes da criação da sessão
  if (!sessaoId) {
    const cleanUpper = identificador.toUpperCase();
    const cleanLower = identificador.toLowerCase();

    const { data: target } = await admin
      .from("usuarios")
      .select("id, nome, codigo_pessoal, ativo")
      .eq("excluido", false)
      .or(`codigo_pessoal.eq.${cleanUpper},email.eq.${cleanLower}`)
      .maybeSingle();

    if (!target) {
      return NextResponse.json(
        { ok: false, message: "Código pessoal ou e-mail não encontrado." },
        { status: 404 }
      );
    }
    if (!target.ativo) {
      return NextResponse.json(
        {
          ok: false,
          message: `${target.nome} (${target.codigo_pessoal}) está INATIVO e bloqueado.`,
        },
        { status: 403 }
      );
    }
    if (target.id === ctx.currentUser.id) {
      return NextResponse.json(
        {
          ok: false,
          message: "Você já é o conferente principal desta operação.",
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      ok: true,
      usuario: {
        id: String(target.id),
        nome: String(target.nome),
        codigoPessoal: String(target.codigo_pessoal ?? "ADM"),
      },
    });
  }

  const { data, error } = await ctx.supabase.rpc("vincular_auxiliar_sessao", {
    p_sessao_id: sessaoId,
    p_identificador: identificador,
  });

  if (error) {
    return NextResponse.json(
      { ok: false, message: error.message },
      { status: 500 }
    );
  }

  const payload = (data ?? {}) as {
    ok?: boolean;
    message?: string;
    usuario_id?: string;
    nome?: string;
    codigo_pessoal?: string;
  };

  if (!payload.ok) {
    return NextResponse.json(
      { ok: false, message: payload.message || "Falha ao vincular auxiliar." },
      { status: 400 }
    );
  }

  return NextResponse.json({
    ok: true,
    usuario: {
      id: payload.usuario_id,
      nome: payload.nome,
      codigoPessoal: payload.codigo_pessoal,
    },
  });
}
