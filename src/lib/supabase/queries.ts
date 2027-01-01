if (typeof window !== "undefined") {
  throw new Error(
    "queries.ts é exclusivo de código server-side (Route Handlers / Server Actions)."
  );
}

import { maskCnpj, maskDocument } from "@/lib/security/masking";
import {
  getUserRole,
  hasPermission,
  isAdmUser,
  isEscritorioOrAdm,
} from "@/lib/security/permissions";
import {
  mapAuditLogRow,
  mapAuditoriaRow,
  mapBipagemRow,
  mapConferenciaCargaItemRow,
  mapCteDocumentoRow,
  mapDocumentoVinculadoRow,
  mapEmpresaConfigRow,
  mapEnviadoRow,
  mapMdfeDocumentoRow,
  mapNfItemRow,
  mapNotaFiscalRow,
  mapSessaoRow,
  mapUsuarioRow,
  mapVolumeRow,
} from "@/lib/supabase/mappers";
import {
  createWmsAdminClient,
  createWmsServerClient,
} from "@/lib/supabase/server";
import type { NotaFiscal, Usuario, WmsStoreState } from "@/types/wms";

export async function fetchScopedSupabaseContext() {
  const supabase = await createWmsServerClient();
  const {
    data: { user: authUser },
  } = await supabase.auth.getUser();

  if (!authUser) {
    return { ok: false as const, status: 401, message: "Não autenticado." };
  }

  const { data: usuarioRow, error: userErr } = await supabase
    .from("usuarios")
    .select("*")
    .eq("auth_user_id", authUser.id)
    .maybeSingle();

  if (userErr || !usuarioRow) {
    await supabase.auth.signOut();
    return {
      ok: false as const,
      status: 403,
      message: "Usuário sem perfil vinculado ao DS Transportes WMS.",
    };
  }

  const currentUser = mapUsuarioRow(usuarioRow as Record<string, unknown>);
  if (!currentUser.ativo || currentUser.excluido) {
    await supabase.auth.signOut();
    return {
      ok: false as const,
      status: 403,
      message:
        "Acesso bloqueado: esta conta foi inativada ou removida pela gestão da DS Transportes.",
    };
  }

  const role = getUserRole(currentUser);
  const isAdm = isAdmUser(currentUser);
  const isOfficeOrAdm = isEscritorioOrAdm(currentUser);
  const canManageUsers = isAdm;
  const canViewSent = isOfficeOrAdm && hasPermission(currentUser, "enviadosExportar");
  const canViewAudit = isOfficeOrAdm && hasPermission(currentUser, "auditoriaVer");
  const canViewAdminE6 = isOfficeOrAdm;
  const adminClient = isOfficeOrAdm ? createWmsAdminClient() : null;

  const [
    empresaRes,
    usuariosRes,
    sessoesRes,
    auxRes,
    nfsRes,
    nfItensRes,
    volsRes,
    bipsRes,
    cargaRes,
    mdfeRes,
    cteRes,
    docVincRes,
    envRes,
    audRes,
    auditLogsRes,
    e6PendingRes,
  ] = await Promise.all([
    supabase.from("empresa_config").select("*").limit(1).maybeSingle(),
    canManageUsers && adminClient
      ? adminClient
          .from("usuarios")
          .select("*")
          .eq("excluido", false)
          .order("criado_em", { ascending: false })
      : isOfficeOrAdm && adminClient
        ? adminClient
            .from("usuarios")
            .select(
              "id, nome, codigo_pessoal, perfil, role, ativo, excluido, criado_em, created_at, atualizado_em"
            )
            .eq("excluido", false)
            .order("criado_em", { ascending: false })
        : Promise.resolve({ data: [usuarioRow] }),
    supabase
      .from("sessoes_conferencia")
      .select("*")
      .eq("ativo", true)
      .order("data_hora_abertura", { ascending: false })
      .limit(100),
    supabase.from("sessoes_auxiliares").select("*").eq("ativo", true),
    supabase
      .from("notas_fiscais")
      .select("*")
      .eq("ativo", true)
      .order("criado_em", { ascending: false })
      .limit(300),
    supabase
      .from("nf_itens")
      .select("*")
      .eq("ativo", true)
      .order("criado_em", { ascending: true })
      .limit(2000),
    supabase
      .from("volumes")
      .select("*")
      .eq("ativo", true)
      .order("numero_sequencial", { ascending: true })
      .limit(1200),
    supabase
      .from("bipagens")
      .select("*")
      .eq("estornado", false)
      .order("bipado_em", { ascending: false })
      .limit(300),
    supabase
      .from("conferencia_carga_itens")
      .select("*")
      .order("bipado_em", { ascending: false })
      .limit(800),
    supabase
      .from("mdfe_documentos")
      .select("*")
      .eq("ativo", true)
      .order("criado_em", { ascending: false })
      .limit(200),
    supabase
      .from("cte_documentos")
      .select("*")
      .eq("ativo", true)
      .order("criado_em", { ascending: false })
      .limit(400),
    supabase
      .from("documentos_vinculados")
      .select("*")
      .eq("ativo", true)
      .order("criado_em", { ascending: false })
      .limit(1200),
    canViewSent
      ? supabase
          .from("registros_enviados")
          .select("*")
          .order("data_saida", { ascending: false })
          .limit(300)
      : Promise.resolve({ data: [] }),
    canViewAudit
      ? supabase
          .from("auditoria_logs")
          .select("*")
          .order("criado_em", { ascending: false })
          .limit(300)
      : Promise.resolve({ data: [] }),
    canViewAudit
      ? supabase
          .from("audit_logs")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(300)
      : Promise.resolve({ data: [] }),
    canViewAdminE6
      ? supabase
          .from("log_excecoes_saida")
          .select("id", { count: "exact", head: true })
          .eq("status", "PENDENTE")
      : Promise.resolve({ count: 0 }),
  ]);

  const rawUsuarios = (usuariosRes.data ?? []).map((r) => {
    const mapped = mapUsuarioRow(r as Record<string, unknown>);
    if (!canManageUsers && mapped.id !== currentUser.id) {
      return {
        ...mapped,
        email: "",
        inativadoEm: null,
        inativadoPor: null,
        ultimoLoginEm: null,
      };
    }
    return mapped;
  });
  const usersById = new Map<string, Usuario>(rawUsuarios.map((u) => [u.id, u]));
  const usuarios = canManageUsers
    ? rawUsuarios
    : isOfficeOrAdm
      ? rawUsuarios
      : [currentUser];

  const auxRows = (auxRes.data ?? []) as Record<string, unknown>[];
  const sessoes = (sessoesRes.data ?? []).map((r) =>
    mapSessaoRow(r as Record<string, unknown>, auxRows)
  );
  const sessoesById = new Map(sessoes.map((s) => [s.id, s]));

  const rawNotasFiscais = (nfsRes.data ?? []).map((r) =>
    mapNotaFiscalRow(r as Record<string, unknown>, sessoesById, usersById)
  );
  const notasFiscais =
    role === "CONFERENTE"
      ? rawNotasFiscais.map((nf) => ({
          ...nf,
          emitenteCnpj: nf.emitenteCnpj ? maskCnpj(nf.emitenteCnpj) : "",
          destinatarioDocumento: nf.destinatarioDocumento
            ? maskDocument(nf.destinatarioDocumento)
            : "",
          transportadoraCnpj: nf.transportadoraCnpj
            ? maskCnpj(nf.transportadoraCnpj)
            : "",
        }))
      : rawNotasFiscais;
  const nfsById = new Map<string, NotaFiscal>(
    notasFiscais.map((n) => [n.id, n])
  );

  const rawEmpresaConfig = mapEmpresaConfigRow(
    (empresaRes.data ?? null) as Record<string, unknown> | null
  );
  const empresaConfig =
    role === "CONFERENTE"
      ? {
          ...rawEmpresaConfig,
          cnpj: rawEmpresaConfig.cnpj ? maskCnpj(rawEmpresaConfig.cnpj) : "",
          telefone: "",
          email: "",
        }
      : rawEmpresaConfig;
  const nfItens = (nfItensRes.data ?? []).map((r) =>
    mapNfItemRow(r as Record<string, unknown>)
  );
  const volumes = (volsRes.data ?? []).map((r) =>
    mapVolumeRow(r as Record<string, unknown>, usersById)
  );
  const bipagens = (bipsRes.data ?? []).map((r) =>
    mapBipagemRow(r as Record<string, unknown>, nfsById)
  );
  const conferenciaCargaItens = (cargaRes.data ?? []).map((r) =>
    mapConferenciaCargaItemRow(r as Record<string, unknown>)
  );
  const mdfeDocumentos = (mdfeRes.data ?? []).map((r) =>
    mapMdfeDocumentoRow(r as Record<string, unknown>)
  );
  const cteDocumentos = (cteRes.data ?? []).map((r) =>
    mapCteDocumentoRow(r as Record<string, unknown>)
  );
  const documentosVinculados = (docVincRes.data ?? []).map((r) =>
    mapDocumentoVinculadoRow(r as Record<string, unknown>)
  );
  const registrosEnviados = (envRes.data ?? []).map((r) =>
    mapEnviadoRow(r as Record<string, unknown>)
  );
  const auditoriaLogs = (audRes.data ?? []).map((r) =>
    mapAuditoriaRow(r as Record<string, unknown>)
  );
  const auditLogs = (auditLogsRes.data ?? []).map((r) =>
    mapAuditLogRow(r as Record<string, unknown>)
  );

  const state: WmsStoreState = {
    version: 1,
    empresaConfig,
    usuarios,
    sessoes,
    notasFiscais,
    nfItens,
    volumes,
    bipagens,
    conferenciaCargaItens,
    mdfeDocumentos,
    cteDocumentos,
    documentosVinculados,
    registrosEnviados,
    auditoriaLogs,
    auditLogs,
    pendingE6ExceptionsCount: Number(e6PendingRes.count ?? 0),
  };

  return { ok: true as const, supabase, currentUser, state };
}
