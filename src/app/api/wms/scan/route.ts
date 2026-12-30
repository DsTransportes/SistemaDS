import { NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { hasPermission } from "@/lib/security/permissions";
import { bipagemSchema } from "@/lib/security/validation";
import { fetchScopedSupabaseContext } from "@/lib/supabase/queries";
import { createWmsAdminClient } from "@/lib/supabase/server";
import type { ScanResult } from "@/types/wms";

const extendedScanSchema = bipagemSchema.extend({
  attachPendingNfId: z.string().uuid().optional(),
});

export async function POST(request: Request) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = checkRateLimit(`wms-scan:${ip}`, 180);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: "Muitas bipagens simultâneas deste IP." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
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

  const parsed = extendedScanSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        code: "INVALID_STATE",
        message: parsed.error.issues[0]?.message || "Dados de bipagem inválidos.",
      },
      { status: 400 }
    );
  }

  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE !== "supabase") {
    return NextResponse.json({
      ok: true,
      mode: "prototype",
      validatedPayload: parsed.data,
    });
  }

  const ctx = await fetchScopedSupabaseContext();
  if (!ctx.ok) {
    return NextResponse.json(
      { ok: false, code: "UNAUTHORIZED", message: ctx.message },
      { status: ctx.status }
    );
  }

  const { sessaoId, codigoBarras, metodoLeitura, attachPendingNfId } =
    parsed.data;
  const barcodeClean = codigoBarras.trim().toUpperCase();

  // Caso especial: associar etiqueta desconhecida a uma NF "Pendente de consulta" na sessão aberta
  if (attachPendingNfId) {
    if (!hasPermission(ctx.currentUser, "conferenciaEntrada")) {
      return NextResponse.json(
        {
          ok: false,
          code: "UNAUTHORIZED",
          message: "Usuário sem permissão para Conferência de Entrada.",
        },
        { status: 403 }
      );
    }
    const { data: sessaoRow } = await ctx.supabase
      .from("sessoes_conferencia")
      .select("id, status, tipo_operacao")
      .eq("id", sessaoId)
      .eq("ativo", true)
      .maybeSingle();

    if (
      !sessaoRow ||
      (sessaoRow.status !== "ABERTA" && sessaoRow.status !== "EM_CONFERENCIA")
    ) {
      return NextResponse.json(
        {
          ok: false,
          code: "INVALID_STATE",
          message:
            'Conferência está fechada. Clique em "Reabrir para Adicionar Produtos" para incluir itens.',
        },
        { status: 400 }
      );
    }

    const { data: nfRow, error: nfErr } = await ctx.supabase
      .from("notas_fiscais")
      .select("id, numero_nf, origem_dados, quantidade_volumes_esperada")
      .eq("id", attachPendingNfId)
      .eq("sessao_entrada_id", sessaoId)
      .maybeSingle();

    if (nfErr || !nfRow) {
      return NextResponse.json(
        {
          ok: false,
          code: "INVALID_STATE",
          message: "NF não localizada nesta sessão de entrada.",
        },
        { status: 404 }
      );
    }

    const admin = createWmsAdminClient();
    const { data: dupBarcode } = await admin
      .from("volumes")
      .select("id")
      .eq("codigo_barras", barcodeClean)
      .maybeSingle();

    if (dupBarcode) {
      return NextResponse.json(
        {
          ok: false,
          code: "DUPLICATE_SCAN",
          message: "Este código de barras já existe no sistema.",
        },
        { status: 409 }
      );
    }

    const { data: nfVolumes } = await admin
      .from("volumes")
      .select("id, numero_sequencial, conferido_entrada")
      .eq("nota_fiscal_id", attachPendingNfId)
      .eq("ativo", true)
      .order("numero_sequencial", { ascending: true });

    const unScannedFallback = (nfVolumes ?? []).find(
      (v) => !v.conferido_entrada
    );

    if (unScannedFallback && nfRow.origem_dados === "PENDENTE_CONSULTA") {
      const { error: updVolErr } = await admin
        .from("volumes")
        .update({ codigo_barras: barcodeClean })
        .eq("id", unScannedFallback.id);

      if (updVolErr) {
        return NextResponse.json(
          { ok: false, code: "INVALID_STATE", message: updVolErr.message },
          { status: 400 }
        );
      }
    } else {
      const nextExpected = Number(nfRow.quantidade_volumes_esperada ?? 0) + 1;
      const nextSeq = (nfVolumes?.length ?? 0) + 1;

      await admin
        .from("notas_fiscais")
        .update({ quantidade_volumes_esperada: nextExpected })
        .eq("id", attachPendingNfId);

      const { error: insVolErr } = await admin.from("volumes").insert({
        nota_fiscal_id: attachPendingNfId,
        numero_sequencial: nextSeq,
        codigo_barras: barcodeClean,
        descricao_etiqueta: `Volume ${nextSeq} (Captura câmera) — NF ${nfRow.numero_nf}`,
        ativo: true,
      });

      if (insVolErr) {
        return NextResponse.json(
          { ok: false, code: "INVALID_STATE", message: insVolErr.message },
          { status: 400 }
        );
      }
    }
  }

  const { data, error } = await ctx.supabase.rpc("registrar_bipagem_atomica", {
    p_sessao_id: sessaoId,
    p_codigo_barras: barcodeClean,
    p_metodo_leitura: metodoLeitura,
  });

  if (error) {
    return NextResponse.json(
      { ok: false, code: "INVALID_STATE", message: error.message },
      { status: 500 }
    );
  }

  const rpc = (data ?? {}) as {
    ok?: boolean;
    code?: string;
    message?: string;
    nf_id?: string;
    numero_nf?: string;
    volume_seq?: number;
    conferidos?: number;
    esperados?: number;
    nf_completa?: boolean;
    codigo_pessoal?: string;
  };

  if (rpc.ok) {
    const nfCompleta = Boolean(rpc.nf_completa);
    const normalized: ScanResult & {
      meta?: { nfId?: string; numeroNf?: string; conferenteCodigo?: string };
    } = {
      ok: true,
      code: "SCANNED",
      message: nfCompleta
        ? `NF ${rpc.numero_nf} 100% conferida (${rpc.conferidos}/${rpc.esperados})!`
        : `Volume ${rpc.volume_seq}/${rpc.esperados} da NF ${rpc.numero_nf} bipado.`,
      nfCompleta,
      meta: {
        nfId: rpc.nf_id,
        numeroNf: rpc.numero_nf,
        conferenteCodigo: rpc.codigo_pessoal,
      },
    };
    return NextResponse.json(normalized, { status: 200 });
  }

  const mappedCode: ScanResult["code"] =
    rpc.code === "DUPLICATE_SCAN"
      ? "DUPLICATE_SCAN"
      : rpc.code === "VOLUME_NOT_IN_SESSION"
      ? "VOLUME_NOT_IN_SESSION"
      : rpc.code === "SESSION_NOT_FOUND"
      ? "SESSION_NOT_FOUND"
      : rpc.code === "UNAUTHORIZED" || rpc.code === "FORBIDDEN"
      ? "UNAUTHORIZED"
      : "INVALID_STATE";

  const status = mappedCode === "DUPLICATE_SCAN" ? 409 : 400;
  return NextResponse.json(
    {
      ok: false,
      code: mappedCode,
      message: rpc.message || "Falha ao registrar bipagem.",
    } satisfies ScanResult,
    { status }
  );
}
