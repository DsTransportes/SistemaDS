import type {
  PerfilUsuario,
  PermissaoKey,
  PermissoesUsuario,
  RoleUsuario,
  Usuario,
} from "@/types/wms";

export interface PermissionDefinition {
  key: PermissaoKey;
  dbKey: string;
  label: string;
  shortLabel: string;
  description: string;
  group: "OPERACAO" | "GESTAO" | "DELEGACAO";
  allowDelegatedManagerGrant: boolean;
}

export const PERMISSION_DEFINITIONS: PermissionDefinition[] = [
  {
    key: "conferenciaEntrada",
    dbKey: "conferencia_entrada",
    label: "Conferência de Entrada / Descarga",
    shortLabel: "Entrada",
    description:
      "Abrir descarga, vincular auxiliares, bipar volumes na entrada e confirmar divergências.",
    group: "OPERACAO",
    allowDelegatedManagerGrant: true,
  },
  {
    key: "conferenciaSaida",
    dbKey: "conferencia_saida",
    label: "Conferência de Saída / Despacho",
    shortLabel: "Saída",
    description:
      "Abrir conferência de embarque/E6 e bipar volumes de saída com estorno do próprio último bip.",
    group: "OPERACAO",
    allowDelegatedManagerGrant: true,
  },
  {
    key: "monitoramentoAoVivo",
    dbKey: "monitoramento_ao_vivo",
    label: "Monitoramento ao Vivo (Galpão)",
    shortLabel: "Ao Vivo",
    description: "Acompanhar em tempo real as conferências do galpão.",
    group: "GESTAO",
    allowDelegatedManagerGrant: false,
  },
  {
    key: "recebimentoPrazos",
    dbKey: "recebimento_prazos",
    label: "Recebimento ADM, Box & Prazos",
    shortLabel: "Prazos/Receb.",
    description:
      "Confirmar recebimento físico, importar XML/PDF, editar Rua/Box, cadastrar prazos e ver alertas.",
    group: "GESTAO",
    allowDelegatedManagerGrant: false,
  },
  {
    key: "estoqueAutorizarEnvio",
    dbKey: "estoque_autorizar_envio",
    label: "Estoque, Rastreio & Autorizar Envio",
    shortLabel: "Estoque/Envio",
    description:
      "Pesquisar estoque no galpão, regularizar Exceções E6 e autorizar notas para saída.",
    group: "GESTAO",
    allowDelegatedManagerGrant: false,
  },
  {
    key: "enviadosExportar",
    dbKey: "enviados_exportar",
    label: "Registro de Enviados & Exportação PDF",
    shortLabel: "Enviados/PDF",
    description:
      "Consultar histórico definitivo de expedições e exportar CSV, Excel ou PDF.",
    group: "GESTAO",
    allowDelegatedManagerGrant: false,
  },
  {
    key: "auditoriaVer",
    dbKey: "auditoria_ver",
    label: "Logs Imutáveis de Auditoria",
    shortLabel: "Auditoria",
    description:
      "Visualizar histórico completo de usuários, acessos, regularizações E6, estornos e antifraude.",
    group: "GESTAO",
    allowDelegatedManagerGrant: false,
  },
  {
    key: "criarAcessosConferente",
    dbKey: "criar_acessos_conferente",
    label: "Gestão de Usuários & Papéis (ADM)",
    shortLabel: "Gestão Usuários",
    description:
      "Acesso exclusivo do papel ADM: criar contas, alterar papéis e ativar/inativar acessos.",
    group: "DELEGACAO",
    allowDelegatedManagerGrant: false,
  },
];

export const FULL_MASTER_PERMISSIONS: PermissoesUsuario = {
  conferenciaEntrada: true,
  conferenciaSaida: true,
  monitoramentoAoVivo: true,
  recebimentoPrazos: true,
  estoqueAutorizarEnvio: true,
  enviadosExportar: true,
  auditoriaVer: true,
  criarAcessosConferente: true,
};

