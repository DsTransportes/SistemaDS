import { NextResponse } from "next/server";
import { z } from "zod";
import { normalizeDriverNamePostel } from "@/lib/postel";
import {
  canCreateAnyUsers,
  canManageUserTarget,
  getMasterAdminEmail,
  isMasterAdminEmail,
  isMasterAdminUser,
  mapClientPermissionsToDb,
  sanitizePermissionsForActor,
} from "@/lib/security/permissions";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  createUserSchema,
  permissoesUsuarioSchema,
} from "@/lib/security/validation";
import {
  ensureSupabaseApiContext,
  writeServerAuditLog,
} from "@/lib/supabase/api-helpers";
import { mapUsuarioRow } from "@/lib/supabase/mappers";
import { fetchScopedSupabaseContext } from "@/lib/supabase/queries";
import { createWmsAdminClient } from "@/lib/supabase/server";

const patchUserSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update"),
    userId: z.string().uuid("Usuário inválido."),
    nome: z
      .string()
      .transform((v) => normalizeDriverNamePostel(v))
      .pipe(z.string().min(2, "Nome obrigatório.").max(120)),
    perfil: z.enum(["ADMIN", "AUTORIZADO_GESTAO", "CONFERENTE"]),
    permissoes: permissoesUsuarioSchema,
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
  z.object({
    action: z.literal("deleteDeactivated"),
    userId: z.string().uuid("Usuário inválido."),
  }),
  z.object({
    action: z.literal("purgeDeactivated"),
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

  const ctx = await fetchScopedSupabaseContext();
  if (!ctx.ok) {
    return NextResponse.json(
      { ok: false, message: ctx.message },
      { status: ctx.status }
    );
  }

  const actor = ctx.currentUser;
  const masterEmail = getMasterAdminEmail();

  if (!canCreateAnyUsers(actor)) {
    return NextResponse.json(
      {
        ok: false,
        message: `Acesso negado: somente ${masterEmail} (ou gerente autorizado por ele) pode criar novos acessos.`,
      },
      { status: 403 }
    );
  }

  const actorIsMaster = isMasterAdminUser(actor);
  if (!actorIsMaster && parsed.data.perfil !== "CONFERENTE") {
    return NextResponse.json(
      {
        ok: false,
        message: `Somente o administrador master (${masterEmail}) pode criar perfis de Gerente ou ADM.`,
      },
      { status: 403 }
    );
  }

  const targetIsMaster = isMasterAdminEmail(parsed.data.email);
  const targetPerfil = targetIsMaster ? "ADMIN" : parsed.data.perfil;
  const permissoes = sanitizePermissionsForActor(
    actor,
    targetPerfil,
    parsed.data.permissoes
  );

  const adminClient = createWmsAdminClient();
  const { data: createdAuth, error: authError } =
    await adminClient.auth.admin.createUser({
      email: parsed.data.email,
      password: parsed.data.senhaInicial,
      email_confirm: true,
      app_metadata: { perfil: targetPerfil },
    });

  if (authError || !createdAuth.user) {
    return NextResponse.json(
      { ok: false, message: authError?.message || "Erro ao criar usuário Auth." },
      { status: 400 }
    );
  }

  const { data: createdWms, error: wmsError } = await ctx.supabase
    .from("usuarios")
    .insert({
      auth_user_id: createdAuth.user.id,
      nome: parsed.data.nome,
      email: parsed.data.email,
      perfil: targetPerfil,
      is_master_admin: targetIsMaster,
      permissoes: mapClientPermissionsToDb(permissoes),
      criado_por: actor.id,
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
    requiredPermission: "criarAcessosConferente",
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
  const masterEmail = getMasterAdminEmail();

  if (payload.action === "purgeDeactivated") {
    const { data: candidates, error: listErr } = await admin
      .from("usuarios")
      .select("*")
      .eq("ativo", false)
      .eq("excluido", false)
      .eq("is_master_admin", false);

    if (listErr) {
      return NextResponse.json(
        { ok: false, message: listErr.message },
        { status: 400 }
      );
    }

    const eligible = (candidates ?? []).filter((row) => {
      const mapped = mapUsuarioRow(row as Record<string, unknown>);
      return (
        mapped.id !== ctx.currentUser.id &&
        !isMasterAdminEmail(mapped.email) &&
        canManageUserTarget(ctx.currentUser, mapped)
      );
    });

    if (eligible.length === 0) {
      return NextResponse.json(
        {
          ok: false,
          message: "Nenhum acesso desativado elegível para exclusão.",
        },
        { status: 400 }
      );
    }

    const now = new Date().toISOString();
    let purged = 0;

    for (const row of eligible) {
      const authUid = row.auth_user_id ? String(row.auth_user_id) : null;
      const { error: updErr } = await ctx.supabase
        .from("usuarios")
        .update({
          auth_user_id: null,
          ativo: false,
          excluido: true,
          excluido_em: now,
          excluido_por: ctx.currentUser.id,
          atualizado_em: now,
        })
        .eq("id", row.id);

      if (updErr) {
        return NextResponse.json(
          { ok: false, message: updErr.message },
          { status: 400 }
        );
      }

      if (authUid) {
        await admin.auth.admin.deleteUser(authUid);
      }
      purged += 1;
    }

    return NextResponse.json({ ok: true, count: purged });
  }

  const { data: targetRow, error: targetErr } = await admin
    .from("usuarios")
    .select("*")
    .eq("id", payload.userId)
    .maybeSingle();

  if (targetErr || !targetRow) {
    return NextResponse.json(
      { ok: false, message: "Usuário não encontrado." },
      { status: 404 }
    );
  }

  const target = mapUsuarioRow(targetRow as Record<string, unknown>);
  if (!canManageUserTarget(ctx.currentUser, target)) {
    return NextResponse.json(
      {
        ok: false,
        message: `Sem permissão: apenas ${masterEmail} gerencia contas administrativas/gerentes.`,
      },
      { status: 403 }
    );
  }

  const actorIsMaster = isMasterAdminUser(ctx.currentUser);
  const authUserId = targetRow.auth_user_id
    ? String(targetRow.auth_user_id)
    : null;

  if (payload.action === "update") {
    if (!actorIsMaster && payload.perfil !== "CONFERENTE") {
      return NextResponse.json(
        {
          ok: false,
          message: `Somente ${masterEmail} pode atribuir perfil de Gerente ou ADM.`,
        },
        { status: 403 }
      );
    }

    const finalPerfil = target.isMasterAdmin ? "ADMIN" : payload.perfil;
    const finalPerms = sanitizePermissionsForActor(
      ctx.currentUser,
      finalPerfil,
      payload.permissoes ?? target.permissoes
    );

    const { error: updErr } = await ctx.supabase
      .from("usuarios")
      .update({
        nome: payload.nome,
        perfil: finalPerfil,
        permissoes: mapClientPermissionsToDb(finalPerms),
        atualizado_em: new Date().toISOString(),
      })
      .eq("id", payload.userId);

    if (updErr) {
      return NextResponse.json(
        { ok: false, message: updErr.message },
        { status: 400 }
      );
    }

    if (authUserId) {
      await admin.auth.admin.updateUserById(authUserId, {
        app_metadata: { perfil: finalPerfil },
      });
    }

    return NextResponse.json({ ok: true });
  }

  if (payload.action === "resetPassword") {
    if (!authUserId) {
      return NextResponse.json(
        { ok: false, message: "Usuário sem vínculo Auth para redefinir senha." },
        { status: 400 }
      );
    }

    const { error: resetErr } = await admin.auth.admin.updateUserById(
      authUserId,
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
      registroId: target.id,
      detalhes: `Senha de acesso redefinida por ${ctx.currentUser.nome} para ${target.nome} (${target.codigoPessoal}).`,
    });

    return NextResponse.json({ ok: true });
  }

  if (payload.action === "deleteDeactivated") {
    if (payload.userId === ctx.currentUser.id) {
      return NextResponse.json(
        { ok: false, message: "Você não pode excluir seu próprio usuário." },
        { status: 400 }
      );
    }
    if (target.isMasterAdmin || isMasterAdminEmail(target.email)) {
      return NextResponse.json(
        {
          ok: false,
          message: `O administrador master (${masterEmail}) nunca pode ser excluído.`,
        },
        { status: 403 }
      );
    }
    if (target.ativo) {
      return NextResponse.json(
        {
          ok: false,
          message: "Desative o acesso antes de excluí-lo da lista.",
        },
        { status: 400 }
      );
    }
    if (target.excluido) {
      return NextResponse.json(
        { ok: false, message: "Este acesso já foi removido da lista." },
        { status: 400 }
      );
    }

    const now = new Date().toISOString();
    const { error: delErr } = await ctx.supabase
      .from("usuarios")
      .update({
        auth_user_id: null,
        ativo: false,
        excluido: true,
        excluido_em: now,
        excluido_por: ctx.currentUser.id,
        atualizado_em: now,
      })
      .eq("id", payload.userId);

    if (delErr) {
      return NextResponse.json(
        { ok: false, message: delErr.message },
        { status: 400 }
      );
    }

    if (authUserId) {
      await admin.auth.admin.deleteUser(authUserId);
    }

    return NextResponse.json({ ok: true });
  }

  // action === "toggleActive" (Soft Delete obrigatório)
  if (payload.userId === ctx.currentUser.id) {
    return NextResponse.json(
      { ok: false, message: "Você não pode inativar sua própria conta." },
      { status: 400 }
    );
  }

  if (target.isMasterAdmin || isMasterAdminEmail(target.email)) {
    return NextResponse.json(
      {
        ok: false,
        message: `O administrador master (${masterEmail}) nunca pode ser inativado.`,
      },
      { status: 403 }
    );
  }

  const nextActive = !target.ativo;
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

  if (authUserId) {
    await admin.auth.admin.updateUserById(authUserId, {
      ban_duration: nextActive ? "none" : "876000h",
    });
  }

  return NextResponse.json({ ok: true, ativo: nextActive });
}
