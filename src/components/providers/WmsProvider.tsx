"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { hashPasswordSecure } from "@/lib/security/crypto";
import {
  createInitialSeedState,
  DEMO_DEFAULT_PASSWORD_HINT,
} from "@/lib/mock/seed-data";
import {
  hasPermission,
  isAdmUser,
  isEscritorioOrAdm,
  perfilToRole,
} from "@/lib/security/permissions";
import { createWmsBrowserClient } from "@/lib/supabase/client";
import { DEFAULT_EMPRESA_CONFIG } from "@/lib/supabase/mappers";
import { validarChaveNFe } from "@/lib/nfe/nf-data-provider";
import {
  addAuxiliaryToSession,
  appendNfToEntrySessionState,
  authenticateUser,
  authorizeNfsForDispatch,
  confirmAdminStorageAndDeadline,
  confirmEntryPhaseTwoStart,
  createEntrySession,
  createOutboundSession,
  createPendingNFVolumesForUnknownBarcode,
  finalizeEntrySession,
  importUnifiedDocumentsBatchState,
  preRegisterConsultedNfeState,
  processAtomicScan,
  removeCargaItemWithAdminAuth,
  reopenEntrySession as reopenEntrySessionEngine,
  retrySefazLookupForPendingNf,
  updateEmpresaConfigState,
} from "@/lib/wms-engine";
import {
  createManagedUser,
  deleteDeactivatedManagedUser,
  purgeAllDeactivatedManagedUsers,
  resetManagedUserPassword,
  toggleUserActiveSoftDelete,
  updateManagedUser,
} from "@/lib/wms-users";
import type {
  CteParsedData,
  MdfeParsedData,
  MetodoLeitura,
  NFeParsedData,
  NotaFiscal,
  PerfilUsuario,
  PermissoesUsuario,
  RoleUsuario,
  ScanResult,
  Usuario,
  WmsStoreState,
} from "@/types/wms";

const STORAGE_KEY = "ds-transportes-wms:store:v1";
const SESSION_USER_KEY = "ds-transportes-wms:session-user-id:v1";
const CHANNEL_NAME = "ds-transportes-wms:realtime:v1";

const EMPTY_WMS_STATE: WmsStoreState = {
  version: 1,
  empresaConfig: DEFAULT_EMPRESA_CONFIG,
  usuarios: [],
  sessoes: [],
  notasFiscais: [],
  nfItens: [],
  volumes: [],
  bipagens: [],
  conferenciaCargaItens: [],
  mdfeDocumentos: [],
  cteDocumentos: [],
  documentosVinculados: [],
  registrosEnviados: [],
  auditoriaLogs: [],
  auditLogs: [],
  pendingE6ExceptionsCount: 0,
  e6Movimentacoes: [],
  e6Exceptions: [],
};

export interface AuxiliaryCandidate {
  id: string;
  nome: string;
  codigoPessoal: string;
}