export const EMPTY_PERMISSIONS: PermissoesUsuario = {
  conferenciaEntrada: false,
  conferenciaSaida: false,
  monitoramentoAoVivo: false,
  recebimentoPrazos: false,
  estoqueAutorizarEnvio: false,
  enviadosExportar: false,
  auditoriaVer: false,
  criarAcessosConferente: false,
};

export function perfilToRole(perfil?: PerfilUsuario | string | null): RoleUsuario {
  const norm = String(perfil ?? "").trim().toUpperCase();
  if (norm === "ADMIN" || norm === "ADM") return "ADM";
  if (norm === "AUTORIZADO_GESTAO" || norm === "ESCRITORIO") return "ESCRITORIO";
  return "CONFERENTE";
}

export function roleToPerfil(role?: RoleUsuario | string | null): PerfilUsuario {
  const norm = String(role ?? "").trim().toUpperCase();
  if (norm === "ADM" || norm === "ADMIN") return "ADMIN";
  if (norm === "ESCRITORIO" || norm === "AUTORIZADO_GESTAO") {
    return "AUTORIZADO_GESTAO";
  }
  return "CONFERENTE";
}

/**
 * Resolve o papel RBAC exclusivamente a partir do banco/sessão autenticada,
 * sem depender de e-mail em variáveis NEXT_PUBLIC_ ou no bundle do cliente.
 */
export function getUserRole(
  user?: Pick<Usuario, "ativo" | "excluido" | "role" | "perfil"> | null
): RoleUsuario | null {
  if (!user || !user.ativo || user.excluido) return null;
  if (user.role === "ADM" || user.role === "ESCRITORIO" || user.role === "CONFERENTE") {
    return user.role;
  }
  return perfilToRole(user.perfil);
}

export function getDefaultPermissionsForRole(role: RoleUsuario): PermissoesUsuario {
  if (role === "ADM") {
    return { ...FULL_MASTER_PERMISSIONS };
  }
  if (role === "ESCRITORIO") {
    return {
      conferenciaEntrada: true,
      conferenciaSaida: false,
      monitoramentoAoVivo: true,
      recebimentoPrazos: true,
      estoqueAutorizarEnvio: true,
      enviadosExportar: true,
      auditoriaVer: true,
      criarAcessosConferente: false,
    };
  }
  return {
    conferenciaEntrada: true,
    conferenciaSaida: true,
    monitoramentoAoVivo: false,
    recebimentoPrazos: false,
    estoqueAutorizarEnvio: false,
    enviadosExportar: false,
    auditoriaVer: false,
    criarAcessosConferente: false,
  };
}

export function getDefaultPermissionsForPerfil(
  perfil: PerfilUsuario
): PermissoesUsuario {
  return getDefaultPermissionsForRole(perfilToRole(perfil));
}

export function isAdmUser(
  user?: Pick<Usuario, "ativo" | "excluido" | "role" | "perfil"> | null
): boolean {
  return getUserRole(user) === "ADM";
}

export function isEscritorioOrAdm(
  user?: Pick<Usuario, "ativo" | "excluido" | "role" | "perfil"> | null
): boolean {
  const role = getUserRole(user);
  return role === "ADM" || role === "ESCRITORIO";
}

export function hasPermission(
  user:
    | Pick<Usuario, "ativo" | "excluido" | "role" | "perfil" | "permissoes">
    | null
    | undefined,
  perm: PermissaoKey
): boolean {
  const role = getUserRole(user);
  if (!role || !user) return false;
  if (role === "ADM") return true;
  if (role === "CONFERENTE") {
    if (perm !== "conferenciaEntrada" && perm !== "conferenciaSaida") {
      return false;
    }
    return Boolean(user.permissoes?.[perm]);
  }
  // ESCRITORIO: gestão operacional, auditoria, relatórios e Exceções E6 (nunca Usuários)
  if (perm === "criarAcessosConferente") return false;
  return Boolean(user.permissoes?.[perm]);
}

export function hasAnyAdminPermission(
  user?: Pick<Usuario, "ativo" | "excluido" | "role" | "perfil" | "permissoes"> | null
): boolean {
  return isEscritorioOrAdm(user);
}

