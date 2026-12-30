import type {
  PerfilUsuario,
  PermissaoKey,
  PermissoesUsuario,
  Usuario,
} from "@/types/wms";

export const MASTER_ADMIN_EMAIL = "dstransportescap8@yahoo.com";

export function getMasterAdminEmail(): string {
  const configured =
    process.env.DS_TRANSPORTES_WMS_MASTER_ADMIN_EMAIL ||
    process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_MASTER_ADMIN_EMAIL;
  return (configured || MASTER_ADMIN_EMAIL).trim().toLowerCase();
}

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
      "Abrir conferência de embarque de NFs autorizadas e bipar volumes de saída.",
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
      "Confirmar recebimento físico, editar Rua/Box, cadastrar/alterar prazos e ver alertas.",
    group: "GESTAO",
    allowDelegatedManagerGrant: false,
  },
  {
    key: "estoqueAutorizarEnvio",
    dbKey: "estoque_autorizar_envio",
    label: "Estoque, Rastreio & Autorizar Envio",
    shortLabel: "Estoque/Envio",
    description:
      "Pesquisar estoque no galpão e autorizar notas para conferência de saída.",
    group: "GESTAO",
    allowDelegatedManagerGrant: false,
  },
  {
    key: "enviadosExportar",
    dbKey: "enviados_exportar",
    label: "Registro de Enviados & Exportação",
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
      "Visualizar histórico completo de usuários, prazos e tentativas antifraude.",
    group: "GESTAO",
    allowDelegatedManagerGrant: false,
  },
  {
    key: "criarAcessosConferente",
    dbKey: "criar_acessos_conferente",
    label: "Autorizado a Criar Acessos de Conferentes",
    shortLabel: "Criar Conferentes",
    description:
      "Delegação exclusiva do ADM Master: permite cadastrar, editar e inativar apenas contas CONFERENTE.",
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

export function getDefaultPermissionsForPerfil(
  perfil: PerfilUsuario
): PermissoesUsuario {
  if (perfil === "ADMIN") {
    return { ...FULL_MASTER_PERMISSIONS };
  }
  if (perfil === "AUTORIZADO_GESTAO") {
    return {
      conferenciaEntrada: false,
      conferenciaSaida: false,
      monitoramentoAoVivo: true,
      recebimentoPrazos: true,
      estoqueAutorizarEnvio: true,
      enviadosExportar: true,
      auditoriaVer: false,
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

export function isMasterAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return email.trim().toLowerCase() === getMasterAdminEmail();
}

export function isMasterAdminUser(
  user?: Pick<Usuario, "email" | "ativo" | "isMasterAdmin"> | null
): boolean {
  if (!user || !user.ativo) return false;
  return Boolean(user.isMasterAdmin) || isMasterAdminEmail(user.email);
}

export function hasPermission(
  user: Pick<Usuario, "email" | "ativo" | "isMasterAdmin" | "permissoes"> | null | undefined,
  perm: PermissaoKey
): boolean {
  if (!user || !user.ativo) return false;
  if (isMasterAdminUser(user)) return true;
  return Boolean(user.permissoes?.[perm]);
}

export function hasAnyAdminPermission(
  user?: Pick<Usuario, "email" | "ativo" | "isMasterAdmin" | "permissoes"> | null
): boolean {
  if (!user || !user.ativo) return false;
  if (isMasterAdminUser(user)) return true;
  return (
    Boolean(user.permissoes?.monitoramentoAoVivo) ||
    Boolean(user.permissoes?.recebimentoPrazos) ||
    Boolean(user.permissoes?.estoqueAutorizarEnvio) ||
    Boolean(user.permissoes?.enviadosExportar) ||
    Boolean(user.permissoes?.auditoriaVer) ||
    Boolean(user.permissoes?.criarAcessosConferente)
  );
}

export function hasAnyWarehousePermission(
  user?: Pick<Usuario, "email" | "ativo" | "isMasterAdmin" | "permissoes"> | null
): boolean {
  if (!user || !user.ativo) return false;
  if (isMasterAdminUser(user)) return true;
  return (
    Boolean(user.permissoes?.conferenciaEntrada) ||
    Boolean(user.permissoes?.conferenciaSaida)
  );
}

export function canCreateAnyUsers(
  user?: Pick<Usuario, "email" | "ativo" | "isMasterAdmin" | "permissoes"> | null
): boolean {
  return (
    isMasterAdminUser(user) || hasPermission(user, "criarAcessosConferente")
  );
}

export function canManageUserTarget(
  actor: Pick<Usuario, "id" | "email" | "ativo" | "isMasterAdmin" | "permissoes"> | null | undefined,
  target: Pick<Usuario, "id" | "email" | "perfil" | "isMasterAdmin">
): boolean {
  if (!actor || !actor.ativo) return false;
  if (isMasterAdminUser(actor)) return true;
  if (!hasPermission(actor, "criarAcessosConferente")) return false;
  if (target.isMasterAdmin || isMasterAdminEmail(target.email)) return false;
  return target.perfil === "CONFERENTE";
}

export function sanitizePermissionsForActor(
  actor: Pick<Usuario, "email" | "ativo" | "isMasterAdmin" | "permissoes">,
  targetPerfil: PerfilUsuario,
  requested?: Partial<PermissoesUsuario> | null
): PermissoesUsuario {
  const base = getDefaultPermissionsForPerfil(targetPerfil);
  const merged: PermissoesUsuario = { ...base };

  if (requested) {
    for (const def of PERMISSION_DEFINITIONS) {
      if (typeof requested[def.key] === "boolean") {
        merged[def.key] = Boolean(requested[def.key]);
      }
    }
  }

  // Somente dstransportescap8@yahoo.com (ADM Master) pode conceder permissões administrativas ou de criação de acessos
  if (!isMasterAdminUser(actor)) {
    return {
      ...EMPTY_PERMISSIONS,
      conferenciaEntrada: merged.conferenciaEntrada,
      conferenciaSaida: merged.conferenciaSaida,
    };
  }

  return merged;
}

export function mapDbPermissionsToClient(
  raw: unknown,
  perfil: PerfilUsuario,
  isMaster: boolean
): PermissoesUsuario {
  if (isMaster) return { ...FULL_MASTER_PERMISSIONS };
  const defaults = getDefaultPermissionsForPerfil(perfil);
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
  return result;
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
  user?: Pick<Usuario, "email" | "ativo" | "isMasterAdmin" | "permissoes"> | null
): string {
  if (!user || !user.ativo) return "/login";
  if (isMasterAdminUser(user) || hasPermission(user, "monitoramentoAoVivo")) {
    return "/admin/monitoramento";
  }
  if (hasPermission(user, "recebimentoPrazos")) return "/admin/recebimento";
  if (hasPermission(user, "estoqueAutorizarEnvio")) return "/admin/estoque";
  if (hasPermission(user, "enviadosExportar")) return "/admin/enviados";
  if (hasPermission(user, "criarAcessosConferente")) return "/admin/usuarios";
  if (hasPermission(user, "auditoriaVer")) return "/admin/auditoria";
  if (hasAnyWarehousePermission(user)) return "/conferente";
  return "/login";
}
