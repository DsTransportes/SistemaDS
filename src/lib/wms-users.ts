import { hashPasswordSecure } from "@/lib/security/crypto";
import {
  canCreateAnyUsers,
  canManageUserTarget,
  getMasterAdminEmail,
  isMasterAdminEmail,
  isMasterAdminUser,
  sanitizePermissionsForActor,
} from "@/lib/security/permissions";
import { appendAuditLog, generateUniquePersonalCode } from "@/lib/wms-engine";
import type {
  PerfilUsuario,
  PermissoesUsuario,
  Usuario,
  WmsStoreState,
} from "@/types/wms";

export async function createManagedUser(
  state: WmsStoreState,
  actor: Usuario,
  params: {
    nome: string;
    email: string;
    perfil: PerfilUsuario;
    senhaInicial: string;
    permissoes?: Partial<PermissoesUsuario>;
  }
): Promise<
  | { ok: true; created: Usuario; nextState: WmsStoreState }
  | { ok: false; message: string }
> {
  if (!canCreateAnyUsers(actor)) {
    return {
      ok: false,
      message: `Somente ${getMasterAdminEmail()} (ou gerente autorizado por ele) pode criar novos acessos.`,
    };
  }

  const actorIsMaster = isMasterAdminUser(actor);
  if (!actorIsMaster && params.perfil !== "CONFERENTE") {
    return {
      ok: false,
      message: `Somente ${getMasterAdminEmail()} pode criar perfis administrativos ou de gerente.`,
    };
  }

  const emailNorm = params.email.trim().toLowerCase();
  if (
    state.usuarios.some(
      (u) => !u.excluido && u.email.toLowerCase() === emailNorm
    )
  ) {
    return { ok: false, message: "Já existe um usuário cadastrado com este e-mail." };
  }

  const isTargetMaster = isMasterAdminEmail(emailNorm);
  const targetPerfil: PerfilUsuario = isTargetMaster ? "ADMIN" : params.perfil;
  const permissoes = sanitizePermissionsForActor(
    actor,
    targetPerfil,
    params.permissoes
  );

  const now = new Date().toISOString();
  const codigoPessoal = generateUniquePersonalCode(targetPerfil, state.usuarios);
  const passwordHash = await hashPasswordSecure(params.senhaInicial);

  const created: Usuario = {
    id: `usr-${Date.now().toString(36)}`,
    nome: params.nome.trim(),
    email: emailNorm,
    perfil: targetPerfil,
    isMasterAdmin: isTargetMaster,
    permissoes,
    codigoPessoal,
    ativo: true,
    passwordHash,
    inativadoEm: null,
    inativadoPor: null,
    ultimoLoginEm: null,
    criadoPor: actor.id,
    criadoEm: now,
    atualizadoEm: now,
  };

  return {
    ok: true,
    created,
    nextState: {
      ...state,
      usuarios: [created, ...state.usuarios],
      auditoriaLogs: appendAuditLog(state, {
        categoria: "USUARIOS",
        acao: "CONTA_CRIADA",
        tabelaAfetada: "usuarios",
        registroId: created.id,
        atorId: actor.id,
        atorNome: actor.nome,
        atorCodigo: actor.codigoPessoal,
        atorPerfil: actor.perfil,
        detalhes: `Conta criada para ${created.nome} (${created.email}) | Perfil: ${created.perfil} | Código: ${created.codigoPessoal}.`,
        dadosNovos: {
          nome: created.nome,
          email: created.email,
          perfil: created.perfil,
          codigoPessoal: created.codigoPessoal,
          permissoes: created.permissoes,
          ativo: true,
        },
      }),
    },
  };
}

