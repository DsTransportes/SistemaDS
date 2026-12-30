import { NextResponse } from "next/server";
import { z } from "zod";
import { normalizeDriverNamePostel } from "@/lib/postel";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { createUserSchema } from "@/lib/security/validation";
import {
  ensureSupabaseApiContext,
  writeServerAuditLog,
} from "@/lib/supabase/api-helpers";
import { mapUsuarioRow } from "@/lib/supabase/mappers";
import {
  createWmsAdminClient,
  createWmsServerClient,
  getAuthorizedAdminEmails,
} from "@/lib/supabase/server";

const patchUserSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update"),
    userId: z.string().uuid("Usuário inválido."),
    nome: z
      .string()
      .transform((v) => normalizeDriverNamePostel(v))
      .pipe(z.string().min(2, "Nome obrigatório.").max(120)),
    perfil: z.enum(["ADMIN", "AUTORIZADO_GESTAO", "CONFERENTE"]),
  }),
  z.object({
    action: z.literal("resetPassword"),
    userId: z.string().uuid("Usuário inválido."),
    novaSenha: z
      .string()
      .min(6, "A nova senha deve ter no mínimo 6 caracteres."),
  }),
  z.object({
    action: z.literal("toggleActive"),
    userId: z.string().uuid("Usuário inválido."),
  }),
]);

export async function POST(request: Request) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = checkRateLimit(`wms-users:${ip}`, 30);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: "Limite de requisições excedido." },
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

  const parsed = createUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message: parsed.error.issues[0]?.message || "Dados de usuário inválidos.",
      },
      { status: 400 }
    );
  }

  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE !== "supabase") {
    return NextResponse.json({
      ok: true,
      mode: "prototype",
      validatedPayload: {
        nome: parsed.data.nome,
        email: parsed.data.email,
        perfil: parsed.data.perfil,
      },
    });
  }

  const supabase = await createWmsServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { ok: false, message: "Não autenticado." },
      { status: 401 }
    );
  }

  const { data: actor } = await supabase
    .from("usuarios")
    .select("id, perfil, ativo, email")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  const allowedEmails = getAuthorizedAdminEmails();
  const isAuthorized =
    Boolean(actor?.ativo) &&
    (actor?.perfil === "ADMIN" ||
      actor?.perfil === "AUTORIZADO_GESTAO" ||
      allowedEmails.includes((actor?.email || "").toLowerCase()));

  if (!isAuthorized) {
    return NextResponse.json(
      { ok: false, message: "Acesso negado: perfil administrativo exigido." },
      { status: 403 }
    );
  }

  const adminClient = createWmsAdminClient();
  const { data: createdAuth, error: authError } =
    await adminClient.auth.admin.createUser({
      email: parsed.data.email,
      password: parsed.data.senhaInicial,
      email_confirm: true,
      app_metadata: { perfil: parsed.data.perfil },
    });

  if (authError || !createdAuth.user) {
    return NextResponse.json(
      { ok: false, message: authError?.message || "Erro ao criar usuário Auth." },
      { status: 400 }
    );
  }

  // Usar supabase do admin logado para que trg_usuarios_audit grave o ator real (auth.uid)
  const { data: createdWms, error: wmsError } = await supabase
    .from("usuarios")
    .insert({
      auth_user_id: createdAuth.user.id,
      nome: parsed.data.nome,
      email: parsed.data.email,
      perfil: parsed.data.perfil,
      criado_por: actor?.id,
    })
    .select("*")
    .single();

  if (wmsError || !createdWms) {
    await adminClient.auth.admin.deleteUser(createdAuth.user.id);
    return NextResponse.json(
      { ok: false, message: wmsError?.message || "Erro ao salvar perfil." },
      { status: 400 }
    );
  }

  const usuario = mapUsuarioRow(createdWms as Record<string, unknown>);
  return NextResponse.json(
    { ok: true, codigoPessoal: usuario.codigoPessoal, usuario },
    { status: 201 }
  );
}

export async function PATCH(request: Request) {
  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-users-patch",
    rateLimitMax: 40,
    requireAdmin: true,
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

  const parsed = patchUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message:
          parsed.error.issues[0]?.message ||
          "Dados inválidos para atualizar usuário.",
      },
      { status: 400 }
    );
  }

  const { ctx, admin } = guard;
  const payload = parsed.data;

  const { data: target, error: targetErr } = await ctx.supabase
    .from("usuarios")
    .select("id, auth_user_id, nome, email, perfil, codigo_pessoal, ativo")
    .eq("id", payload.userId)
    .maybeSingle();

  if (targetErr || !target) {
    return NextResponse.json(
      { ok: false, message: "Usuário não encontrado." },
      { status: 404 }
    );
  }

  if (payload.action === "update") {
    const { error: updErr } = await ctx.supabase
      .from("usuarios")
      .update({
        nome: payload.nome,
        perfil: payload.perfil,
        atualizado_em: new Date().toISOString(),
      })
      .eq("id", payload.userId);

    if (updErr) {
      return NextResponse.json(
        { ok: false, message: updErr.message },
        { status: 400 }
      );
    }

    if (target.auth_user_id) {
      await admin.auth.admin.updateUserById(String(target.auth_user_id), {
        app_metadata: { perfil: payload.perfil },
      });
    }

    return NextResponse.json({ ok: true });
  }

  if (payload.action === "resetPassword") {
    if (!target.auth_user_id) {
      return NextResponse.json(
        { ok: false, message: "Usuário sem vínculo Auth para redefinir senha." },
        { status: 400 }
      );
    }

    const { error: resetErr } = await admin.auth.admin.updateUserById(
      String(target.auth_user_id),
      { password: payload.novaSenha }
    );

    if (resetErr) {
      return NextResponse.json(
        { ok: false, message: resetErr.message },
        { status: 400 }
      );
    }

    await writeServerAuditLog(admin, ctx.currentUser, {
      categoria: "USUARIOS",
      acao: "SENHA_RESETADA",
      tabelaAfetada: "usuarios",
      registroId: String(target.id),
      detalhes: `Senha de acesso redefinida pelo escritório para ${target.nome} (${target.codigo_pessoal}).`,
    });

    return NextResponse.json({ ok: true });
  }

  // action === "toggleActive" (Soft Delete obrigatório)
  if (payload.userId === ctx.currentUser.id) {
    return NextResponse.json(
      { ok: false, message: "Você não pode inativar sua própria conta." },
      { status: 400 }
    );
  }

  const nextActive = !Boolean(target.ativo);
  const now = new Date().toISOString();

  const { error: toggleErr } = await ctx.supabase
    .from("usuarios")
    .update({
      ativo: nextActive,
      inativado_em: nextActive ? null : now,
      inativado_por: nextActive ? null : ctx.currentUser.id,
      atualizado_em: now,
    })
    .eq("id", payload.userId);

  if (toggleErr) {
    return NextResponse.json(
      { ok: false, message: toggleErr.message },
      { status: 400 }
    );
  }

  if (target.auth_user_id) {
    await admin.auth.admin.updateUserById(String(target.auth_user_id), {
      ban_duration: nextActive ? "none" : "876000h",
    });
  }

  return NextResponse.json({ ok: true, ativo: nextActive });
}
