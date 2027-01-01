import { NextResponse } from "next/server";
import { z } from "zod";
import { maskEmail } from "@/lib/security/masking";
import { normalizeDriverNamePostel } from "@/lib/postel";
import {
  getDefaultPermissionsForRole,
  getUserRole,
  isAdmUser,
  mapClientPermissionsToDb,
  perfilToRole,
  roleToPerfil,
  sanitizePermissionsForActor,
} from "@/lib/security/permissions";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  createUserSchema,
  permissoesUsuarioSchema,
  roleUsuarioSchema,
} from "@/lib/security/validation";
import {
  ensureSupabaseApiContext,
  extractRequestIp,
  writeServerAuditLog,
} from "@/lib/supabase/api-helpers";
import { mapUsuarioRow } from "@/lib/supabase/mappers";
import { fetchScopedSupabaseContext } from "@/lib/supabase/queries";
import { createWmsAdminClient } from "@/lib/supabase/server";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
};

const patchUserSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update"),
    userId: z.string().uuid("Usuário inválido."),
    nome: z
      .string()
      .transform((v) => normalizeDriverNamePostel(v))
      .pipe(z.string().min(2, "Nome obrigatório.").max(120)),
    role: roleUsuarioSchema.optional(),
    perfil: z.enum(["ADMIN", "AUTORIZADO_GESTAO", "CONFERENTE"]).optional(),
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

async function hasAnotherActiveAdm(
  admin: ReturnType<typeof createWmsAdminClient>,
  excludeUserId: string
): Promise<boolean> {
  const { count } = await admin
    .from("usuarios")
    .select("id", { count: "exact", head: true })
    .eq("role", "ADM")
    .eq("ativo", true)
    .eq("excluido", false)
    .neq("id", excludeUserId);

  return (count ?? 0) > 0;
}