export function updateManagedUser(
  state: WmsStoreState,
  actor: Usuario,
  params: {
    userId: string;
    nome: string;
    perfil: PerfilUsuario;
    permissoes?: Partial<PermissoesUsuario>;
  }
): { ok: true; nextState: WmsStoreState } | { ok: false; message: string } {
  const target = state.usuarios.find((u) => u.id === params.userId);
  if (!target) return { ok: false, message: "Usuário não encontrado." };

  if (!canManageUserTarget(actor, target)) {
    return {
      ok: false,
      message: `Sem permissão para alterar ${target.nome}. Somente ${getMasterAdminEmail()} gerencia perfis ADM/Gerentes.`,
    };
  }

  const actorIsMaster = isMasterAdminUser(actor);
  if (!actorIsMaster && params.perfil !== "CONFERENTE") {
    return {
      ok: false,
      message: `Somente ${getMasterAdminEmail()} pode alterar o perfil para Gerente ou ADM.`,
    };
  }

  const finalPerfil: PerfilUsuario = target.isMasterAdmin
    ? "ADMIN"
    : params.perfil;
  const finalPerms = sanitizePermissionsForActor(
    actor,
    finalPerfil,
    params.permissoes ?? target.permissoes
  );

  const now = new Date().toISOString();
  const prev = {
    nome: target.nome,
    perfil: target.perfil,
    permissoes: target.permissoes,
  };
  const next = {
    nome: params.nome.trim(),
    perfil: finalPerfil,
    permissoes: finalPerms,
  };

  return {
    ok: true,
    nextState: {
      ...state,
      usuarios: state.usuarios.map((u) =>
        u.id === target.id
          ? {
              ...u,
              nome: next.nome,
              perfil: next.perfil,
              permissoes: next.permissoes,
              atualizadoEm: now,
            }
          : u
      ),
      auditoriaLogs: appendAuditLog(state, {
        categoria: "USUARIOS",
        acao: "CONTA_ALTERADA",
        tabelaAfetada: "usuarios",
        registroId: target.id,
        atorId: actor.id,
        atorNome: actor.nome,
        atorCodigo: actor.codigoPessoal,
        atorPerfil: actor.perfil,
        detalhes: `Cadastro/permissões atualizados para ${next.nome} (${target.codigoPessoal}).`,
        dadosAnteriores: prev,
        dadosNovos: next,
      }),
    },
  };
}

export async function resetManagedUserPassword(
  state: WmsStoreState,
  actor: Usuario,
  params: { userId: string; novaSenha: string }
): Promise<{ ok: true; nextState: WmsStoreState } | { ok: false; message: string }> {
  const target = state.usuarios.find((u) => u.id === params.userId);
  if (!target) return { ok: false, message: "Usuário não encontrado." };

  if (!canManageUserTarget(actor, target)) {
    return {
      ok: false,
      message: `Sem permissão para redefinir a senha de ${target.nome}.`,
    };
  }
  if (params.novaSenha.length < 6) {
    return { ok: false, message: "Nova senha deve ter ao menos 6 caracteres." };
  }

  const passwordHash = await hashPasswordSecure(params.novaSenha);
  const now = new Date().toISOString();

  return {
    ok: true,
    nextState: {
      ...state,
      usuarios: state.usuarios.map((u) =>
        u.id === target.id ? { ...u, passwordHash, atualizadoEm: now } : u
      ),
      auditoriaLogs: appendAuditLog(state, {
        categoria: "USUARIOS",
        acao: "SENHA_REDEFINIDA",
        tabelaAfetada: "usuarios",
        registroId: target.id,
        atorId: actor.id,
        atorNome: actor.nome,
        atorCodigo: actor.codigoPessoal,
        atorPerfil: actor.perfil,
        detalhes: `Senha redefinida pela gestão para ${target.nome} (${target.codigoPessoal}).`,
      }),
    },
  };
}

export function toggleUserActiveSoftDelete(
  state: WmsStoreState,
  actor: Usuario,
  targetUserId: string
): { ok: true; ativo: boolean; nextState: WmsStoreState } | { ok: false; message: string } {
  if (actor.id === targetUserId) {
    return { ok: false, message: "Você não pode inativar seu próprio usuário conectado." };
  }

  const target = state.usuarios.find((u) => u.id === targetUserId && !u.excluido);
  if (!target) return { ok: false, message: "Usuário não encontrado." };

  if (target.isMasterAdmin || isMasterAdminEmail(target.email)) {
    return {
      ok: false,
      message: `O administrador master ${getMasterAdminEmail()} nunca pode ser inativado.`,
    };
  }

  if (!canManageUserTarget(actor, target)) {
    return {
      ok: false,
      message: `Sem permissão para ativar ou inativar ${target.nome}.`,
    };
  }

  const nextAtivo = !target.ativo;
  const now = new Date().toISOString();

  return {
    ok: true,
    ativo: nextAtivo,
    nextState: {
      ...state,
      usuarios: state.usuarios.map((u) =>
        u.id === target.id
          ? {
              ...u,
              ativo: nextAtivo,
              inativadoEm: nextAtivo ? null : now,
              inativadoPor: nextAtivo ? null : actor.id,
              atualizadoEm: now,
            }
          : u
      ),
      auditoriaLogs: appendAuditLog(state, {
        categoria: "USUARIOS",
        acao: nextAtivo ? "CONTA_REATIVADA" : "CONTA_INATIVADA",
        tabelaAfetada: "usuarios",
        registroId: target.id,
        atorId: actor.id,
        atorNome: actor.nome,
        atorCodigo: actor.codigoPessoal,
        atorPerfil: actor.perfil,
        detalhes: nextAtivo
          ? `Acesso reativado para ${target.nome} (${target.codigoPessoal}).`
          : `Acesso inativado imediatamente (Soft Delete) para ${target.nome} (${target.codigoPessoal}).`,
        dadosAnteriores: { ativo: target.ativo },
        dadosNovos: { ativo: nextAtivo },
      }),
    },
  };
}

