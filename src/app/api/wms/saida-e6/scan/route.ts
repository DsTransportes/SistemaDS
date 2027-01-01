import { NextResponse } from "next/server";
import { z } from "zod";
import { sanitizeBarcodeOrKeyPostel } from "@/lib/postel";
import {
  hasPermission,
  isMasterAdminUser,
} from "@/lib/security/permissions";
import { ensureSupabaseApiContext } from "@/lib/supabase/api-helpers";

const scanE6Schema = z.object({
  codigoItem: z.string().trim().min(1, "Código do item é obrigatório."),
  rotaId: z.string().uuid().optional().nullable(),
  cidadeUf: z.string().trim().optional().nullable(),
  motoristaId: z.string().uuid().optional().nullable(),
  conferenteId: z.string().uuid().optional().nullable(),
  cargaVeiculo: z.string().trim().max(80).optional().nullable(),
});

export async function POST(request: Request) {
  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-e6-scan",
    rateLimitMax: 240,
  });
  if (!guard.ok) return guard.response;

  const { ctx } = guard;
  const canOperateE6 =
    isMasterAdminUser(ctx.currentUser) ||
    ctx.currentUser.perfil === "ADMIN" ||
    hasPermission(ctx.currentUser, "conferenciaSaida") ||
    hasPermission(ctx.currentUser, "estoqueAutorizarEnvio");

  if (!canOperateE6) {
    return NextResponse.json(
      { ok: false, message: "Sem permissão para bipagem de saída Etapa E6." },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, message: "JSON inválido." },
      { status: 400 }
    );
  }

  const parsed = scanE6Schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message: parsed.error.issues[0]?.message || "Código inválido.",
      },
      { status: 400 }
    );
  }

  const cleanCode = sanitizeBarcodeOrKeyPostel(parsed.data.codigoItem).toUpperCase();
  if (!cleanCode) {
    return NextResponse.json(
      { ok: false, message: "Código do item vazio após sanitização." },
      { status: 400 }
    );
  }

  const { data, error } = await ctx.supabase.rpc("registrar_saida_e6", {
    p_codigo_item: cleanCode,
    p_rota_id: parsed.data.rotaId ?? null,
    p_cidade_uf: parsed.data.cidadeUf ?? null,
    p_motorista_id: parsed.data.motoristaId ?? null,
    p_conferente_id: parsed.data.conferenteId ?? ctx.currentUser.id,
    p_carga_veiculo: parsed.data.cargaVeiculo ?? null,
  });

  if (error) {
    return NextResponse.json(
      { ok: false, message: error.message },
      { status: 400 }
    );
  }

  return NextResponse.json({ ok: true, result: data });
}