interface WmsContextValue {
  ready: boolean;
  dataMode: "prototype" | "supabase";
  needsBootstrap: boolean;
  state: WmsStoreState;
  currentUser: Usuario | null;
  showLoginAlertsModal: boolean;
  setShowLoginAlertsModal: (open: boolean) => void;
  refreshSupabaseState: () => Promise<void>;
  bootstrapFirstAdmin: (params: {
    nome: string;
    email: string;
    password: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  login: (
    email: string,
    password: string
  ) => Promise<{ ok: true; user: Usuario } | { ok: false; message: string }>;
  logout: () => Promise<void>;
  resetDemoDatabase: () => Promise<void>;
  resolveAuxiliaryCandidate: (
    identificador: string
  ) => Promise<
    { ok: true; usuario: AuxiliaryCandidate } | { ok: false; message: string }
  >;
  openEntrySession: (params: {
    motoristaNome: string;
    placaVeiculo: string;
    auxiliaresIds: string[];
    linkedMdfeKeys?: string[];
    nfs: NFeParsedData[];
  }) => Promise<
    { ok: true; sessionId: string } | { ok: false; message: string }
  >;
  openOutboundSession: (params: {
    motoristaNome: string;
    placaVeiculo: string;
    auxiliaresIds: string[];
    notaFiscalIds: string[];
  }) => Promise<
    { ok: true; sessionId: string } | { ok: false; message: string }
  >;
  addAuxiliary: (
    sessaoId: string,
    identificador: string,
    senhaOpcional?: string
  ) => Promise<{ ok: boolean; message?: string }>;
  scanBarcode: (
    sessaoId: string,
    codigoBarras: string,
    metodoLeitura?: MetodoLeitura,
    options?: {
      selectedTargetType?: "VOLUME" | "ITEM";
      selectedTargetId?: string;
    }
  ) => Promise<ScanResult>;
  startPhaseTwoBipagem: (
    sessaoId: string
  ) => Promise<{ ok: boolean; message?: string }>;
  addMissingNfToEntrySession: (
    sessaoId: string,
    nf: NFeParsedData
  ) => Promise<{ ok: boolean; message?: string }>;
  attachUnknownBarcodeToPendingNf: (
    sessaoId: string,
    notaFiscalId: string,
    codigoBarras: string
  ) => Promise<{ ok: boolean; message?: string }>;
  retryPendingNfLookup: (
    notaFiscalId: string
  ) => Promise<{ ok: boolean; message?: string }>;
  finishEntrySession: (params: {
    sessaoId: string;
    confirmarDivergencia: boolean;
    observacao?: string;
  }) => Promise<
    | { ok: true; divergente: boolean }
    | {
        ok: false;
        requiresDivergenceConfirm?: boolean;
        missingNfs?: NotaFiscal[];
        message: string;
      }
  >;
  saveAdminReceivingAndDeadline: (params: {
    notaFiscalId: string;
    localizacaoArmazem?: string | null;
    dataLimiteEntrega?: string | null;
    motivo?: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  authorizeDispatch: (notaFiscalIds: string[]) => Promise<{
    ok: boolean;
    count?: number;
    message?: string;
  }>;
  createUser: (params: {
    nome: string;
    email: string;
    perfil: PerfilUsuario;
    role?: RoleUsuario;
    senhaInicial: string;
    permissoes?: Partial<PermissoesUsuario>;
  }) => Promise<{ ok: boolean; message?: string; codigoPessoal?: string }>;
  updateUser: (params: {
    userId: string;
    nome: string;
    perfil: PerfilUsuario;
    role?: RoleUsuario;
    permissoes?: Partial<PermissoesUsuario>;
  }) => Promise<{ ok: boolean; message?: string }>;
  resetUserPassword: (
    userId: string,
    novaSenha: string
  ) => Promise<{ ok: boolean; message?: string }>;
  toggleUserActive: (userId: string) => Promise<{
    ok: boolean;
    ativo?: boolean;
    message?: string;
  }>;
  deleteDeactivatedUser: (userId: string) => Promise<{
    ok: boolean;
    message?: string;
  }>;
  purgeDeactivatedUsers: () => Promise<{
    ok: boolean;
    count?: number;
    message?: string;
  }>;
  updateEmpresaConfig: (params: {
    nomeEmpresa: string;
    cnpj: string;
    enderecoCompleto: string;
    telefoneContato: string;
    emailInstitucional: string;
    logoFile?: File | null;
    removeLogo?: boolean;
  }) => Promise<{ ok: boolean; message?: string }>;
  reopenEntrySession: (
    sessaoId: string
  ) => Promise<{ ok: boolean; message?: string }>;
  removeCargaItemWithAdm: (params: {
    itemId: string;
    motivo: string;
    adminEmail?: string;
    adminPassword?: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  confirmNfItemManually: (
    sessaoId: string,
    itemId: string
  ) => Promise<ScanResult>;
  consultNfeKey: (params: {
    chaveAcesso: string;
    simulateFailure?: boolean;
    allowMockPreset?: boolean;
  }) => Promise<
    | { ok: true; data: NFeParsedData; fonte: string }
    | { ok: false; error: string }
  >;
  importXmlFiles: (files: File[]) => Promise<{
    ok: boolean;
    createdCount: number;
    updatedAndCrossedCount: number;
    crossedItemsTotal: number;
    treeLinkedCount: number;
    pdfFallbackCount: number;
    parsedNfs: NFeParsedData[];
    parsedCtes: CteParsedData[];
    parsedMdfes: MdfeParsedData[];
    errors: string[];
  }>;
}

const WmsContext = createContext<WmsContextValue | null>(null);

async function seedWithHashedPasswords(): Promise<WmsStoreState> {
  const base = createInitialSeedState();
  const defaultHash = await hashPasswordSecure(DEMO_DEFAULT_PASSWORD_HINT);
  return {
    ...base,
    usuarios: base.usuarios.map((u) => ({
      ...u,
      passwordHash: defaultHash,
    })),
  };
}

async function callApiJson<T>(
  url: string,
  payload: unknown,
  method: "POST" | "PATCH" = "POST"
): Promise<{ status: number; data: T }> {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  let data: unknown = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  return { status: res.status, data: data as T };
}

export function WmsProvider({ children }: { children: React.ReactNode }) {
  const dataMode: "prototype" | "supabase" =
    process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE === "supabase"
      ? "supabase"
      : "prototype";

  const [ready, setReady] = useState(false);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [state, setState] = useState<WmsStoreState>(() =>
    dataMode === "supabase" ? EMPTY_WMS_STATE : createInitialSeedState()
  );
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [supabaseUser, setSupabaseUser] = useState<Usuario | null>(null);
  const [showLoginAlertsModal, setShowLoginAlertsModal] = useState(false);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const stateRef = useRef<WmsStoreState>(state);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const persistAndBroadcast = useCallback((next: WmsStoreState) => {
    setState(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      channelRef.current?.postMessage({ type: "STATE_SYNC", payload: next });
    } catch {
      // Ignora erro de quota em modo privado
    }
  }, []);

  const refreshSupabaseState = useCallback(async () => {
    if (dataMode !== "supabase") return;
    try {
      const res = await fetch("/api/wms/state", { cache: "no-store" });
      if (!res.ok) {
        setSupabaseUser(null);
        setState(EMPTY_WMS_STATE);
        const bootRes = await fetch("/api/auth/bootstrap", {
          cache: "no-store",
        });
        if (bootRes.ok) {
          const bootJson = (await bootRes.json()) as {
            needsBootstrap?: boolean;
          };
          setNeedsBootstrap(Boolean(bootJson.needsBootstrap));
        }
        return;
      }

      const json = (await res.json()) as {
        ok: boolean;
        currentUser?: Usuario;
        state?: WmsStoreState;
      };
      if (json.ok && json.currentUser && json.state) {
        setSupabaseUser(json.currentUser);
        setState(json.state);
        setNeedsBootstrap(false);
      } else {
        setSupabaseUser(null);
        setState(EMPTY_WMS_STATE);
      }
    } catch {
      // Mantém estado atual em falha momentânea de rede
    }
  }, [dataMode]);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      if (dataMode === "supabase") {
        await refreshSupabaseState();
        if (!cancelled) setReady(true);
        return;
      }

      let loadedState: WmsStoreState | null = null;
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as WmsStoreState;
          if (parsed && parsed.version === 1 && Array.isArray(parsed.usuarios)) {
            loadedState = {
              ...parsed,
              empresaConfig: parsed.empresaConfig ?? DEFAULT_EMPRESA_CONFIG,
              nfItens: Array.isArray(parsed.nfItens) ? parsed.nfItens : [],
              conferenciaCargaItens: Array.isArray(parsed.conferenciaCargaItens)
                ? parsed.conferenciaCargaItens
                : [],
              mdfeDocumentos: Array.isArray(parsed.mdfeDocumentos)
                ? parsed.mdfeDocumentos
                : [],
              cteDocumentos: Array.isArray(parsed.cteDocumentos)
                ? parsed.cteDocumentos
                : [],
              documentosVinculados: Array.isArray(parsed.documentosVinculados)
                ? parsed.documentosVinculados
                : [],
            };
          }
        }
      } catch {
        loadedState = null;
      }

      if (!loadedState) {
        loadedState = await seedWithHashedPasswords();
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(loadedState));
        } catch {
          // ignore
        }
      } else if (
        loadedState.usuarios.some((u) => u.passwordHash === "pending_demo_init")
      ) {
        const defaultHash = await hashPasswordSecure(DEMO_DEFAULT_PASSWORD_HINT);
        loadedState = {
          ...loadedState,
          usuarios: loadedState.usuarios.map((u) =>
            u.passwordHash === "pending_demo_init"
              ? { ...u, passwordHash: defaultHash }
              : u
          ),
        };
      }

      const savedUserId = sessionStorage.getItem(SESSION_USER_KEY);
      if (!cancelled) {
        setState(loadedState);
        if (savedUserId) {
          const activeUser = loadedState.usuarios.find(
            (u) => u.id === savedUserId && u.ativo
          );
          if (activeUser) {
            setCurrentUserId(activeUser.id);
          } else {
            sessionStorage.removeItem(SESSION_USER_KEY);
          }
        }
        setReady(true);
      }
    }

    void init();

    if (dataMode !== "supabase") {
      if (typeof BroadcastChannel !== "undefined") {
        const ch = new BroadcastChannel(CHANNEL_NAME);
        channelRef.current = ch;
        ch.onmessage = (event) => {
          if (event.data?.type === "STATE_SYNC" && event.data.payload) {
            setState(event.data.payload as WmsStoreState);
          }
        };
      }

      const onStorage = (e: StorageEvent) => {
        if (e.key === STORAGE_KEY && e.newValue) {
          try {
            setState(JSON.parse(e.newValue) as WmsStoreState);
          } catch {
            // ignore
          }
        }
      };
      window.addEventListener("storage", onStorage);

      return () => {
        cancelled = true;
        window.removeEventListener("storage", onStorage);
        channelRef.current?.close();
      };
    }

    return () => {
      cancelled = true;
    };
  }, [dataMode, refreshSupabaseState]);

  // Assinatura Realtime (Postgres Changes) quando conectado ao Supabase
  useEffect(() => {
    if (dataMode !== "supabase" || !supabaseUser) return;

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void refreshSupabaseState();
      }, 280);
    };

    try {
      const supabase = createWmsBrowserClient();
      const schema =
        process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_SCHEMA ||
        "ds_transportes_wms";

      const channel = supabase
        .channel("ds-transportes-wms-live")
        .on(
          "postgres_changes",
          { event: "*", schema },
          () => {
            scheduleRefresh();
          }
        )
        .subscribe();

      const onFocus = () => {
        void refreshSupabaseState();
      };
      window.addEventListener("focus", onFocus);

      // Polling leve de fallback (20s) enquanto aba estiver visível para badge em tempo real
      const pollId = isEscritorioOrAdm(supabaseUser)
        ? setInterval(() => {
            if (
              typeof document === "undefined" ||
              document.visibilityState === "visible"
            ) {
              void refreshSupabaseState();
            }
          }, 20000)
        : null;

      return () => {
        if (debounceTimer) clearTimeout(debounceTimer);
        if (pollId) clearInterval(pollId);
        window.removeEventListener("focus", onFocus);
        void supabase.removeChannel(channel);
      };
    } catch {
      return undefined;
    }
  }, [dataMode, supabaseUser, refreshSupabaseState]);

  const currentUser = useMemo(() => {
    if (dataMode === "supabase") {
      if (!supabaseUser || !supabaseUser.ativo) return null;
      return supabaseUser;
    }
    if (!currentUserId) return null;
    const found = state.usuarios.find(
      (u) => u.id === currentUserId && !u.excluido
    );
    if (!found || !found.ativo) return null;
    return found;
  }, [dataMode, supabaseUser, currentUserId, state.usuarios]);

  useEffect(() => {
    if (dataMode !== "supabase" && currentUserId && !currentUser && ready) {
      sessionStorage.removeItem(SESSION_USER_KEY);
    }
  }, [dataMode, currentUserId, currentUser, ready]);

  const effectiveShowLoginAlertsModal = Boolean(
    currentUser &&
      (isAdmUser(currentUser) ||
        hasPermission(currentUser, "recebimentoPrazos") ||
        hasPermission(currentUser, "estoqueAutorizarEnvio")) &&
      showLoginAlertsModal
  );

  const bootstrapFirstAdmin = useCallback(
    async (params: { nome: string; email: string; password: string }) => {
      if (dataMode !== "supabase") {
        return { ok: false, message: "Disponível apenas no modo Supabase." };
      }
      const { data } = await callApiJson<{ ok: boolean; message?: string }>(
        "/api/auth/bootstrap",
        params
      );
      if (!data.ok) {
        return { ok: false, message: data.message || "Falha ao inicializar." };
      }
      await refreshSupabaseState();
      setShowLoginAlertsModal(true);
      return { ok: true };
    },
    [dataMode, refreshSupabaseState]
  );

  const login = useCallback(
    async (email: string, password: string) => {
      if (dataMode === "supabase") {
        const { data } = await callApiJson<{
          ok: boolean;
          message?: string;
          usuario?: Usuario;
        }>("/api/auth/login", { email, password });

        if (!data.ok) {
          return {
            ok: false as const,
            message: data.message || "Falha ao autenticar no sistema.",
          };
        }

        const resState = await fetch("/api/wms/state", { cache: "no-store" });
        const jsonState = (await resState.json()) as {
          ok: boolean;
          currentUser?: Usuario;
          state?: WmsStoreState;
          message?: string;
        };

        if (!resState.ok || !jsonState.ok || !jsonState.currentUser) {
          return {
            ok: false as const,
            message:
              jsonState.message ||
              "Conta sem vínculo válido no DS Transportes WMS.",
          };
        }

        setSupabaseUser(jsonState.currentUser);
        if (jsonState.state) setState(jsonState.state);
        setNeedsBootstrap(false);
        if (
          isAdmUser(jsonState.currentUser) ||
          hasPermission(jsonState.currentUser, "recebimentoPrazos") ||
          hasPermission(jsonState.currentUser, "estoqueAutorizarEnvio")
        ) {
          setShowLoginAlertsModal(true);
        }
        return { ok: true as const, user: jsonState.currentUser };
      }

      const res = await authenticateUser(state, email, password);
      persistAndBroadcast(res.nextState);
      if (!res.ok) {
        return { ok: false as const, message: res.message };
      }
      sessionStorage.setItem(SESSION_USER_KEY, res.user.id);
      setCurrentUserId(res.user.id);
      if (
        isAdmUser(res.user) ||
        hasPermission(res.user, "recebimentoPrazos") ||
        hasPermission(res.user, "estoqueAutorizarEnvio")
      ) {
        setShowLoginAlertsModal(true);
      }
      return { ok: true as const, user: res.user };
    },
    [dataMode, state, persistAndBroadcast]
  );

  const logout = useCallback(async () => {
    if (typeof window !== "undefined") {
      try {
        for (const k of Object.keys(sessionStorage)) {
          if (k.startsWith("ds-transportes-wms:")) {
            sessionStorage.removeItem(k);
          }
        }
      } catch {
        // ignore storage restrictions
      }
    }

    if (dataMode === "supabase") {
      try {
        await createWmsBrowserClient().auth.signOut();
      } catch {
        // ignore client signout error
      }
      try {
        await fetch("/api/auth/logout", {
          method: "POST",
          cache: "no-store",
        });
      } catch {
        // ignore network error
      }
      setSupabaseUser(null);
      setState(EMPTY_WMS_STATE);
      setShowLoginAlertsModal(false);
      return;
    }

    sessionStorage.removeItem(SESSION_USER_KEY);
    setCurrentUserId(null);
    setShowLoginAlertsModal(false);
  }, [dataMode]);

  const resetDemoDatabase = useCallback(async () => {
    if (dataMode === "supabase") return;
    const fresh = await seedWithHashedPasswords();
    persistAndBroadcast(fresh);
    sessionStorage.removeItem(SESSION_USER_KEY);
    setCurrentUserId(null);
    setShowLoginAlertsModal(false);
  }, [dataMode, persistAndBroadcast]);

  const resolveAuxiliaryCandidate = useCallback(
    async (
      identificador: string
    ): Promise<
      { ok: true; usuario: AuxiliaryCandidate } | { ok: false; message: string }
    > => {
      const clean = identificador.trim();
      if (!clean) {
        return { ok: false, message: "Informe código pessoal ou e-mail." };
      }

      if (dataMode === "supabase") {
        const { data } = await callApiJson<{
          ok: boolean;
          usuario?: AuxiliaryCandidate;
          message?: string;
        }>("/api/wms/sessions/auxiliary", { identificador: clean });

        if (!data.ok || !data.usuario) {
          return {
            ok: false,
            message: data.message || "Auxiliar não encontrado ou inativo.",
          };
        }
        return { ok: true, usuario: data.usuario };
      }

      const target = state.usuarios.find(
        (u) =>
          !u.excluido &&
          (u.codigoPessoal.toUpperCase() === clean.toUpperCase() ||
            u.email.toLowerCase() === clean.toLowerCase())
      );
      if (!target) {
        return {
          ok: false,
          message: "Código pessoal ou e-mail não encontrado.",
        };
      }
      if (!target.ativo) {
        return {
          ok: false,
          message: `${target.nome} (${target.codigoPessoal}) está INATIVO e bloqueado.`,
        };
      }
      if (target.id === currentUser?.id) {
        return {
          ok: false,
          message: "Você já é o conferente principal desta operação.",
        };
      }

      return {
        ok: true,
        usuario: {
          id: target.id,
          nome: target.nome,
          codigoPessoal: target.codigoPessoal,
        },
      };
    },
    [dataMode, state.usuarios, currentUser]
  );

  const openEntrySession = useCallback(
    async (params: {
      motoristaNome: string;
      placaVeiculo: string;
      auxiliaresIds: string[];
      linkedMdfeKeys?: string[];
      nfs: NFeParsedData[];
    }) => {
      if (!currentUser) {
        return { ok: false as const, message: "Usuário não autenticado." };
      }

      if (dataMode === "supabase") {
        const { data } = await callApiJson<{
          ok: boolean;
          sessionId?: string;
          message?: string;
        }>("/api/wms/sessions/entry", params);

        if (!data.ok || !data.sessionId) {
          return {
            ok: false as const,
            message: data.message || "Erro ao iniciar conferência de entrada.",
          };
        }
        await refreshSupabaseState();
        return { ok: true as const, sessionId: data.sessionId };
      }

      const res = createEntrySession(state, currentUser, params);
      if (!res.ok) return res;
      persistAndBroadcast(res.nextState);
      return { ok: true as const, sessionId: res.sessionId };
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const openOutboundSession = useCallback(
    async (params: {
      motoristaNome: string;
      placaVeiculo: string;
      auxiliaresIds: string[];
      notaFiscalIds: string[];
    }) => {
      if (!currentUser) {
        return { ok: false as const, message: "Usuário não autenticado." };
      }

      if (dataMode === "supabase") {
        const { data } = await callApiJson<{
          ok: boolean;
          sessionId?: string;
          message?: string;
        }>("/api/wms/sessions/outbound", params);

        if (!data.ok || !data.sessionId) {
          return {
            ok: false as const,
            message: data.message || "Erro ao iniciar conferência de saída.",
          };
        }
        await refreshSupabaseState();
        return { ok: true as const, sessionId: data.sessionId };
      }

      const res = createOutboundSession(state, currentUser, params);
      if (!res.ok) return res;
      persistAndBroadcast(res.nextState);
      return { ok: true as const, sessionId: res.sessionId };
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const addAuxiliary = useCallback(
    async (sessaoId: string, identificador: string, senhaOpcional?: string) => {
      if (!currentUser) return { ok: false, message: "Não autenticado." };

      if (dataMode === "supabase") {
        const { data } = await callApiJson<{ ok: boolean; message?: string }>(
          "/api/wms/sessions/auxiliary",
          { sessaoId, identificador }
        );
        if (!data.ok) return { ok: false, message: data.message };
        await refreshSupabaseState();
        return { ok: true };
      }

      const res = await addAuxiliaryToSession(
        state,
        currentUser,
        sessaoId,
        identificador,
        senhaOpcional
      );
      if (!res.ok) return { ok: false, message: res.message };
      persistAndBroadcast(res.nextState);
      return { ok: true };
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const scanBarcode = useCallback(
    async (
      sessaoId: string,
      codigoBarras: string,
      metodoLeitura: MetodoLeitura = "CAMERA",
      options?: {
        selectedTargetType?: "VOLUME" | "ITEM";
        selectedTargetId?: string;
      }
    ): Promise<ScanResult> => {
      if (!currentUser) {
        return {
          ok: false,
          code: "UNAUTHORIZED",
          message: "Sessão expirada ou usuário inativo.",
        };
      }

      if (dataMode === "supabase") {
        const { data } = await callApiJson<
          ScanResult & {
            meta?: {
              nfId?: string;
              numeroNf?: string;
              conferenteCodigo?: string;
            };
          }
        >("/api/wms/scan", {
          sessaoId,
          codigoBarras,
          metodoLeitura,
          selectedTargetType: options?.selectedTargetType,
          selectedTargetId: options?.selectedTargetId,
        });

        const matchedNf = data.meta?.nfId
          ? stateRef.current.notasFiscais.find((n) => n.id === data.meta?.nfId)
          : undefined;

        if (data.ok || data.code !== "AMBIGUOUS_MATCH") {
          await refreshSupabaseState();
        }

        return {
          ok: Boolean(data.ok),
          code: data.code || (data.ok ? "SCANNED" : "INVALID_STATE"),
          scanKind: data.scanKind,
          matchLayer: data.matchLayer,
          requerRevisao: data.requerRevisao,
          candidates: data.candidates,
          message: data.message || "Falha ao processar bipagem.",
          nfCompleta: data.nfCompleta,
          notaFiscal:
            matchedNf ??
            (data.meta?.numeroNf
              ? ({
                  id: data.meta.nfId ?? "",
                  numeroNf: data.meta.numeroNf,
                } as NotaFiscal)
              : undefined),
          bipagem: data.ok
            ? ({
                conferenteCodigo:
                  currentUser.codigoPessoal ||
                  data.meta?.conferenteCodigo ||
                  "ADM",
              } as ScanResult["bipagem"])
            : undefined,
        };
      }

      const { result, nextState } = processAtomicScan(state, currentUser, {
        sessaoId,
        codigoBarras,
        metodoLeitura,
        selectedTargetType: options?.selectedTargetType,
        selectedTargetId: options?.selectedTargetId,
      });
      if (result.code !== "AMBIGUOUS_MATCH") {
        persistAndBroadcast(nextState);
      }
      return result;
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const startPhaseTwoBipagem = useCallback(
    async (sessaoId: string) => {
      if (!currentUser) return { ok: false, message: "Não autenticado." };

      if (dataMode === "supabase") {
        const { data } = await callApiJson<{ ok: boolean; message?: string }>(
          "/api/wms/sessions/phase2",
          { sessaoId }
        );
        if (!data.ok) return { ok: false, message: data.message };
        await refreshSupabaseState();
        return { ok: true };
      }

      const res = confirmEntryPhaseTwoStart(state, currentUser, sessaoId);
      if (!res.ok) return { ok: false, message: res.message };
      persistAndBroadcast(res.nextState);
      return { ok: true };
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const addMissingNfToEntrySession = useCallback(
    async (sessaoId: string, nf: NFeParsedData) => {
      if (!currentUser) return { ok: false, message: "Não autenticado." };

      if (dataMode === "supabase") {
        const { data } = await callApiJson<{ ok: boolean; message?: string }>(
          "/api/wms/sessions/add-nf",
          { sessaoId, nf }
        );
        if (!data.ok) return { ok: false, message: data.message };
        await refreshSupabaseState();
        return { ok: true };
      }

      const res = appendNfToEntrySessionState(state, currentUser, { sessaoId, nf });
      if (!res.ok) return { ok: false, message: res.message };
      persistAndBroadcast(res.nextState);
      return { ok: true };
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const attachUnknownBarcodeToPendingNf = useCallback(
    async (sessaoId: string, notaFiscalId: string, codigoBarras: string) => {
      if (!currentUser) return { ok: false, message: "Não autenticado." };

      if (dataMode === "supabase") {
        const { data } = await callApiJson<ScanResult>("/api/wms/scan", {
          sessaoId,
          codigoBarras,
          metodoLeitura: "CAMERA",
          attachPendingNfId: notaFiscalId,
        });
        await refreshSupabaseState();
        return { ok: Boolean(data.ok), message: data.message };
      }

      const res = createPendingNFVolumesForUnknownBarcode(state, currentUser, {
        sessaoId,
        notaFiscalId,
        codigoBarras,
      });
      if (!res.ok) return { ok: false, message: res.message };
      persistAndBroadcast(res.nextState);
      return { ok: true };
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const retryPendingNfLookup = useCallback(
    async (notaFiscalId: string) => {
      if (!currentUser) return { ok: false, message: "Não autenticado." };

      if (dataMode === "supabase") {
        const { data } = await callApiJson<{ ok: boolean; message?: string }>(
          "/api/wms/receiving",
          { action: "retryLookup", notaFiscalId }
        );
        if (!data.ok) return { ok: false, message: data.message };
        await refreshSupabaseState();
        return { ok: true };
      }

      const res = retrySefazLookupForPendingNf(state, currentUser, notaFiscalId);
      if (!res.ok) return { ok: false, message: res.message };
      persistAndBroadcast(res.nextState);
      return { ok: true };
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const finishEntrySession = useCallback(
    async (params: {
      sessaoId: string;
      confirmarDivergencia: boolean;
      observacao?: string;
    }) => {
      if (!currentUser) {
        return { ok: false as const, message: "Não autenticado." };
      }

      if (dataMode === "supabase") {
        const { data } = await callApiJson<{
          ok: boolean;
          divergente?: boolean;
          requiresDivergenceConfirm?: boolean;
          missingNfs?: NotaFiscal[];
          message?: string;
        }>("/api/wms/sessions/finalize", params);

        if (data.ok) {
          await refreshSupabaseState();
          return { ok: true as const, divergente: Boolean(data.divergente) };
        }
        return {
          ok: false as const,
          requiresDivergenceConfirm: data.requiresDivergenceConfirm,
          missingNfs: data.missingNfs,
          message: data.message || "Falha ao encerrar conferência.",
        };
      }

      const res = finalizeEntrySession(state, currentUser, params);
      if (res.ok) {
        persistAndBroadcast(res.nextState);
        return { ok: true as const, divergente: res.divergente };
      }
      return res;
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const saveAdminReceivingAndDeadline = useCallback(
    async (params: {
      notaFiscalId: string;
      localizacaoArmazem?: string | null;
      dataLimiteEntrega?: string | null;
      motivo?: string;
    }) => {
      if (!currentUser) return { ok: false, message: "Não autenticado." };

      if (dataMode === "supabase") {
        const { data } = await callApiJson<{ ok: boolean; message?: string }>(
          "/api/wms/receiving",
          {
            notaFiscalId: params.notaFiscalId,
            localizacaoArmazem: params.localizacaoArmazem,
            dataLimiteEntrega: params.dataLimiteEntrega,
            motivoAlteracao: params.motivo,
          }
        );
        if (!data.ok) return { ok: false, message: data.message };
        await refreshSupabaseState();
        return { ok: true };
      }

      const res = confirmAdminStorageAndDeadline(state, currentUser, params);
      if (!res.ok) return { ok: false, message: res.message };
      persistAndBroadcast(res.nextState);
      return { ok: true };
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const authorizeDispatch = useCallback(
    async (notaFiscalIds: string[]) => {
      if (!currentUser) return { ok: false, message: "Não autenticado." };

      if (dataMode === "supabase") {
        const { data } = await callApiJson<{
          ok: boolean;
          count?: number;
          message?: string;
        }>("/api/wms/authorize", { notaFiscalIds });

        if (!data.ok) return { ok: false, message: data.message };
        await refreshSupabaseState();
        return { ok: true, count: data.count };
      }

      const res = authorizeNfsForDispatch(state, currentUser, notaFiscalIds);
      if (!res.ok) return { ok: false, message: res.message };
      persistAndBroadcast(res.nextState);
      return { ok: true, count: res.count };
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const createUser = useCallback(
    async (params: {
      nome: string;
      email: string;
      perfil: PerfilUsuario;
      role?: RoleUsuario;
      senhaInicial: string;
      permissoes?: Partial<PermissoesUsuario>;
    }) => {
      if (!currentUser) return { ok: false, message: "Não autenticado." };

      if (dataMode === "supabase") {
        const payload = {
          ...params,
          role: params.role ?? perfilToRole(params.perfil),
        };
        const { data } = await callApiJson<{
          ok: boolean;
          codigoPessoal?: string;
          message?: string;
        }>("/api/wms/users", payload);

        if (!data.ok) return { ok: false, message: data.message };
        await refreshSupabaseState();
        return { ok: true, codigoPessoal: data.codigoPessoal };
      }

      const res = await createManagedUser(state, currentUser, params);
      if (!res.ok) return { ok: false, message: res.message };
      persistAndBroadcast(res.nextState);
      return { ok: true, codigoPessoal: res.created.codigoPessoal };
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const updateUser = useCallback(
    async (params: {
      userId: string;
      nome: string;
      perfil: PerfilUsuario;
      role?: RoleUsuario;
      permissoes?: Partial<PermissoesUsuario>;
    }) => {
      if (!currentUser) return { ok: false, message: "Não autenticado." };

      if (dataMode === "supabase") {
        const { data } = await callApiJson<{ ok: boolean; message?: string }>(
          "/api/wms/users",
          {
            action: "update",
            ...params,
            role: params.role ?? perfilToRole(params.perfil),
          },
          "PATCH"
        );
        if (!data.ok) return { ok: false, message: data.message };
        await refreshSupabaseState();
        return { ok: true };
      }

      const res = updateManagedUser(state, currentUser, params);
      if (!res.ok) return { ok: false, message: res.message };
      persistAndBroadcast(res.nextState);
      return { ok: true };
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const resetUserPassword = useCallback(
    async (userId: string, novaSenha: string) => {
      if (!currentUser) return { ok: false, message: "Não autenticado." };

      if (dataMode === "supabase") {
        const { data } = await callApiJson<{ ok: boolean; message?: string }>(
          "/api/wms/users",
          { action: "resetPassword", userId, novaSenha },
          "PATCH"
        );
        if (!data.ok) return { ok: false, message: data.message };
        await refreshSupabaseState();
        return { ok: true };
      }

      const res = await resetManagedUserPassword(state, currentUser, {
        userId,
        novaSenha,
      });
      if (!res.ok) return { ok: false, message: res.message };
      persistAndBroadcast(res.nextState);
      return { ok: true };
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const toggleUserActive = useCallback(
    async (userId: string) => {
      if (!currentUser) return { ok: false, message: "Não autenticado." };

      if (dataMode === "supabase") {
        const { data } = await callApiJson<{
          ok: boolean;
          ativo?: boolean;
          message?: string;
        }>("/api/wms/users", { action: "toggleActive", userId }, "PATCH");

        if (!data.ok) return { ok: false, message: data.message };
        await refreshSupabaseState();
        return { ok: true, ativo: data.ativo };
      }

      const res = toggleUserActiveSoftDelete(state, currentUser, userId);
      if (!res.ok) return { ok: false, message: res.message };
      persistAndBroadcast(res.nextState);
      return { ok: true, ativo: res.ativo };
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const deleteDeactivatedUser = useCallback(
    async (userId: string) => {
      if (!currentUser) return { ok: false, message: "Não autenticado." };

      if (dataMode === "supabase") {
        const { data } = await callApiJson<{
          ok: boolean;
          message?: string;
        }>(
          "/api/wms/users",
          { action: "deleteDeactivated", userId },
          "PATCH"
        );

        if (!data.ok) return { ok: false, message: data.message };
        await refreshSupabaseState();
        return { ok: true };
      }

      const res = deleteDeactivatedManagedUser(state, currentUser, userId);
      if (!res.ok) return { ok: false, message: res.message };
      persistAndBroadcast(res.nextState);
      return { ok: true };
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const purgeDeactivatedUsers = useCallback(async () => {
    if (!currentUser) return { ok: false, message: "Não autenticado." };

    if (dataMode === "supabase") {
      const { data } = await callApiJson<{
        ok: boolean;
        count?: number;
        message?: string;
      }>("/api/wms/users", { action: "purgeDeactivated" }, "PATCH");

      if (!data.ok) return { ok: false, message: data.message };
      await refreshSupabaseState();
      return { ok: true, count: data.count };
    }

    const res = purgeAllDeactivatedManagedUsers(state, currentUser);
    if (!res.ok) return { ok: false, message: res.message };
    persistAndBroadcast(res.nextState);
    return { ok: true, count: res.count };
  }, [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]);

  const updateEmpresaConfig = useCallback(
    async (params: {
      nomeEmpresa: string;
      cnpj: string;
      enderecoCompleto: string;
      telefoneContato: string;
      emailInstitucional: string;
      logoFile?: File | null;
      removeLogo?: boolean;
    }) => {
      if (!currentUser) return { ok: false, message: "Não autenticado." };

      if (dataMode === "supabase") {
        const fd = new FormData();
        fd.append("nomeEmpresa", params.nomeEmpresa);
        fd.append("cnpj", params.cnpj);
        fd.append("enderecoCompleto", params.enderecoCompleto);
        fd.append("telefoneContato", params.telefoneContato);
        fd.append("emailInstitucional", params.emailInstitucional);
        if (params.removeLogo) {
          fd.append("removeLogo", "true");
        }
        if (params.logoFile) {
          fd.append("logo", params.logoFile);
        }

        const res = await fetch("/api/wms/company", {
          method: "POST",
          body: fd,
        });
        const data = (await res.json()) as { ok: boolean; message?: string };
        if (!res.ok || !data.ok) {
          return {
            ok: false,
            message: data.message || "Falha ao atualizar dados da empresa.",
          };
        }
        await refreshSupabaseState();
        return { ok: true };
      }

      let logoUrl: string | null | undefined = undefined;
      if (params.removeLogo) {
        logoUrl = null;
      } else if (params.logoFile) {
        logoUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () => reject(new Error("Falha ao ler logo."));
          reader.readAsDataURL(params.logoFile!);
        });
      }

      const res = updateEmpresaConfigState(state, currentUser, {
        ...params,
        logoUrl,
      });
      if (!res.ok) return { ok: false, message: res.message };
      persistAndBroadcast(res.nextState);
      return { ok: true };
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const reopenEntrySession = useCallback(
    async (sessaoId: string) => {
      if (!currentUser) return { ok: false, message: "Não autenticado." };

      if (dataMode === "supabase") {
        const { data } = await callApiJson<{
          ok: boolean;
          message?: string;
        }>("/api/wms/sessions/reopen", { sessaoId });
        if (!data.ok) return { ok: false, message: data.message };
        await refreshSupabaseState();
        return { ok: true };
      }

      const res = reopenEntrySessionEngine(state, currentUser, sessaoId);
      if (!res.ok) return { ok: false, message: res.message };
      persistAndBroadcast(res.nextState);
      return { ok: true };
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const removeCargaItemWithAdm = useCallback(
    async (params: {
      itemId: string;
      motivo: string;
      adminEmail?: string;
      adminPassword?: string;
    }) => {
      if (!currentUser) return { ok: false, message: "Não autenticado." };

      if (dataMode === "supabase") {
        const { data } = await callApiJson<{
          ok: boolean;
          message?: string;
        }>("/api/wms/carga-items", params);
        if (!data.ok) return { ok: false, message: data.message };
        await refreshSupabaseState();
        return { ok: true, message: data.message };
      }

      const res = await removeCargaItemWithAdminAuth(state, currentUser, params);
      if (!res.ok) return { ok: false, message: res.message };
      persistAndBroadcast(res.nextState);
      return { ok: true, message: res.message };
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const confirmNfItemManually = useCallback(
    async (sessaoId: string, itemId: string): Promise<ScanResult> => {
      if (!currentUser) {
        return {
          ok: false,
          code: "UNAUTHORIZED",
          message: "Sessão expirada ou usuário inativo.",
        };
      }

      if (dataMode === "supabase") {
        const { data } = await callApiJson<
          ScanResult & {
            meta?: {
              nfId?: string;
              numeroNf?: string;
              conferenteCodigo?: string;
            };
          }
        >("/api/wms/scan", {
          sessaoId,
          itemId,
          confirmacaoManual: true,
          metodoLeitura: "CAMERA",
        });

        await refreshSupabaseState();

        return {
          ok: Boolean(data.ok),
          code: data.code || (data.ok ? "SCANNED" : "INVALID_STATE"),
          scanKind: "ITEM_PRODUTO",
          message: data.message || "Falha na confirmação manual.",
          nfCompleta: data.nfCompleta,
          bipagem: data.ok
            ? ({
                conferenteCodigo:
                  currentUser.codigoPessoal ||
                  data.meta?.conferenteCodigo ||
                  "ADM",
              } as ScanResult["bipagem"])
            : undefined,
        };
      }

      const { result, nextState } = processAtomicScan(state, currentUser, {
        sessaoId,
        itemId,
        confirmacaoManual: true,
        metodoLeitura: "CAMERA",
      });
      persistAndBroadcast(nextState);
      return result;
    },
    [dataMode, currentUser, state, persistAndBroadcast, refreshSupabaseState]
  );

  const consultNfeKey = useCallback(
    async (params: {
      chaveAcesso: string;
      simulateFailure?: boolean;
      allowMockPreset?: boolean;
    }) => {
      const check = validarChaveNFe(params.chaveAcesso);
      if (!check.valid) {
        return { ok: false as const, error: check.error };
      }

      if (dataMode !== "supabase") {
        const existingNf = state.notasFiscais.find(
          (n) => n.chaveAcesso === check.chaveLimpa && n.ativo
        );
        if (
          existingNf &&
          existingNf.origemDados !== "PENDENTE_XML" &&
          existingNf.origemDados !== "PENDENTE_CONSULTA" &&
          existingNf.statusConsulta !== "PENDENTE_XML"
        ) {
          const nfItems = state.nfItens.filter(
            (i) => i.nfId === existingNf.id && i.ativo
          );
          const nfVols = state.volumes.filter(
            (v) => v.notaFiscalId === existingNf.id && v.ativo
          );
          return {
            ok: true as const,
            fonte: "BANCO_XML",
            data: {
              chaveAcesso: existingNf.chaveAcesso,
              validaDigito: true,
              ufEmitente: existingNf.ufEmitente,
              aammEmissao: existingNf.aammEmissao,
              emitenteCnpj: existingNf.emitenteCnpj,
              modelo: check.modelo,
              serie: existingNf.serie,
              numeroNf: existingNf.numeroNf,
              dataEmissao: existingNf.dataEmissao ?? null,
              emitenteRazaoSocial: existingNf.emitenteRazaoSocial,
              emitenteNomeFantasia: existingNf.emitenteNomeFantasia ?? null,
              destinatarioNome: existingNf.destinatarioNome,
              destinatarioDocumento: existingNf.destinatarioDocumento,
              destinatarioCidade: existingNf.destinatarioCidade,
              destinatarioUf: existingNf.destinatarioUf,
              quantidadeVolumesEsperada: existingNf.quantidadeVolumesEsperada,
              codigosVolumes: nfVols.map((v) => v.codigoBarras),
              transportadoraCnpj: existingNf.transportadoraCnpj ?? null,
              transportadoraNome: existingNf.transportadoraNome ?? null,
              dsTransportesConstaNaNota:
                existingNf.dsTransportesConstaNaNota ?? null,
              itens: nfItems.map((i) => ({
                cProd: i.cProd,
                cEan: i.cEan,
                cEanTrib: i.cEanTrib,
                xProd: i.xProd,
                uCom: i.uCom,
                qCom: i.qCom,
              })),
              origemDados: existingNf.origemDados,
              statusConsulta: existingNf.statusConsulta ?? "COMPLETA",
              nfExistenteId: existingNf.id,
            } satisfies NFeParsedData,
          };
        }
      }

      const { status: httpStatus, data } = await callApiJson<{
        ok: boolean;
        fonte?: string;
        data?: NFeParsedData;
        error?: string;
      }>("/api/nfe/consultar", params);

      if (httpStatus >= 400 || !data.ok || !data.data) {
        return {
          ok: false as const,
          error: data.error || "Não foi possível consultar a NF-e.",
        };
      }

      if (dataMode === "supabase") {
        await refreshSupabaseState();
      } else if (currentUser) {
        const updated = preRegisterConsultedNfeState(state, currentUser, data.data);
        if (updated !== state) {
          persistAndBroadcast(updated);
        }
      }

      return {
        ok: true as const,
        fonte: data.fonte || "PENDENTE_XML",
        data: data.data,
      };
    },
    [
      dataMode,
      currentUser,
      state,
      persistAndBroadcast,
      refreshSupabaseState,
    ]
  );

  const importXmlFiles = useCallback(
    async (files: File[]) => {
      if (!currentUser) {
        return {
          ok: false,
          createdCount: 0,
          updatedAndCrossedCount: 0,
          crossedItemsTotal: 0,
          treeLinkedCount: 0,
          pdfFallbackCount: 0,
          parsedNfs: [],
          parsedCtes: [],
          parsedMdfes: [],
          errors: ["Usuário não autenticado."],
        };
      }

      const fd = new FormData();
      if (state.empresaConfig.cnpj) {
        fd.append("companyCnpj", state.empresaConfig.cnpj);
      }
      for (const f of files) {
        fd.append("files", f);
      }

      const res = await fetch("/api/nfe/import-xml", {
        method: "POST",
        body: fd,
      });

      const json = (await res.json()) as {
        ok: boolean;
        message?: string;
        results?: Array<{
          fileName: string;
          ok: boolean;
          docType?: "NFE" | "CTE" | "MDFE";
          sourceType?: "XML" | "PDF_FALLBACK";
          action?: string;
          crossedItemsCount?: number;
          data?: NFeParsedData;
          cteData?: CteParsedData;
          mdfeData?: MdfeParsedData;
          error?: string;
        }>;
      };

      const itemResults = json.results ?? [];
      const errors = itemResults
        .filter((r) => !r.ok)
        .map((r) => `${r.fileName}: ${r.error || "Documento fiscal inválido."}`);
      if (json.message && errors.length === 0 && !json.ok) {
        errors.push(json.message);
      }

      const parsedNfs = itemResults
        .filter((r): r is typeof r & { data: NFeParsedData } =>
          Boolean(r.ok && r.data)
        )
        .map((r) => r.data);

      const parsedCtes = itemResults
        .filter((r): r is typeof r & { cteData: CteParsedData } =>
          Boolean(r.ok && r.cteData)
        )
        .map((r) => r.cteData);

      const parsedMdfes = itemResults
        .filter((r): r is typeof r & { mdfeData: MdfeParsedData } =>
          Boolean(r.ok && r.mdfeData)
        )
        .map((r) => r.mdfeData);

      const pdfFallbackCount = itemResults.filter(
        (r) => r.ok && r.sourceType === "PDF_FALLBACK"
      ).length;

      const anySuccess =
        parsedNfs.length > 0 || parsedCtes.length > 0 || parsedMdfes.length > 0;

      if (dataMode === "supabase") {
        await refreshSupabaseState();
        return {
          ok: anySuccess,
          createdCount: itemResults.filter((r) => r.action === "CREATED").length,
          updatedAndCrossedCount: itemResults.filter(
            (r) => r.action === "UPDATED_CROSS_MATCHED"
          ).length,
          crossedItemsTotal: itemResults.reduce(
            (acc, r) => acc + (r.crossedItemsCount ?? 0),
            0
          ),
          treeLinkedCount: itemResults.filter((r) => r.action === "TREE_LINKED")
            .length,
          pdfFallbackCount,
          parsedNfs,
          parsedCtes,
          parsedMdfes,
          errors,
        };
      }

      if (anySuccess) {
        const batch = importUnifiedDocumentsBatchState(state, currentUser, {
          mdfes: parsedMdfes,
          ctes: parsedCtes,
          nfs: parsedNfs,
        });
        persistAndBroadcast(batch.nextState);
        return {
          ok: true,
          createdCount: batch.createdCount,
          updatedAndCrossedCount: batch.updatedAndCrossedCount,
          crossedItemsTotal: batch.crossedItemsTotal,
          treeLinkedCount: batch.treeLinkedCount,
          pdfFallbackCount,
          parsedNfs,
          parsedCtes,
          parsedMdfes,
          errors,
        };
      }

      return {
        ok: false,
        createdCount: 0,
        updatedAndCrossedCount: 0,
        crossedItemsTotal: 0,
        treeLinkedCount: 0,
        pdfFallbackCount: 0,
        parsedNfs: [],
        parsedCtes: [],
        parsedMdfes: [],
        errors,
      };
    },
    [currentUser, dataMode, state, persistAndBroadcast, refreshSupabaseState]
  );

  const value: WmsContextValue = useMemo(
    () => ({
      ready,
      dataMode,
      needsBootstrap,
      state,
      currentUser,
      showLoginAlertsModal: effectiveShowLoginAlertsModal,
      setShowLoginAlertsModal,
      refreshSupabaseState,
      bootstrapFirstAdmin,
      login,
      logout,
      resetDemoDatabase,
      resolveAuxiliaryCandidate,
      openEntrySession,
      openOutboundSession,
      addAuxiliary,
      scanBarcode,
      startPhaseTwoBipagem,
      addMissingNfToEntrySession,
      attachUnknownBarcodeToPendingNf,
      retryPendingNfLookup,
      finishEntrySession,
      saveAdminReceivingAndDeadline,
      authorizeDispatch,
      createUser,
      updateUser,
      resetUserPassword,
      toggleUserActive,
      deleteDeactivatedUser,
      purgeDeactivatedUsers,
      updateEmpresaConfig,
      reopenEntrySession,
      removeCargaItemWithAdm,
      confirmNfItemManually,
      consultNfeKey,
      importXmlFiles,
    }),
    [
      ready,
      dataMode,
      needsBootstrap,
      state,
      currentUser,
      effectiveShowLoginAlertsModal,
      refreshSupabaseState,
      bootstrapFirstAdmin,
      login,
      logout,
      resetDemoDatabase,
      resolveAuxiliaryCandidate,
      openEntrySession,
      openOutboundSession,
      addAuxiliary,
      scanBarcode,
      startPhaseTwoBipagem,
      addMissingNfToEntrySession,
      attachUnknownBarcodeToPendingNf,
      retryPendingNfLookup,
      finishEntrySession,
      saveAdminReceivingAndDeadline,
      authorizeDispatch,
      createUser,
      updateUser,
      resetUserPassword,
      toggleUserActive,
      deleteDeactivatedUser,
      purgeDeactivatedUsers,
      updateEmpresaConfig,
      reopenEntrySession,
      removeCargaItemWithAdm,
      confirmNfItemManually,
      consultNfeKey,
      importXmlFiles,
    ]
  );

  return <WmsContext.Provider value={value}>{children}</WmsContext.Provider>;
}

export function useWms() {
  const ctx = useContext(WmsContext);
  if (!ctx) {
    throw new Error("useWms deve ser usado dentro de <WmsProvider>.");
  }
  return ctx;
}
