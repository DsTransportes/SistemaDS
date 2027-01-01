import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { isAdmUser, perfilToRole } from "@/lib/security/permissions";
import { removeCargaItemSchema } from "@/lib/security/validation";
import { ensureSupabaseApiContext } from "@/lib/supabase/api-helpers";

/**
 * Remoção antifraude de item da Planilha de Conferência da Carga.
 * CONFERENTE nunca remove diretamente: exige login e senha de um usuário ADMIN ativo
 * (ou execução direta se o próprio usuário logado já for ADMIN) + motivo obrigatório.
 */
export async function POST(request: Request) {
  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-remove-carga-item",
    rateLimitMax: 20,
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

  const parsed = removeCargaItemSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message:
          parsed.error.issues[0]?.message ||
          "Parâmetros inválidos para remoção.",
      },
      { status: 400 }
    );
  }

  const { itemId, motivo, adminEmail, adminPassword } = parsed.data;
  const { ctx, admin } = guard;

  // Confirma que o solicitante ao menos enxerga o item pela RLS
  const { data: visibleItem } = await ctx.supabase
    .from("conferencia_carga_itens")
    .select("id, removido")
    .eq("id", itemId)
    .maybeSingle();

  if (!visibleItem) {
    return NextResponse.json(
      {
        ok: false,
        message: "Item não localizado ou sem permissão de visualização.",
      },
      { status: 404 }
    );
  }

  let authorizingAdminId: string | null = null;
  const isCurrentUserAdmin =
    isAdmUser(ctx.currentUser) &&
    ctx.currentUser.ativo &&
    !ctx.currentUser.excluido;

  if (isCurrentUserAdmin && !adminEmail) {
    authorizingAdminId = ctx.currentUser.id;
  } else {
    if (!adminEmail || !adminPassword) {
      return NextResponse.json(
        {
          ok: false,
          message:
            "Remoção bloqueada: informe e-mail e senha de um ADMIN ativo.",
        },
        { status: 403 }
      );
    }

    const url = process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_URL;
    const anonKey =
      process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_PUBLISHABLE_KEY;

    if (!url || !anonKey) {
      return NextResponse.json(
        { ok: false, message: "Configuração Supabase incompleta no servidor." },
        { status: 500 }
      );
    }

    // Cliente efêmero sem persistir cookies para validar credenciais ADM sem deslogar o conferente
    const ephemeralAuth = createClient(url, anonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });

    const { data: authData, error: authErr } =
      await ephemeralAuth.auth.signInWithPassword({
        email: adminEmail,
        password: adminPassword,
      });

    if (authErr || !authData.user) {
      return NextResponse.json(
        {
          ok: false,
          message: "Credenciais do usuário ADMIN inválidas ou recusadas.",
        },
        { status: 403 }
      );
    }

    const { data: admRow, error: admErr } = await admin
      .from("usuarios")
      .select("id, role, perfil, is_master_admin, ativo, excluido")
      .eq("auth_user_id", authData.user.id)
      .maybeSingle();

    const admRole = admRow
      ? admRow.is_master_admin
        ? "ADM"
        : perfilToRole(
            typeof admRow.role === "string"
              ? admRow.role
              : (admRow.perfil as "ADMIN" | "AUTORIZADO_GESTAO" | "CONFERENTE")
          )
      : null;

    if (
      admErr ||
      !admRow ||
      !admRow.ativo ||
      admRow.excluido ||
      admRole !== "ADM"
    ) {
      return NextResponse.json(
        {
          ok: false,
          message:
            "Esta conta não possui perfil ADMIN ativo para autorizar a remoção.",
        },
        { status: 403 }
      );
    }

    authorizingAdminId = String(admRow.id);
  }

  const { data: rpcRes, error: rpcErr } = await admin.rpc(
    "remover_item_conferencia_adm",
    {
      p_item_id: itemId,
      p_admin_id: authorizingAdminId,
      p_motivo: motivo,
    }
  );

  if (rpcErr) {
    return NextResponse.json(
      { ok: false, message: rpcErr.message },
      { status: 400 }
    );
  }

  const rpc = (rpcRes ?? {}) as { ok?: boolean; message?: string };
  if (!rpc.ok) {
    return NextResponse.json(
      {
        ok: false,
        message: rpc.message || "Falha ao remover item com autorização ADM.",
      },
      { status: 400 }
    );
  }

  return NextResponse.json({
    ok: true,
    message: rpc.message || "Item removido da planilha com sucesso.",
  });
}
