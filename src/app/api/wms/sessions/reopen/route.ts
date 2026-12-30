import { NextResponse } from "next/server";
import { hasAnyAdminPermission, hasPermission } from "@/lib/security/permissions";
import { reopenSessionSchema } from "@/lib/security/validation";
import { ensureSupabaseApiContext } from "@/lib/supabase/api-helpers";

export async function POST(request: Request) {
  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-reopen",
    rateLimitMax: 30,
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

  const parsed = reopenSessionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message: parsed.error.issues[0]?.message || "Sessão inválida.",
      },
      { status: 400 }
    );
  }

  const { ctx } = guard;
  if (
    !hasPermission(ctx.currentUser, "conferenciaEntrada") &&
    !hasAnyAdminPermission(ctx.currentUser)
  ) {
    return NextResponse.json(
      {
        ok: false,
        message: "Sem permissão para reabrir conferência de entrada.",
      },
      { status: 403 }
    );
  }

  const { data, error } = await ctx.supabase.rpc("reabrir_sessao_entrada", {
    p_sessao_id: parsed.data.sessaoId,
  });

  if (error) {
    return NextResponse.json(
      { ok: false, message: error.message },
      { status: 400 }
    );
  }

  const rpc = (data ?? {}) as {
    ok?: boolean;
    message?: string;
    reaberta_count?: number;
  };
  if (!rpc.ok) {
    return NextResponse.json(
      {
        ok: false,
        message: rpc.message || "Não foi possível reabrir a conferência.",
      },
      { status: 400 }
    );
  }

  return NextResponse.json({
    ok: true,
    reabertaCount: rpc.reaberta_count ?? 1,
  });
}
