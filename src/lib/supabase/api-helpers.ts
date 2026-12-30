import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  getMasterAdminEmail,
  hasAnyAdminPermission,
  hasPermission,
} from "@/lib/security/permissions";
import { fetchScopedSupabaseContext } from "@/lib/supabase/queries";
import { createWmsAdminClient } from "@/lib/supabase/server";
import type { CategoriaAuditoria, PermissaoKey, Usuario } from "@/types/wms";

export async function ensureSupabaseApiContext(
  request: Request,
  options: {
    rateLimitKey: string;
    rateLimitMax: number;
    requireAdmin?: boolean;
    requiredPermission?: PermissaoKey;
  }
) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = checkRateLimit(
    `${options.rateLimitKey}:${ip}`,
    options.rateLimitMax
  );
  if (!rl.allowed) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { ok: false, message: "Muitas requisições. Aguarde alguns segundos." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      ),
    };
  }

  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE !== "supabase") {
    return {
      ok: false as const,
      response: NextResponse.json(
        { ok: false, message: "Rota disponível apenas no modo Supabase." },
        { status: 400 }
      ),
    };
  }

  const ctx = await fetchScopedSupabaseContext();
  if (!ctx.ok) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { ok: false, message: ctx.message },
        { status: ctx.status }
      ),
    };
  }

  if (options.requireAdmin && !hasAnyAdminPermission(ctx.currentUser)) {
    return {
      ok: false as const,
      response: NextResponse.json(
        {
          ok: false,
          message: `Acesso restrito ao perfil administrativo autorizado por ${getMasterAdminEmail()}.`,
        },
        { status: 403 }
      ),
    };
  }

  if (
    options.requiredPermission &&
    !hasPermission(ctx.currentUser, options.requiredPermission)
  ) {
    return {
      ok: false as const,
      response: NextResponse.json(
        {
          ok: false,
          message: `Permissão "${options.requiredPermission}" não concedida pelo administrador master (${getMasterAdminEmail()}).`,
        },
        { status: 403 }
      ),
    };
  }

  return {
    ok: true as const,
    ctx,
    admin: createWmsAdminClient(),
  };
}

export async function writeServerAuditLog(
  admin: ReturnType<typeof createWmsAdminClient>,
  actor: Usuario,
  entry: {
    categoria: CategoriaAuditoria;
    acao: string;
    tabelaAfetada: string;
    registroId?: string | null;
    detalhes: string;
    dadosAnteriores?: Record<string, unknown> | null;
    dadosNovos?: Record<string, unknown> | null;
  }
) {
  await admin.from("auditoria_logs").insert({
    categoria: entry.categoria,
    acao: entry.acao,
    tabela_afetada: entry.tabelaAfetada,
    registro_id: entry.registroId ?? null,
    ator_id: actor.id,
    ator_nome_snapshot: actor.nome,
    ator_codigo_snapshot: actor.codigoPessoal || "ADM",
    ator_perfil_snapshot: actor.perfil,
    detalhes: entry.detalhes,
    dados_anteriores: entry.dadosAnteriores ?? null,
    dados_novos: entry.dadosNovos ?? null,
  });
}
