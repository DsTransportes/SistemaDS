if (typeof window !== "undefined") {
  throw new Error(
    "api-helpers.ts é exclusivo de código server-side (Route Handlers / Server Actions)."
  );
}

import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  hasAnyAdminPermission,
  hasPermission,
  isAdmUser,
  isEscritorioOrAdm,
  perfilToRole,
} from "@/lib/security/permissions";
import { fetchScopedSupabaseContext } from "@/lib/supabase/queries";
import { createWmsAdminClient } from "@/lib/supabase/server";
import type { CategoriaAuditoria, PermissaoKey, Usuario } from "@/types/wms";

export function extractRequestIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("x-real-ip")?.trim() || "local";
}

export async function ensureSupabaseApiContext(
  request: Request,
  options: {
    rateLimitKey: string;
    rateLimitMax: number;
    requireAdm?: boolean;
    requireAdmin?: boolean;
    requiredPermission?: PermissaoKey;
  }
) {
  const ip = extractRequestIp(request);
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

  if (options.requireAdm && !isAdmUser(ctx.currentUser)) {
    return {
      ok: false as const,
      response: NextResponse.json(
        {
          ok: false,
          message: "Acesso restrito ao perfil ADM.",
        },
        { status: 403 }
      ),
    };
  }

  if (
    options.requireAdmin &&
    !isEscritorioOrAdm(ctx.currentUser) &&
    !hasAnyAdminPermission(ctx.currentUser)
  ) {
    return {
      ok: false as const,
      response: NextResponse.json(
        {
          ok: false,
          message: "Acesso restrito ao perfil administrativo ou escritório autorizado.",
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
          message: `Permissão "${options.requiredPermission}" não concedida ao perfil atual.`,
        },
        { status: 403 }
      ),
    };
  }

  return {
    ok: true as const,
    ctx,
    ip,
    admin: createWmsAdminClient(),
  };
}

export async function writeServerAuditLog(
  admin: ReturnType<typeof createWmsAdminClient>,
  actor: Pick<Usuario, "id" | "nome" | "codigoPessoal" | "perfil" | "role" | "isMasterAdmin">,
  entry: {
    categoria: CategoriaAuditoria;
    acao: string;
    tabelaAfetada: string;
    registroId?: string | null;
    detalhes: string;
    dadosAnteriores?: Record<string, unknown> | null;
    dadosNovos?: Record<string, unknown> | null;
    ipOrigem?: string | null;
  }
) {
  const roleSnapshot = actor.role ?? perfilToRole(actor.perfil);
  const codigoSnapshot = actor.codigoPessoal || (roleSnapshot === "ADM" ? "ADM" : "OP");

  await admin.from("auditoria_logs").insert({
    categoria: entry.categoria,
    acao: entry.acao,
    tabela_afetada: entry.tabelaAfetada,
    registro_id: entry.registroId ?? null,
    ator_id: actor.id,
    ator_nome_snapshot: actor.nome,
    ator_codigo_snapshot: codigoSnapshot,
    ator_perfil_snapshot: actor.perfil,
    detalhes: entry.detalhes,
    dados_anteriores: entry.dadosAnteriores ?? null,
    dados_novos: entry.dadosNovos ?? null,
    ip_origem: entry.ipOrigem ?? null,
  });

  await admin.from("audit_logs").insert({
    ator_id: actor.id,
    acao: entry.acao,
    alvo_tipo: entry.tabelaAfetada || "sistema",
    alvo_id: entry.registroId ?? null,
    detalhes_json: {
      categoria: entry.categoria,
      detalhes: entry.detalhes,
      antes: entry.dadosAnteriores ?? null,
      depois: entry.dadosNovos ?? null,
      ator_codigo: codigoSnapshot,
      ator_role: roleSnapshot,
    },
    ip_origem: entry.ipOrigem ?? null,
  });
}