export function hasAnyWarehousePermission(
  user?: Pick<Usuario, "ativo" | "excluido" | "role" | "perfil" | "permissoes"> | null
): boolean {
  const role = getUserRole(user);
  if (!role || !user) return false;
  if (role === "ADM") return true;
  return (
    Boolean(user.permissoes?.conferenciaEntrada) ||
    Boolean(user.permissoes?.conferenciaSaida)
  );
}

export function sanitizePermissionsForActor(
  actor: Pick<Usuario, "ativo" | "excluido" | "role" | "perfil">,
  targetPerfil: PerfilUsuario,
  requested?: Partial<PermissoesUsuario> | null
): PermissoesUsuario {
  const targetRole = perfilToRole(targetPerfil);
  const base = getDefaultPermissionsForRole(targetRole);
  const merged: PermissoesUsuario = { ...base };

  if (requested) {
    for (const def of PERMISSION_DEFINITIONS) {
      if (typeof requested[def.key] === "boolean") {
        merged[def.key] = Boolean(requested[def.key]);
      }
    }
  }

  if (!isAdmUser(actor)) {
    return { ...EMPTY_PERMISSIONS };
  }

  if (targetRole === "ADM") {
    return { ...FULL_MASTER_PERMISSIONS };
  }

  if (targetRole === "ESCRITORIO") {
    return {
      ...merged,
      criarAcessosConferente: false,
    };
  }

  return {
    ...EMPTY_PERMISSIONS,
    conferenciaEntrada: merged.conferenciaEntrada,
    conferenciaSaida: merged.conferenciaSaida,
  };
}

export function mapDbPermissionsToClient(
  raw: unknown,
  perfil: PerfilUsuario,
  roleOverride?: RoleUsuario
): PermissoesUsuario {
  const role = roleOverride ?? perfilToRole(perfil);
  if (role === "ADM") return { ...FULL_MASTER_PERMISSIONS };
  const defaults = getDefaultPermissionsForRole(role);
  if (!raw || typeof raw !== "object") {
    return defaults;
  }
  const rec = raw as Record<string, unknown>;
  const result: PermissoesUsuario = { ...defaults };
  for (const def of PERMISSION_DEFINITIONS) {
    if (typeof rec[def.dbKey] === "boolean") {
      result[def.key] = Boolean(rec[def.dbKey]);
    } else if (typeof rec[def.key] === "boolean") {
      result[def.key] = Boolean(rec[def.key]);
    }
  }
  if (role === "CONFERENTE") {
    return {
      ...EMPTY_PERMISSIONS,
      conferenciaEntrada: result.conferenciaEntrada,
      conferenciaSaida: result.conferenciaSaida,
    };
  }
  return {
    ...result,
    criarAcessosConferente: false,
  };
}

export function mapClientPermissionsToDb(
  perms: PermissoesUsuario
): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const def of PERMISSION_DEFINITIONS) {
    out[def.dbKey] = Boolean(perms[def.key]);
  }
  return out;
}

export function getDefaultLandingRoute(
  user?:
    | Pick<Usuario, "ativo" | "excluido" | "role" | "perfil" | "permissoes">
    | null
): string {
  const role = getUserRole(user);
  if (!role || !user) return "/login";
  if (role === "ADM") return "/admin/monitoramento";
  if (role === "ESCRITORIO") {
    if (hasPermission(user, "monitoramentoAoVivo")) return "/admin/monitoramento";
    if (hasPermission(user, "recebimentoPrazos")) return "/admin/recebimento";
    if (hasPermission(user, "estoqueAutorizarEnvio")) return "/admin/estoque";
    if (hasPermission(user, "enviadosExportar")) return "/admin/enviados";
    if (hasPermission(user, "auditoriaVer")) return "/admin/auditoria";
    return "/admin/excecoes-e6";
  }
  if (hasAnyWarehousePermission(user)) return "/conferente";
  return "/login";
}
