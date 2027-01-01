import { hashPasswordSecure } from "@/lib/security/crypto";
import {
  getDefaultPermissionsForRole,
  getUserRole,
  isAdmUser,
  perfilToRole,
  roleToPerfil,
  sanitizePermissionsForActor,
} from "@/lib/security/permissions";
import { appendAuditLog, generateUniquePersonalCode } from "@/lib/wms-engine";
import type {
  PerfilUsuario,
  PermissoesUsuario,
  RoleUsuario,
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
    role?: RoleUsuario;
    senhaInicial: string;
    permissoes?: Partial<PermissoesUsuario>;
  }
): Promise<
  | { ok: true; created: Usuario; nextState: WmsStoreState }
  | { ok: false; message: string }
> {
  if (!isAdmUser(actor)) {
    return {
      ok: false,
      message: "Somente o perfil ADM pode criar novos acessos.",
    };
  }

  const emailNorm = params.email.trim().toLowerCase();
  if (
    state.usuarios.some(
      (u) => !u.excluido && u.email.toLowerCase() === emailNorm
    )
  ) {
    return {
      ok: false,
      message: "Já existe um usuário cadastrado com este e-mail.",
    };
  }

  const targetRole = params.role ?? perfilToRole(params.perfil);
  const targetPerfil: PerfilUsuario = roleToPerfil(targetRole);
  const permissoes = sanitizePermissionsForActor(
    actor,
    targetPerfil,
    params.permissoes ?? getDefaultPermissionsForRole(targetRole)
  );

  const now = new Date().toISOString();
  const codigoPessoal = generateUniquePersonalCode(targetPerfil, state.usuarios);
  const passwordHash = await hashPasswordSecure(params.senhaInicial);

  const created: Usuario = {
    id: `usr-${Date.now().toString(36)}`,
    nome: params.nome.trim(),
    email: emailNorm,
    perfil: targetPerfil,
    role: targetRole,
    isMasterAdmin: targetRole === "ADM",
    permissoes,
    codigoPessoal,
    ativo: true,
    passwordHash,
    inativadoEm: null,
    inativadoPor: null,
    ultimoLoginEm: null,
    criadoPor: actor.id,
    createdAt: now,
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
        detalhes: `Conta criada para ${created.nome} | Papel: ${targetRole} | Código: ${created.codigoPessoal}.`,
        dadosNovos: {
          nome: created.nome,
          role: targetRole,
          perfil: created.perfil,
          codigoPessoal: created.codigoPessoal,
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
    role?: RoleUsuario;
    permissoes?: Partial<PermissoesUsuario>;
  }
): { ok: true; nextState: WmsStoreState } | { ok: false; message: string } {
  if (!isAdmUser(actor)) {
    return {
      ok: false,
      message: "Sem permissão: apenas o perfil ADM gerencia usuários.",
    };
  }

  const target = state.usuarios.find((u) => u.id === params.userId);
  if (!target) return { ok: false, message: "Usuário não encontrado." };

  const currentRole = getUserRole(target);
  const finalRole = params.role ?? perfilToRole(params.perfil);
  const finalPerfil: PerfilUsuario = roleToPerfil(finalRole);

  if (currentRole === "ADM" && finalRole !== "ADM") {
    const otherActiveAdm = state.usuarios.some(
      (u) =>
        u.id !== target.id &&
        u.ativo &&
        !u.excluido &&
        getUserRole(u) === "ADM"
    );
    if (!otherActiveAdm) {
      return {
        ok: false,
        message: "Deve permanecer ao menos 1 usuário ADM ativo no sistema.",
      };
    }
  }

  const finalPerms = sanitizePermissionsForActor(
    actor,
    finalPerfil,
    params.permissoes ?? getDefaultPermissionsForRole(finalRole)
  );

  const now = new Date().toISOString();
  const prev = {
    nome: target.nome,
    role: currentRole,
    perfil: target.perfil,
    permissoes: target.permissoes,
  };
  const next = {
    nome: params.nome.trim(),
    role: finalRole,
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
              role: next.role,
              perfil: next.perfil,
              isMasterAdmin: next.role === "ADM",
              permissoes: next.permissoes,
              atualizadoEm: now,
            }
          : u
      ),
      auditoriaLogs: appendAuditLog(state, {
        categoria: "USUARIOS",
        acao: currentRole !== finalRole ? "PAPEL_ALTERADO" : "CONTA_ALTERADA",
        tabelaAfetada: "usuarios",
        registroId: target.id,
        atorId: actor.id,
        atorNome: actor.nome,
        atorCodigo: actor.codigoPessoal,
        atorPerfil: actor.perfil,
        detalhes: `Cadastro/papel atualizado para ${next.nome} (${target.codigoPessoal}): ${currentRole} -> ${finalRole}.`,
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
  if (!isAdmUser(actor)) {
    return {
      ok: false,
      message: "Sem permissão para redefinir senhas.",
    };
  }

  const target = state.usuarios.find((u) => u.id === params.userId);
  if (!target) return { ok: false, message: "Usuário não encontrado." };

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
  if (!isAdmUser(actor)) {
    return {
      ok: false,
      message: "Sem permissão para ativar ou inativar usuários.",
    };
  }

  if (actor.id === targetUserId) {
    return {
      ok: false,
      message: "Você não pode inativar seu próprio usuário conectado.",
    };
  }

  const target = state.usuarios.find((u) => u.id === targetUserId && !u.excluido);
  if (!target) return { ok: false, message: "Usuário não encontrado." };

  const nextAtivo = !target.ativo;
  if (!nextAtivo && getUserRole(target) === "ADM") {
    const otherActiveAdm = state.usuarios.some(
      (u) =>
        u.id !== target.id &&
        u.ativo &&
        !u.excluido &&
        getUserRole(u) === "ADM"
    );
    if (!otherActiveAdm) {
      return {
        ok: false,
        message: "Deve permanecer ao menos 1 usuário ADM ativo no sistema.",
      };
    }
  }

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
  if (!isAdmUser(actor)) {
    return {
      ok: false,
      message: "Sem permissão para excluir acessos da lista.",
    };
  }

  if (actor.id === targetUserId) {
    return { ok: false, message: "Você não pode excluir seu próprio usuário." };
  }

  const target = state.usuarios.find((u) => u.id === targetUserId && !u.excluido);
  if (!target) return { ok: false, message: "Usuário não encontrado." };

  if (getUserRole(target) === "ADM") {
    const otherActiveAdm = state.usuarios.some(
      (u) =>
        u.id !== target.id &&
        u.ativo &&
        !u.excluido &&
        getUserRole(u) === "ADM"
    );
    if (!otherActiveAdm) {
      return {
        ok: false,
        message: "Não é permitido remover o último ADM do sistema.",
      };
    }
  }

  if (target.ativo) {
    return {
      ok: false,
      message: "Desative o acesso antes de excluí-lo da lista.",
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
        detalhes: `Acesso desativado de ${target.nome} (${target.codigoPessoal}) removido da aba de acessos; histórico de conferências preservado.`,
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
  if (!isAdmUser(actor)) {
    return { ok: false, message: "Acesso restrito ao perfil ADM." };
  }

  const candidates = state.usuarios.filter(
    (u) =>
      !u.excluido &&
      !u.ativo &&
      getUserRole(u) !== "ADM" &&
      u.id !== actor.id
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
