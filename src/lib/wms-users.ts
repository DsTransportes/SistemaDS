import { hashPasswordSecure } from "@/lib/security/crypto";
import { appendAuditLog, generateUniquePersonalCode, isAdminRole } from "@/lib/wms-engine";
import type { PerfilUsuario, Usuario, WmsStoreState } from "@/types/wms";

export async function createManagedUser(
  state: WmsStoreState,
  actor: Usuario,
  params: {
    nome: string;
    email: string;
    perfil: PerfilUsuario;
    senhaInicial: string;
  }
): Promise<
  | { ok: true; created: Usuario; nextState: WmsStoreState }
  | { ok: false; message: string }
> {
  if (!actor.ativo || !isAdminRole(actor.perfil)) {
    return { ok: false, message: "Apenas ADMIN / Gestão pode criar contas." };
  }

  const emailNorm = params.email.trim().toLowerCase();
  if (state.usuarios.some((u) => u.email.toLowerCase() === emailNorm)) {
    return { ok: false, message: "Já existe um usuário cadastrado com este e-mail." };
  }

  const now = new Date().toISOString();
  const codigoPessoal = generateUniquePersonalCode(params.perfil, state.usuarios);
  const passwordHash = await hashPasswordSecure(params.senhaInicial);

  const created: Usuario = {
    id: `usr-${Date.now().toString(36)}`,
    nome: params.nome.trim(),
    email: emailNorm,
    perfil: params.perfil,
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
  }
): { ok: true; nextState: WmsStoreState } | { ok: false; message: string } {
  if (!actor.ativo || !isAdminRole(actor.perfil)) {
    return { ok: false, message: "Ação restrita ao perfil ADMIN / Gestão." };
  }

  const target = state.usuarios.find((u) => u.id === params.userId);
  if (!target) return { ok: false, message: "Usuário não encontrado." };

  const now = new Date().toISOString();
  const prev = { nome: target.nome, perfil: target.perfil };
  const next = { nome: params.nome.trim(), perfil: params.perfil };

  return {
    ok: true,
    nextState: {
      ...state,
      usuarios: state.usuarios.map((u) =>
        u.id === target.id
          ? { ...u, nome: next.nome, perfil: next.perfil, atualizadoEm: now }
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
        detalhes: `Cadastro atualizado para ${next.nome} (${target.codigoPessoal}).`,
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
  if (!actor.ativo || !isAdminRole(actor.perfil)) {
    return { ok: false, message: "Apenas ADMIN / Gestão pode redefinir senhas." };
  }
  if (params.novaSenha.length < 6) {
    return { ok: false, message: "Nova senha deve ter ao menos 6 caracteres." };
  }

  const target = state.usuarios.find((u) => u.id === params.userId);
  if (!target) return { ok: false, message: "Usuário não encontrado." };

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
  if (!actor.ativo || !isAdminRole(actor.perfil)) {
    return { ok: false, message: "Apenas ADMIN / Gestão pode ativar ou inativar acessos." };
  }
  if (actor.id === targetUserId) {
    return { ok: false, message: "Você não pode inativar seu próprio usuário conectado." };
  }

  const target = state.usuarios.find((u) => u.id === targetUserId);
  if (!target) return { ok: false, message: "Usuário não encontrado." };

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
          : `Exclusão lógica aplicada a ${target.nome} (${target.codigoPessoal}). Login bloqueado; histórico de bipagens preservado.`,
        dadosAnteriores: { ativo: target.ativo },
        dadosNovos: { ativo: nextAtivo },
      }),
    },
  };
}