export async function POST(request: Request) {
  const ip = extractRequestIp(request);
  const rl = checkRateLimit(`wms-users:${ip}`, 30);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: "Limite de requisições excedido." },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(rl.retryAfterSeconds),
        },
      }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, message: "JSON inválido." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = createUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message: parsed.error.issues[0]?.message || "Dados de usuário inválidos.",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const targetRole = parsed.data.role
    ? parsed.data.role
    : perfilToRole(parsed.data.perfil ?? "CONFERENTE");
  const targetPerfil = roleToPerfil(targetRole);

  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE !== "supabase") {
    return NextResponse.json(
      {
        ok: true,
        mode: "prototype",
        validatedPayload: {
          nome: parsed.data.nome,
          email: parsed.data.email,
          perfil: targetPerfil,
          role: targetRole,
        },
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  const ctx = await fetchScopedSupabaseContext();
  if (!ctx.ok) {
    return NextResponse.json(
      { ok: false, message: ctx.message },
      { status: ctx.status, headers: NO_STORE_HEADERS }
    );
  }

  const actor = ctx.currentUser;
  if (!isAdmUser(actor)) {
    return NextResponse.json(
      {
        ok: false,
        message: "Acesso negado: apenas o perfil ADM pode criar novos usuários.",
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const permissoes = sanitizePermissionsForActor(
    actor,
    targetPerfil,
    parsed.data.permissoes ?? getDefaultPermissionsForRole(targetRole)
  );

  const adminClient = createWmsAdminClient();
  const { data: createdAuth, error: authError } =
    await adminClient.auth.admin.createUser({
      email: parsed.data.email,
      password: parsed.data.senhaInicial,
      email_confirm: true,
      user_metadata: { nome: parsed.data.nome },
      app_metadata: {
        role: targetRole,
        perfil: targetPerfil,
        managed_by_wms_api: true,
      },
    });

  if (authError || !createdAuth.user) {
    return NextResponse.json(
      {
        ok: false,
        message: authError?.message || "Erro ao criar usuário no Auth.",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const now = new Date().toISOString();
  const { data: createdWms, error: wmsError } = await adminClient
    .from("usuarios")
    .upsert(
      {
        auth_user_id: createdAuth.user.id,
        nome: parsed.data.nome,
        email: parsed.data.email,
        perfil: targetPerfil,
        role: targetRole,
        is_master_admin: targetRole === "ADM",
        permissoes: mapClientPermissionsToDb(permissoes),
        ativo: true,
        excluido: false,
        criado_por: actor.id,
        atualizado_em: now,
      },
      { onConflict: "auth_user_id" }
    )
    .select("*")
    .single();

  if (wmsError || !createdWms) {
    await adminClient.auth.admin.deleteUser(createdAuth.user.id);
    return NextResponse.json(
      { ok: false, message: wmsError?.message || "Erro ao salvar perfil." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const usuario = mapUsuarioRow(createdWms as Record<string, unknown>);

  await writeServerAuditLog(adminClient, actor, {
    categoria: "USUARIOS",
    acao: "CONTA_CRIADA",
    tabelaAfetada: "usuarios",
    registroId: usuario.id,
    detalhes: `Conta criada para ${usuario.nome} (${usuario.codigoPessoal}) com papel ${targetRole} (${maskEmail(usuario.email)}).`,
    dadosNovos: {
      nome: usuario.nome,
      role: targetRole,
      perfil: targetPerfil,
      codigo_pessoal: usuario.codigoPessoal,
      ativo: true,
    },
    ipOrigem: ip,
  });

  return NextResponse.json(
    { ok: true, codigoPessoal: usuario.codigoPessoal, usuario },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}

export async function PATCH(request: Request) {
  const guard = await ensureSupabaseApiContext(request, {
    rateLimitKey: "wms-users-patch",
    rateLimitMax: 40,
    requireAdm: true,
  });
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, message: "JSON inválido." },
      { status: 400, headers: NO_STORE_HEADERS }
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
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const { ctx, admin, ip } = guard;
  const payload = parsed.data;

  if (payload.action === "purgeDeactivated") {
    const { data: candidates, error: listErr } = await admin
      .from("usuarios")
      .select("*")
      .eq("ativo", false)
      .eq("excluido", false)
      .neq("role", "ADM");

    if (listErr) {
      return NextResponse.json(
        { ok: false, message: listErr.message },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const eligible = (candidates ?? []).filter((row) => {
      const mapped = mapUsuarioRow(row as Record<string, unknown>);
      return mapped.id !== ctx.currentUser.id && getUserRole(mapped) !== "ADM";
    });

    if (eligible.length === 0) {
      return NextResponse.json(
        {
          ok: false,
          message: "Nenhum acesso desativado elegível para limpeza.",
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const now = new Date().toISOString();
    let purged = 0;

    for (const row of eligible) {
      const authUid = row.auth_user_id ? String(row.auth_user_id) : null;
      const { error: updErr } = await admin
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
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }

      if (authUid) {
        await admin.auth.admin.deleteUser(authUid);
      }

      await writeServerAuditLog(admin, ctx.currentUser, {
        categoria: "USUARIOS",
        acao: "ACESSO_REMOVIDO_LISTA",
        tabelaAfetada: "usuarios",
        registroId: String(row.id),
        detalhes: `Acesso inativo ${String(row.nome ?? "")} (${String(row.codigo_pessoal ?? "")}) removido da lista ativa mantendo histórico intacto.`,
        ipOrigem: ip,
      });

      purged += 1;
    }

    return NextResponse.json(
      { ok: true, count: purged },
      { headers: NO_STORE_HEADERS }
    );
  }

  const { data: targetRow, error: targetErr } = await admin
    .from("usuarios")
    .select("*")
    .eq("id", payload.userId)
    .maybeSingle();

  if (targetErr || !targetRow) {
    return NextResponse.json(
      { ok: false, message: "Usuário não encontrado." },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const target = mapUsuarioRow(targetRow as Record<string, unknown>);
  const targetCurrentRole = getUserRole(target);
  const authUserId = targetRow.auth_user_id
    ? String(targetRow.auth_user_id)
    : null;

  if (payload.action === "update") {
    const finalRole = payload.role
      ? payload.role
      : perfilToRole(payload.perfil ?? target.perfil);
    const finalPerfil = roleToPerfil(finalRole);

    if (targetCurrentRole === "ADM" && finalRole !== "ADM") {
      if (target.id === ctx.currentUser.id) {
        return NextResponse.json(
          {
            ok: false,
            message: "Você não pode remover seu próprio papel ADM.",
          },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }
      const otherAdmExists = await hasAnotherActiveAdm(admin, target.id);
      if (!otherAdmExists) {
        return NextResponse.json(
          {
            ok: false,
            message:
              "Deve permanecer ao menos 1 usuário ADM ativo no sistema.",
          },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }
    }

    const finalPerms = sanitizePermissionsForActor(
      ctx.currentUser,
      finalPerfil,
      payload.permissoes ?? getDefaultPermissionsForRole(finalRole)
    );

    const { error: updErr } = await admin
      .from("usuarios")
      .update({
        nome: payload.nome,
        perfil: finalPerfil,
        role: finalRole,
        is_master_admin: finalRole === "ADM",
        permissoes: mapClientPermissionsToDb(finalPerms),
        atualizado_em: new Date().toISOString(),
      })
      .eq("id", payload.userId);

    if (updErr) {
      return NextResponse.json(
        { ok: false, message: updErr.message },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (authUserId) {
      await admin.auth.admin.updateUserById(authUserId, {
        app_metadata: {
          role: finalRole,
          perfil: finalPerfil,
          managed_by_wms_api: true,
        },
      });
    }

    await writeServerAuditLog(admin, ctx.currentUser, {
      categoria: "USUARIOS",
      acao:
        targetCurrentRole !== finalRole ? "PAPEL_ALTERADO" : "CONTA_ALTERADA",
      tabelaAfetada: "usuarios",
      registroId: target.id,
      detalhes: `Usuário ${payload.nome} (${target.codigoPessoal}) atualizado: papel ${targetCurrentRole} -> ${finalRole}.`,
      dadosAnteriores: {
        nome: target.nome,
        role: targetCurrentRole,
        perfil: target.perfil,
      },
      dadosNovos: {
        nome: payload.nome,
        role: finalRole,
        perfil: finalPerfil,
      },
      ipOrigem: ip,
    });

    return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  }

  if (payload.action === "resetPassword") {
    if (!authUserId) {
      return NextResponse.json(
        {
          ok: false,
          message: "Usuário sem vínculo Auth para redefinir senha.",
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const { error: resetErr } = await admin.auth.admin.updateUserById(
      authUserId,
      { password: payload.novaSenha }
    );

    if (resetErr) {
      return NextResponse.json(
        { ok: false, message: resetErr.message },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    await writeServerAuditLog(admin, ctx.currentUser, {
      categoria: "USUARIOS",
      acao: "SENHA_RESETADA",
      tabelaAfetada: "usuarios",
      registroId: target.id,
      detalhes: `Senha de acesso redefinida por ${ctx.currentUser.nome} para ${target.nome} (${target.codigoPessoal}).`,
      ipOrigem: ip,
    });

    return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  }

  if (payload.action === "deleteDeactivated") {
    if (payload.userId === ctx.currentUser.id) {
      return NextResponse.json(
        { ok: false, message: "Você não pode excluir seu próprio usuário." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    if (targetCurrentRole === "ADM") {
      const otherAdmExists = await hasAnotherActiveAdm(admin, target.id);
      if (!otherAdmExists) {
        return NextResponse.json(
          {
            ok: false,
            message: "Não é permitido remover o último ADM do sistema.",
          },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }
    }
    if (target.ativo) {
      return NextResponse.json(
        {
          ok: false,
          message: "Desative o acesso antes de removê-lo da lista.",
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    if (target.excluido) {
      return NextResponse.json(
        { ok: false, message: "Este acesso já foi removido da lista." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const now = new Date().toISOString();
    const { error: delErr } = await admin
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
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (authUserId) {
      await admin.auth.admin.deleteUser(authUserId);
    }

    await writeServerAuditLog(admin, ctx.currentUser, {
      categoria: "USUARIOS",
      acao: "ACESSO_REMOVIDO_LISTA",
      tabelaAfetada: "usuarios",
      registroId: target.id,
      detalhes: `Acesso inativo ${target.nome} (${target.codigoPessoal}) removido da lista ativa.`,
      ipOrigem: ip,
    });

    return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  }

  // action === "toggleActive" (Soft Delete obrigatório)
  if (payload.userId === ctx.currentUser.id) {
    return NextResponse.json(
      { ok: false, message: "Você não pode inativar sua própria conta." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const nextActive = !target.ativo;
  if (!nextActive && targetCurrentRole === "ADM") {
    const otherAdmExists = await hasAnotherActiveAdm(admin, target.id);
    if (!otherAdmExists) {
      return NextResponse.json(
        {
          ok: false,
          message: "Deve permanecer ao menos 1 usuário ADM ativo no sistema.",
        },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }
  }

  const now = new Date().toISOString();
  const { error: toggleErr } = await admin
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
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (authUserId) {
    await admin.auth.admin.updateUserById(authUserId, {
      ban_duration: nextActive ? "none" : "876000h",
    });
  }

  await writeServerAuditLog(admin, ctx.currentUser, {
    categoria: "USUARIOS",
    acao: nextActive ? "CONTA_REATIVADA" : "CONTA_INATIVADA",
    tabelaAfetada: "usuarios",
    registroId: target.id,
    detalhes: `Conta de ${target.nome} (${target.codigoPessoal}) ${nextActive ? "reativada" : "inativada"} por ${ctx.currentUser.nome}.`,
    dadosAnteriores: { ativo: target.ativo },
    dadosNovos: { ativo: nextActive },
    ipOrigem: ip,
  });

  return NextResponse.json(
    { ok: true, ativo: nextActive },
    { headers: NO_STORE_HEADERS }
  );
}
