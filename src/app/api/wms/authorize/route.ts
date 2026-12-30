import { NextResponse } from "next/server";
import { z } from "zod";
import {
  ensureSupabaseApiContext,
  writeServerAuditLog,
} from "@/lib/supabase/api-helpers";

const authorizeBodySchema = z.object({
  notaFiscalIds: z
    .array(z.string().uuid())
    .min(1, "Selecione ao menos uma NF para autorizar envio."),
});

export async function POST(request: Request) {
  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-authorize",
    rateLimitMax: 40,
    requireAdmin: true,
    requiredPermission: "estoqueAutorizarEnvio",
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

  const parsed = authorizeBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message:
          parsed.error.issues[0]?.message ||
          "NFs inválidas para autorização de envio.",
      },
      { status: 400 }
    );
  }

  const { ctx, admin } = guard;
  const { data: eligible, error: selErr } = await ctx.supabase
    .from("notas_fiscais")
    .select("id, numero_nf, status")
    .in("id", parsed.data.notaFiscalIds)
    .eq("ativo", true)
    .in("status", ["ARMAZENADA", "CONFERIDA"]);

  if (selErr) {
    return NextResponse.json(
      { ok: false, message: selErr.message },
      { status: 500 }
    );
  }

  if (!eligible || eligible.length === 0) {
    return NextResponse.json(
      {
        ok: false,
        message: "Nenhuma NF elegível selecionada para autorização.",
      },
      { status: 400 }
    );
  }

  const eligibleIds = eligible.map((e) => String(e.id));
  const now = new Date().toISOString();

  const { error: updErr } = await ctx.supabase
    .from("notas_fiscais")
    .update({
      status: "AUTORIZADA_PARA_ENVIO",
      autorizada_envio_por: ctx.currentUser.id,
      autorizada_envio_em: now,
    })
    .in("id", eligibleIds);

  if (updErr) {
    return NextResponse.json(
      { ok: false, message: updErr.message },
      { status: 400 }
    );
  }

  await writeServerAuditLog(admin, ctx.currentUser, {
    categoria: "OPERACAO",
    acao: "ENVIO_AUTORIZADO",
    tabelaAfetada: "notas_fiscais",
    detalhes: `${eligible.length} NF(s) autorizada(s) para envio: ${eligible.map((e) => e.numero_nf).join(", ")}.`,
  });

  return NextResponse.json({ ok: true, count: eligible.length });
}
