import { NextResponse } from "next/server";
import { getNfeServerIntegrationStatus } from "@/lib/nfe/nf-data-provider";
import { maskCnpj } from "@/lib/security/masking";
import { getUserRole } from "@/lib/security/permissions";
import { empresaConfigSchema } from "@/lib/security/validation";
import {
  ensureSupabaseApiContext,
  writeServerAuditLog,
} from "@/lib/supabase/api-helpers";
import { mapEmpresaConfigRow } from "@/lib/supabase/mappers";

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const LOGO_BUCKET = "ds-transportes-wms-logos";

export async function GET(request: Request) {
  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-company-read",
    rateLimitMax: 60,
  });
  if (!guard.ok) return guard.response;

  const { data, error } = await guard.ctx.supabase
    .from("empresa_config")
    .select("*")
    .limit(1)
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { ok: false, message: error.message },
      { status: 500 }
    );
  }

  const mappedConfig = mapEmpresaConfigRow(
    (data ?? null) as Record<string, unknown> | null
  );
  const role = getUserRole(guard.ctx.currentUser);
  const safeConfig =
    role === "CONFERENTE"
      ? {
          ...mappedConfig,
          cnpj: mappedConfig.cnpj ? maskCnpj(mappedConfig.cnpj) : "",
          telefone: "",
          email: "",
        }
      : mappedConfig;

  return NextResponse.json({
    ok: true,
    empresaConfig: safeConfig,
    nfeIntegrationStatus: role === "CONFERENTE" ? undefined : getNfeServerIntegrationStatus(),
  });
}