export function deleteDeactivatedManagedUser(
  state: WmsStoreState,
  actor: Usuario,
  targetUserId: string
): { ok: true; nextState: WmsStoreState } | { ok: false; message: string } {
  if (actor.id === targetUserId) {
    return { ok: false, message: "Você não pode excluir seu próprio usuário." };
  }

  const target = state.usuarios.find((u) => u.id === targetUserId && !u.excluido);
  if (!target) return { ok: false, message: "Usuário não encontrado." };

  if (target.isMasterAdmin || isMasterAdminEmail(target.email)) {
    return {
      ok: false,
      message: `O administrador master ${getMasterAdminEmail()} nunca pode ser excluído.`,
    };
  }

  if (target.ativo) {
    return {
      ok: false,
      message: "Desative o acesso antes de excluí-lo da lista.",
    };
  }

  if (!canManageUserTarget(actor, target)) {
    return {
      ok: false,
      message: `Sem permissão para excluir ${target.nome}.`,
    };
  }

  const now = new Date().toISOString();
  return {
    ok: true,
    nextState: {
      ...state,
      usuarios: state.usuarios.map((u) =>
        u.id === target.id
          ? {
              ...u,
              ativo: false,
              excluido: true,
              excluidoEm: now,
              excluidoPor: actor.id,
              atualizadoEm: now,
            }
          : u
      ),
      auditoriaLogs: appendAuditLog(state, {
        categoria: "USUARIOS",
        acao: "CONTA_EXCLUIDA_DA_LISTA",
        tabelaAfetada: "usuarios",
        registroId: target.id,
        atorId: actor.id,
        atorNome: actor.nome,
        atorCodigo: actor.codigoPessoal,
        atorPerfil: actor.perfil,
        detalhes: `Acesso desativado de ${target.nome} (${target.codigoPessoal} / ${target.email}) removido da aba de acessos; histórico de conferências preservado.`,
        dadosAnteriores: { ativo: false, excluido: false },
        dadosNovos: { ativo: false, excluido: true },
      }),
    },
  };
}

export function purgeAllDeactivatedManagedUsers(
  state: WmsStoreState,
  actor: Usuario
): { ok: true; count: number; nextState: WmsStoreState } | { ok: false; message: string } {
  const candidates = state.usuarios.filter(
    (u) =>
      !u.excluido &&
      !u.ativo &&
      !u.isMasterAdmin &&
      !isMasterAdminEmail(u.email) &&
      u.id !== actor.id &&
      canManageUserTarget(actor, u)
  );

  if (candidates.length === 0) {
    return {
      ok: false,
      message: "Nenhum acesso desativado elegível para exclusão.",
    };
  }

  const ids = new Set(candidates.map((c) => c.id));
  const now = new Date().toISOString();

  return {
    ok: true,
    count: candidates.length,
    nextState: {
      ...state,
      usuarios: state.usuarios.map((u) =>
        ids.has(u.id)
          ? {
              ...u,
              ativo: false,
              excluido: true,
              excluidoEm: now,
              excluidoPor: actor.id,
              atualizadoEm: now,
            }
          : u
      ),
      auditoriaLogs: appendAuditLog(state, {
        categoria: "USUARIOS",
        acao: "CONTA_EXCLUIDA_DA_LISTA",
        tabelaAfetada: "usuarios",
        atorId: actor.id,
        atorNome: actor.nome,
        atorCodigo: actor.codigoPessoal,
        atorPerfil: actor.perfil,
        detalhes: `Limpeza em lote: ${candidates.length} acesso(s) desativado(s) removido(s) da aba de acessos (${candidates
          .map((c) => c.codigoPessoal)
          .join(", ")}). Histórico logístico mantido intacto.`,
        dadosNovos: { count: candidates.length },
      }),
    },
  };
}