export async function POST(request: Request) {
  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-company-write",
    rateLimitMax: 30,
    requireAdm: true,
  });
  if (!guard.ok) return guard.response;

  const { ctx, admin, ip } = guard;

  const contentType = request.headers.get("content-type") || "";
  let rawFields: {
    nomeEmpresa?: unknown;
    cnpj?: unknown;
    enderecoCompleto?: unknown;
    telefoneContato?: unknown;
    emailInstitucional?: unknown;
  } = {};
  let logoFile: File | null = null;
  let removeLogo = false;

  if (contentType.includes("multipart/form-data")) {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json(
        { ok: false, message: "Dados de formulário inválidos." },
        { status: 400 }
      );
    }
    rawFields = {
      nomeEmpresa: formData.get("nomeEmpresa") ?? "",
      cnpj: formData.get("cnpj") ?? "",
      enderecoCompleto: formData.get("enderecoCompleto") ?? "",
      telefoneContato: formData.get("telefoneContato") ?? "",
      emailInstitucional: formData.get("emailInstitucional") ?? "",
    };
    const maybeFile = formData.get("logo");
    if (maybeFile instanceof File && maybeFile.size > 0) {
      logoFile = maybeFile;
    }
    removeLogo = String(formData.get("removeLogo") ?? "") === "true";
  } else {
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { ok: false, message: "JSON inválido." },
        { status: 400 }
      );
    }
    rawFields = {
      nomeEmpresa: body.nomeEmpresa ?? "",
      cnpj: body.cnpj ?? "",
      enderecoCompleto: body.enderecoCompleto ?? "",
      telefoneContato: body.telefoneContato ?? "",
      emailInstitucional: body.emailInstitucional ?? "",
    };
    removeLogo = Boolean(body.removeLogo);
  }

  const parsed = empresaConfigSchema.safeParse(rawFields);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message:
          parsed.error.issues[0]?.message || "Dados da empresa inválidos.",
      },
      { status: 400 }
    );
  }

  const { data: existingRow } = await ctx.supabase
    .from("empresa_config")
    .select("*")
    .limit(1)
    .maybeSingle();

  let nextLogoUrl: string | null = existingRow?.logo_url
    ? String(existingRow.logo_url)
    : null;
  let nextLogoPath: string | null = existingRow?.logo_storage_path
    ? String(existingRow.logo_storage_path)
    : null;

  if (removeLogo) {
    if (nextLogoPath) {
      await admin.storage.from(LOGO_BUCKET).remove([nextLogoPath]);
    }
    nextLogoUrl = null;
    nextLogoPath = null;
  }

  if (logoFile) {
    if (!ALLOWED_MIME_TYPES.has(logoFile.type)) {
      return NextResponse.json(
        {
          ok: false,
          message: "Formato de logo inválido. Envie PNG, JPG ou WebP.",
        },
        { status: 400 }
      );
    }
    if (logoFile.size > MAX_LOGO_BYTES) {
      return NextResponse.json(
        {
          ok: false,
          message: "A logo deve ter no máximo 2 MB.",
        },
        { status: 400 }
      );
    }

    const ext =
      logoFile.type === "image/png"
        ? "png"
        : logoFile.type === "image/webp"
        ? "webp"
        : "jpg";
    const filePath = `company/logo-${Date.now()}.${ext}`;
    const bytes = Buffer.from(await logoFile.arrayBuffer());

    const { error: uploadErr } = await admin.storage
      .from(LOGO_BUCKET)
      .upload(filePath, bytes, {
        contentType: logoFile.type,
        upsert: true,
        cacheControl: "3600",
      });

    if (uploadErr) {
      return NextResponse.json(
        {
          ok: false,
          message: `Falha ao enviar logo para o Storage: ${uploadErr.message}`,
        },
        { status: 500 }
      );
    }

    if (nextLogoPath && nextLogoPath !== filePath) {
      await admin.storage.from(LOGO_BUCKET).remove([nextLogoPath]);
    }

    const { data: pubData } = admin.storage
      .from(LOGO_BUCKET)
      .getPublicUrl(filePath);
    nextLogoUrl = pubData.publicUrl;
    nextLogoPath = filePath;
  }

  const payload = {
    nome_empresa: parsed.data.nomeEmpresa,
    cnpj: parsed.data.cnpj,
    endereco_completo: parsed.data.enderecoCompleto,
    telefone_contato: parsed.data.telefoneContato,
    email_institucional: parsed.data.emailInstitucional,
    logo_url: nextLogoUrl,
    logo_storage_path: nextLogoPath,
    atualizado_por: ctx.currentUser.id,
    atualizado_por_nome: ctx.currentUser.nome,
  };

  if (existingRow?.id) {
    const { data: updated, error: updErr } = await ctx.supabase
      .from("empresa_config")
      .update(payload)
      .eq("id", existingRow.id)
      .select("*")
      .single();

    if (updErr) {
      return NextResponse.json(
        { ok: false, message: updErr.message },
        { status: 400 }
      );
    }

    await writeServerAuditLog(admin, ctx.currentUser, {
      categoria: "OPERACAO",
      acao: "EMPRESA_CONFIG_ALTERADA",
      tabelaAfetada: "empresa_config",
      registroId: String(updated.id),
      detalhes: `Dados institucionais da empresa (${parsed.data.nomeEmpresa}) atualizados por ${ctx.currentUser.nome}.`,
      ipOrigem: ip,
    });

    return NextResponse.json({
      ok: true,
      empresaConfig: mapEmpresaConfigRow(updated as Record<string, unknown>),
    });
  }

  const { data: inserted, error: insErr } = await ctx.supabase
    .from("empresa_config")
    .insert({ singleton_key: true, ...payload })
    .select("*")
    .single();

  if (insErr) {
    return NextResponse.json(
      { ok: false, message: insErr.message },
      { status: 400 }
    );
  }

  await writeServerAuditLog(admin, ctx.currentUser, {
    categoria: "OPERACAO",
    acao: "EMPRESA_CONFIG_ALTERADA",
    tabelaAfetada: "empresa_config",
    registroId: String(inserted.id),
    detalhes: `Dados institucionais da empresa (${parsed.data.nomeEmpresa}) configurados por ${ctx.currentUser.nome}.`,
    ipOrigem: ip,
  });

  return NextResponse.json({
    ok: true,
    empresaConfig: mapEmpresaConfigRow(inserted as Record<string, unknown>),
  });
}
