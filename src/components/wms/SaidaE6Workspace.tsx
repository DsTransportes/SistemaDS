"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowLeftRight,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Lock,
  MapPin,
  Plus,
  RefreshCw,
  RotateCcw,
  Route as RouteIcon,
  ScanBarcode,
  ShieldAlert,
  Truck,
  UserCheck,
  UserPlus,
  X,
  Zap,
} from "lucide-react";
import { useWms } from "@/components/providers/WmsProvider";
import {
  BarcodeCameraScanner,
  type SimulatedBarcodeOption,
} from "@/components/scanner/BarcodeCameraScanner";
import { ShakeFeedback, TactileButton } from "@/components/ux/TactileButton";
import {
  playE6ExceptionBuzz,
  playE6SuccessBeep,
  playE6UndoTone,
} from "@/lib/audio";
import { formatDateTimeBR } from "@/lib/nfe-parser";
import {
  normalizeDriverNamePostel,
  normalizeMatchKeyPostel,
  normalizePlatePostel,
  sanitizeBarcodeOrKeyPostel,
} from "@/lib/postel";
import {
  hasAnyAdminPermission,
  hasPermission,
  isMasterAdminUser,
} from "@/lib/security/permissions";
import { createWmsBrowserClient } from "@/lib/supabase/client";
import type {
  LogExcecaoSaidaE6,
  MotoristaCadastro,
  RotaExpedicao,
  SaidaE6EstornoResponse,
  SaidaE6ScanResponse,
} from "@/types/wms";

const E6_DEBOUNCE_MS = 1750;
const OK_BORDER_DURATION_MS = 380;
const EXCEPTION_BORDER_DURATION_MS = 300;

interface SessionScanRow {
  localId: string;
  kind: "OK" | "EXCECAO" | "ESTORNO";
  codigoItem: string;
  timestamp: string;
  movimentacaoId?: string | null;
  excecaoId?: string | null;
  entradaId?: string | null;
  chaveNfeOrigem?: string | null;
  saldoRestante?: number | null;
  motivo?: "SEM_ENTRADA" | "SALDO_ZERADO" | null;
  estornoDeLocalId?: string | null;
  reversed?: boolean;
  detalhe: string;
  operadorLabel: string;
}

interface TopMiniToast {
  id: number;
  tone: "exception" | "undo" | "info";
  text: string;
}

interface ProtoStockLot {
  entradaId: string;
  codigoNorm: string;
  altNorm: string | null;
  chaveNfe: string;
  cidadeUf: string;
  saldo: number;
  dataEntrada: string;
}

interface SaidaE6WorkspaceProps {
  showAdminExceptionsQueue?: boolean;
}

function formatNfOrigemShort(chave?: string | null): string {
  if (!chave || chave.length < 34) return chave || "Sem NF vinculada";
  const numeroNf = Number(chave.slice(25, 34)) || chave.slice(25, 34);
  return `NF ${numeroNf} (…${chave.slice(-6)})`;
}

function normalizeCidadeUfDisplay(raw: string): string {
  const clean = sanitizeBarcodeOrKeyPostel(raw)
    .replace(/\s*[-–|]\s*([A-Za-z]{2})$/, "/$1")
    .replace(/\s*\/\s*/, "/");
  const parts = clean.split("/");
  if (parts.length >= 2) {
    const city = normalizeDriverNamePostel(parts.slice(0, -1).join(" "));
    const uf = parts[parts.length - 1]
      .replace(/[^A-Za-z]/g, "")
      .toUpperCase()
      .slice(0, 2);
    if (city && uf.length === 2) return `${city}/${uf}`;
  }
  return normalizeDriverNamePostel(clean);
}

export function SaidaE6Workspace({
  showAdminExceptionsQueue = false,
}: SaidaE6WorkspaceProps) {
  const { dataMode, state, currentUser, refreshSupabaseState } = useWms();

  // Metadados Supabase vs extensões locais de protótipo
  const [supabaseRotas, setSupabaseRotas] = useState<RotaExpedicao[]>([]);
  const [supabaseMotoristas, setSupabaseMotoristas] = useState<MotoristaCadastro[]>([]);
  const [supabaseCities, setSupabaseCities] = useState<string[]>([]);
  const [supabaseStockSummary, setSupabaseStockSummary] = useState<
    Record<string, { itens: number; saldoTotal: number }>
  >({});
  const [addedProtoRotas, setAddedProtoRotas] = useState<RotaExpedicao[]>([]);
  const [addedProtoMotoristas, setAddedProtoMotoristas] = useState<
    MotoristaCadastro[]
  >([]);
  const [protoLotSaldoOverrides, setProtoLotSaldoOverrides] = useState<
    Record<string, number>
  >({});
  const [adminExceptions, setAdminExceptions] = useState<LogExcecaoSaidaE6[]>(
    []
  );
  const [loadingMeta, setLoadingMeta] = useState(false);

  // Cabeçalho obrigatório da sessão E6
  const [headerMode, setHeaderMode] = useState<"ROTA" | "CIDADE_UF">("CIDADE_UF");
  const [selectedRotaId, setSelectedRotaId] = useState("");
  const [cidadeUfInput, setCidadeUfInput] = useState("");
  const [selectedMotoristaId, setSelectedMotoristaId] = useState("");
  const [cargaVeiculo, setCargaVeiculo] = useState("");
  const [sessionHeaderLocked, setSessionHeaderLocked] = useState(false);
  const [headerError, setHeaderError] = useState<string | null>(null);

  // Cadastros rápidos inline no cabeçalho (sem modal bloqueante)
  const [showNewDriver, setShowNewDriver] = useState(false);
  const [newDriverName, setNewDriverName] = useState("");
  const [newDriverPlate, setNewDriverPlate] = useState("");
  const [savingDriver, setSavingDriver] = useState(false);

  const [showNewRoute, setShowNewRoute] = useState(false);
  const [newRouteName, setNewRouteName] = useState("");
  const [newRouteCity, setNewRouteCity] = useState("");
  const [newRoutePlate, setNewRoutePlate] = useState("");
  const [savingRoute, setSavingRoute] = useState(false);

  // Estado da leitura contínua
  const [usbInput, setUsbInput] = useState("");
  const [scanningCount, setScanningCount] = useState(0);
  const [undoing, setUndoing] = useState(false);
  const [debounceBanner, setDebounceBanner] = useState<string | null>(null);
  const [studioPulse, setStudioPulse] = useState<"ok" | "exception" | null>(null);
  const [pulseSeq, setPulseSeq] = useState(0);
  const [miniToast, setMiniToast] = useState<TopMiniToast | null>(null);
  const [sessionHistory, setSessionHistory] = useState<SessionScanRow[]>([]);
  const [latestStatusLine, setLatestStatusLine] = useState<{
    tone: "ok" | "exception" | "undo";
    title: string;
    detail: string;
  } | null>(null);

  const lastAcceptedScanRef = useRef<{ code: string; at: number }>({
    code: "",
    at: 0,
  });
  const pulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const usbInputRef = useRef<HTMLInputElement | null>(null);

  // ADM queue controls (quando showAdminExceptionsQueue === true)
  const [resolvingExcId, setResolvingExcId] = useState<string | null>(null);
  const [excResolutionKey, setExcResolutionKey] = useState("");
  const [excResolutionNote, setExcResolutionNote] = useState("");

  const canCreateRoute = Boolean(
    isMasterAdminUser(currentUser) ||
      currentUser?.perfil === "ADMIN" ||
      hasPermission(currentUser, "estoqueAutorizarEnvio")
  );
  const isAdmOperator = Boolean(
    isMasterAdminUser(currentUser) ||
      currentUser?.perfil === "ADMIN" ||
      hasAnyAdminPermission(currentUser)
  );

  // Seed puro para o modo protótipo local (sem setState em useEffect nem refs em render)
  const initialProtoData = useMemo(() => {
    if (dataMode === "supabase") {
      return {
        rotas: [] as RotaExpedicao[],
        motoristas: [] as MotoristaCadastro[],
        cities: [] as string[],
        summary: {} as Record<string, { itens: number; saldoTotal: number }>,
        lots: [] as ProtoStockLot[],
      };
    }

    const cities = Array.from(
      new Set(
        state.notasFiscais
          .filter((n) => n.ativo)
          .map((n) => `${n.destinatarioCidade}/${n.destinatarioUf}`)
      )
    ).sort((a, b) => a.localeCompare(b, "pt-BR"));

    const protoRoutes: RotaExpedicao[] = cities.map((city, idx) => ({
      id: `proto-rota-${idx + 1}`,
      codigo: `RT-0${idx + 1}`,
      nome: `Rota ${city}`,
      cidadeUf: city,
      uf: city.split("/")[1] || null,
      motoristaPadraoId: `proto-mot-${(idx % 2) + 1}`,
      placaVeiculo: idx % 2 === 0 ? "RTO5G11" : "BRA2E19",
      status: "AUTORIZADA",
      ativo: true,
    }));

    const protoDrivers: MotoristaCadastro[] = [
      {
        id: "proto-mot-1",
        nome: "Cláudio Roberto Nunes",
        placaVeiculo: "RTO5G11",
        ativo: true,
      },
      {
        id: "proto-mot-2",
        nome: "Valdir José Martins",
        placaVeiculo: "KLM9C44",
        ativo: true,
      },
    ];

    const summary: Record<string, { itens: number; saldoTotal: number }> = {};
    const lots: ProtoStockLot[] = [];
    state.nfItens
      .filter((it) => it.ativo && it.qConferida > 0)
      .forEach((it) => {
        const nf = state.notasFiscais.find((n) => n.id === it.nfId);
        if (!nf || !nf.ativo || nf.status === "ENVIADA") return;
        const city = `${nf.destinatarioCidade}/${nf.destinatarioUf}`;
        const code =
          it.cEan && !it.cEan.toUpperCase().includes("SEM")
            ? it.cEan
            : it.cProd || `ITEM-${it.id.slice(0, 6)}`;
        const saldo = Math.max(0, Math.floor(it.qConferida));
        lots.push({
          entradaId: `proto-ent-${it.id}`,
          codigoNorm: normalizeMatchKeyPostel(code),
          altNorm: it.cProd ? normalizeMatchKeyPostel(it.cProd) : null,
          chaveNfe: nf.chaveAcesso,
          cidadeUf: city,
          saldo,
          dataEntrada: nf.criadoEm,
        });
        if (!summary[city]) summary[city] = { itens: 0, saldoTotal: 0 };
        summary[city].itens += 1;
        summary[city].saldoTotal += saldo;
      });

    state.volumes
      .filter((v) => v.ativo && v.conferidoEntrada && !v.conferidoSaida)
      .forEach((v) => {
        const nf = state.notasFiscais.find((n) => n.id === v.notaFiscalId);
        if (!nf || !nf.ativo || nf.status === "ENVIADA") return;
        const city = `${nf.destinatarioCidade}/${nf.destinatarioUf}`;
        lots.push({
          entradaId: `proto-ent-vol-${v.id}`,
          codigoNorm: normalizeMatchKeyPostel(v.codigoBarras),
          altNorm: null,
          chaveNfe: nf.chaveAcesso,
          cidadeUf: city,
          saldo: 1,
          dataEntrada: v.conferidoEntradaEm || nf.criadoEm,
        });
        if (!summary[city]) summary[city] = { itens: 0, saldoTotal: 0 };
        summary[city].itens += 1;
        summary[city].saldoTotal += 1;
      });

    return {
      rotas: protoRoutes,
      motoristas: protoDrivers,
      cities,
      summary,
      lots: lots.sort((a, b) => a.dataEntrada.localeCompare(b.dataEntrada)),
    };
  }, [dataMode, state.notasFiscais, state.nfItens, state.volumes]);

  const rotas = useMemo(
    () =>
      dataMode === "supabase"
        ? supabaseRotas
        : [...initialProtoData.rotas, ...addedProtoRotas],
    [dataMode, supabaseRotas, initialProtoData.rotas, addedProtoRotas]
  );

  const motoristas = useMemo(
    () =>
      dataMode === "supabase"
        ? supabaseMotoristas
        : [...initialProtoData.motoristas, ...addedProtoMotoristas],
    [
      dataMode,
      supabaseMotoristas,
      initialProtoData.motoristas,
      addedProtoMotoristas,
    ]
  );

  const availableCities = useMemo(() => {
    if (dataMode === "supabase") return supabaseCities;
    const extraCities = addedProtoRotas.map((r) => r.cidadeUf);
    return Array.from(new Set([...initialProtoData.cities, ...extraCities])).sort(
      (a, b) => a.localeCompare(b, "pt-BR")
    );
  }, [dataMode, supabaseCities, initialProtoData.cities, addedProtoRotas]);

  const protoLotsWithBalance = useMemo(
    () =>
      initialProtoData.lots.map((l) => ({
        ...l,
        saldo: protoLotSaldoOverrides[l.entradaId] ?? l.saldo,
      })),
    [initialProtoData.lots, protoLotSaldoOverrides]
  );

  const stockSummaryByCity = useMemo(() => {
    if (dataMode === "supabase") return supabaseStockSummary;
    const sum: Record<string, { itens: number; saldoTotal: number }> = {};
    for (const lot of protoLotsWithBalance) {
      if (lot.saldo <= 0) continue;
      if (!sum[lot.cidadeUf]) sum[lot.cidadeUf] = { itens: 0, saldoTotal: 0 };
      sum[lot.cidadeUf].itens += 1;
      sum[lot.cidadeUf].saldoTotal += lot.saldo;
    }
    return sum;
  }, [dataMode, supabaseStockSummary, protoLotsWithBalance]);

  const loadSupabaseMetadata = useCallback(async () => {
    if (dataMode !== "supabase") return;
    setLoadingMeta(true);
    try {
      const res = await fetch("/api/wms/saida-e6/metadata", {
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = (await res.json()) as {
        ok?: boolean;
        rotas?: RotaExpedicao[];
        motoristas?: MotoristaCadastro[];
        availableCities?: string[];
        stockSummaryByCity?: Record<string, { itens: number; saldoTotal: number }>;
        pendingExceptions?: LogExcecaoSaidaE6[];
      };
      if (json.ok) {
        setSupabaseRotas(json.rotas ?? []);
        setSupabaseMotoristas(json.motoristas ?? []);
        setSupabaseCities(json.availableCities ?? []);
        setSupabaseStockSummary(json.stockSummaryByCity ?? {});
        setAdminExceptions(json.pendingExceptions ?? []);
      }
    } finally {
      setLoadingMeta(false);
    }
  }, [dataMode]);

  useEffect(() => {
    if (dataMode !== "supabase") return;
    let cancelled = false;
    async function fetchInitial() {
      try {
        const res = await fetch("/api/wms/saida-e6/metadata", {
          cache: "no-store",
        });
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as {
          ok?: boolean;
          rotas?: RotaExpedicao[];
          motoristas?: MotoristaCadastro[];
          availableCities?: string[];
          stockSummaryByCity?: Record<
            string,
            { itens: number; saldoTotal: number }
          >;
          pendingExceptions?: LogExcecaoSaidaE6[];
        };
        if (json.ok && !cancelled) {
          setSupabaseRotas(json.rotas ?? []);
          setSupabaseMotoristas(json.motoristas ?? []);
          setSupabaseCities(json.availableCities ?? []);
          setSupabaseStockSummary(json.stockSummaryByCity ?? {});
          setAdminExceptions(json.pendingExceptions ?? []);
        }
      } catch {
        // fallback silencioso ao atualizar manualmente
      }
    }
    void fetchInitial();
    return () => {
      cancelled = true;
    };
  }, [dataMode]);

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, []);

  const triggerTopToast = useCallback(
    (tone: TopMiniToast["tone"], text: string, ms = 2500) => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      setMiniToast({ id: Date.now(), tone, text });
      toastTimerRef.current = setTimeout(() => {
        setMiniToast(null);
      }, ms);
    },
    []
  );

  const triggerStudioFeedback = useCallback(
    (tone: "ok" | "exception") => {
      if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current);
      setStudioPulse(tone);
      setPulseSeq((s) => s + 1);
      pulseTimerRef.current = setTimeout(
        () => setStudioPulse(null),
        tone === "ok" ? OK_BORDER_DURATION_MS : EXCEPTION_BORDER_DURATION_MS
      );
    },
    []
  );

  const selectedRota = useMemo(
    () => rotas.find((r) => r.id === selectedRotaId) ?? null,
    [rotas, selectedRotaId]
  );
  const selectedMotorista = useMemo(
    () => motoristas.find((m) => m.id === selectedMotoristaId) ?? null,
    [motoristas, selectedMotoristaId]
  );

  const resolvedCidadeUf = useMemo(() => {
    if (headerMode === "ROTA" && selectedRota) {
      return selectedRota.cidadeUf;
    }
    return normalizeCidadeUfDisplay(cidadeUfInput);
  }, [headerMode, selectedRota, cidadeUfInput]);

  const handleSelectRota = (rotaId: string) => {
    setSelectedRotaId(rotaId);
    const r = rotas.find((item) => item.id === rotaId);
    if (!r) return;
    setCidadeUfInput(r.cidadeUf);
    if (r.motoristaPadraoId && !selectedMotoristaId) {
      setSelectedMotoristaId(r.motoristaPadraoId);
    }
    if (r.placaVeiculo && !cargaVeiculo.trim()) {
      setCargaVeiculo(r.placaVeiculo);
    }
  };

  const handleSelectMotorista = (motId: string) => {
    setSelectedMotoristaId(motId);
    const m = motoristas.find((item) => item.id === motId);
    if (m?.placaVeiculo && !cargaVeiculo.trim()) {
      setCargaVeiculo(m.placaVeiculo);
    }
  };

  const handleCreateQuickDriver = async () => {
    const cleanName = normalizeDriverNamePostel(newDriverName);
    if (cleanName.length < 2) {
      setHeaderError("Informe ao menos 2 letras para o nome do motorista.");
      return;
    }
    setHeaderError(null);
    const cleanPlate = newDriverPlate.trim()
      ? normalizePlatePostel(newDriverPlate)
      : null;

    if (dataMode !== "supabase") {
      const created: MotoristaCadastro = {
        id: `proto-mot-${Date.now()}`,
        nome: cleanName,
        placaVeiculo: cleanPlate,
        ativo: true,
      };
      setAddedProtoMotoristas((prev) => [...prev, created]);
      setSelectedMotoristaId(created.id);
      if (cleanPlate && !cargaVeiculo.trim()) setCargaVeiculo(cleanPlate);
      setNewDriverName("");
      setNewDriverPlate("");
      setShowNewDriver(false);
      return;
    }

    setSavingDriver(true);
    try {
      const res = await fetch("/api/wms/saida-e6/metadata", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_motorista",
          nome: cleanName,
          placaVeiculo: cleanPlate,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        message?: string;
        motorista?: MotoristaCadastro;
      };
      if (!res.ok || !json.ok || !json.motorista) {
        setHeaderError(json.message || "Falha ao cadastrar motorista.");
        return;
      }
      setSupabaseMotoristas((prev) => [...prev, json.motorista!]);
      setSelectedMotoristaId(json.motorista.id);
      if (json.motorista.placaVeiculo && !cargaVeiculo.trim()) {
        setCargaVeiculo(json.motorista.placaVeiculo);
      }
      setNewDriverName("");
      setNewDriverPlate("");
      setShowNewDriver(false);
    } finally {
      setSavingDriver(false);
    }
  };

  const handleCreateQuickRoute = async () => {
    const nome = normalizeDriverNamePostel(newRouteName);
    const cidade = normalizeCidadeUfDisplay(newRouteCity);
    if (nome.length < 2 || cidade.length < 3) {
      setHeaderError("Informe Nome da Rota e Cidade/UF (ex.: Curitiba/PR).");
      return;
    }
    setHeaderError(null);
    const placa = newRoutePlate.trim()
      ? normalizePlatePostel(newRoutePlate)
      : null;

    if (dataMode !== "supabase") {
      const created: RotaExpedicao = {
        id: `proto-rota-${Date.now()}`,
        codigo: `RT-${rotas.length + 1}`,
        nome,
        cidadeUf: cidade,
        placaVeiculo: placa,
        motoristaPadraoId: selectedMotoristaId || null,
        status: "AUTORIZADA",
        ativo: true,
      };
      setAddedProtoRotas((prev) => [...prev, created]);
      setHeaderMode("ROTA");
      setSelectedRotaId(created.id);
      setCidadeUfInput(cidade);
      if (placa && !cargaVeiculo.trim()) setCargaVeiculo(placa);
      setNewRouteName("");
      setNewRouteCity("");
      setNewRoutePlate("");
      setShowNewRoute(false);
      return;
    }

    setSavingRoute(true);
    try {
      const res = await fetch("/api/wms/saida-e6/metadata", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_rota",
          nome,
          cidadeUf: cidade,
          motoristaPadraoId: selectedMotoristaId || null,
          placaVeiculo: placa,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        message?: string;
        rota?: RotaExpedicao;
      };
      if (!res.ok || !json.ok || !json.rota) {
        setHeaderError(json.message || "Falha ao cadastrar rota.");
        return;
      }
      setSupabaseRotas((prev) => [...prev, json.rota!]);
      setSupabaseCities((prev) =>
        Array.from(new Set([...prev, json.rota!.cidadeUf])).sort((a, b) =>
          a.localeCompare(b, "pt-BR")
        )
      );
      setHeaderMode("ROTA");
      setSelectedRotaId(json.rota.id);
      setCidadeUfInput(json.rota.cidadeUf);
      if (json.rota.placaVeiculo && !cargaVeiculo.trim()) {
        setCargaVeiculo(json.rota.placaVeiculo);
      }
      setNewRouteName("");
      setNewRouteCity("");
      setNewRoutePlate("");
      setShowNewRoute(false);
    } finally {
      setSavingRoute(false);
    }
  };

  const handleConfirmHeader = () => {
    setHeaderError(null);
    if (headerMode === "ROTA" && !selectedRota) {
      setHeaderError("Selecione uma Rota cadastrada para continuar.");
      return;
    }
    if (!resolvedCidadeUf || resolvedCidadeUf.length < 3) {
      setHeaderError("Informe a Cidade/UF de destino (ex.: Curitiba/PR).");
      return;
    }
    if (!selectedMotorista) {
      setHeaderError("Selecione ou cadastre o Motorista antes de iniciar.");
      return;
    }
    const cleanCarga = cargaVeiculo.trim().toUpperCase();
    if (cleanCarga.length < 3) {
      setHeaderError(
        "Informe a Carga / Placa do Veículo (ex.: BRA2E19 ou CARGA-01)."
      );
      return;
    }
    setCargaVeiculo(
      /^[A-Za-z0-9\-\s]{6,9}$/.test(cargaVeiculo.trim())
        ? normalizePlatePostel(cargaVeiculo)
        : cleanCarga
    );
    setSessionHeaderLocked(true);
    setTimeout(() => {
      if (
        typeof window !== "undefined" &&
        !window.matchMedia("(pointer: coarse)").matches
      ) {
        usbInputRef.current?.focus();
      }
    }, 80);
  };

  // Chamada RPC registrar_saida_e6 (Supabase direto via browser client com fallback server route)
  const invokeRegistrarSaidaE6 = useCallback(
    async (codigoItem: string): Promise<SaidaE6ScanResponse> => {
      const rotaIdParam = headerMode === "ROTA" ? selectedRota?.id ?? null : null;

      if (dataMode !== "supabase") {
        const norm = normalizeMatchKeyPostel(codigoItem);
        const match = protoLotsWithBalance.find(
          (l) =>
            l.saldo > 0 && (l.codigoNorm === norm || l.altNorm === norm)
        );
        if (match) {
          const nextSaldo = match.saldo - 1;
          setProtoLotSaldoOverrides((prev) => ({
            ...prev,
            [match.entradaId]: nextSaldo,
          }));
          return {
            status: "OK",
            movimentacao_id: `proto-mov-${Date.now()}-${Math.random()
              .toString(36)
              .slice(2, 6)}`,
            entrada_id: match.entradaId,
            chave_nfe_origem: match.chaveNfe,
            saldo_restante: nextSaldo,
          };
        }
        const hadAny = protoLotsWithBalance.some(
          (l) => l.codigoNorm === norm || l.altNorm === norm
        );
        return {
          status: "EXCECAO",
          motivo: hadAny ? "SALDO_ZERADO" : "SEM_ENTRADA",
          excecao_id: `proto-exc-${Date.now()}-${Math.random()
            .toString(36)
            .slice(2, 6)}`,
        };
      }

      const supabase = createWmsBrowserClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (session) {
        const { data, error } = await supabase.rpc("registrar_saida_e6", {
          p_codigo_item: codigoItem,
          p_rota_id: rotaIdParam,
          p_cidade_uf: resolvedCidadeUf || null,
          p_motorista_id: selectedMotorista?.id ?? null,
          p_conferente_id: currentUser?.id ?? null,
          p_carga_veiculo: cargaVeiculo || null,
        });
        if (!error && data) {
          return data as SaidaE6ScanResponse;
        }
        // Se sessão local expirou no token, cai para API route SSR antes de falhar
        if (error && !error.message.toLowerCase().includes("jwt")) {
          throw new Error(error.message);
        }
      }

      const res = await fetch("/api/wms/saida-e6/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          codigoItem,
          rotaId: rotaIdParam,
          cidadeUf: resolvedCidadeUf || null,
          motoristaId: selectedMotorista?.id ?? null,
          conferenteId: currentUser?.id ?? null,
          cargaVeiculo: cargaVeiculo || null,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        message?: string;
        result?: SaidaE6ScanResponse;
      };
      if (!res.ok || !json.ok || !json.result) {
        throw new Error(
          json.message || "Falha ao executar RPC registrar_saida_e6."
        );
      }
      return json.result;
    },
    [
      cargaVeiculo,
      currentUser?.id,
      dataMode,
      headerMode,
      protoLotsWithBalance,
      resolvedCidadeUf,
      selectedMotorista?.id,
      selectedRota?.id,
    ]
  );

  // Processamento contínuo sem modais bloqueantes + debounce 1.750ms mesmo código consecutivo
  const handleContinuousCode = useCallback(
    async (rawCode: string) => {
      if (!sessionHeaderLocked) return;
      const clean = sanitizeBarcodeOrKeyPostel(rawCode).toUpperCase();
      if (!clean) return;

      const canonical = normalizeMatchKeyPostel(clean) || clean;
      const now = Date.now();

      if (
        lastAcceptedScanRef.current.code === canonical &&
        now - lastAcceptedScanRef.current.at < E6_DEBOUNCE_MS
      ) {
        if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
        setDebounceBanner(
          `Mesmo código consecutivo (${clean}) ignorado na janela de 1,75s`
        );
        debounceTimerRef.current = setTimeout(
          () => setDebounceBanner(null),
          850
        );
        return;
      }

      lastAcceptedScanRef.current = { code: canonical, at: now };
      setDebounceBanner(null);
      setScanningCount((c) => c + 1);

      const opLabel = `${currentUser?.nome || "Operador"} (${
        currentUser?.codigoPessoal || "ADM"
      })`;

      try {
        const res = await invokeRegistrarSaidaE6(clean);
        const nowIso = new Date().toISOString();

        if (res.status === "OK") {
          playE6SuccessBeep();
          triggerStudioFeedback("ok");
          setLatestStatusLine({
            tone: "ok",
            title: `OK • ${clean} baixado no FIFO`,
            detail: `${formatNfOrigemShort(res.chave_nfe_origem)} • Saldo restante na origem: ${res.saldo_restante ?? 0}`,
          });

          setSessionHistory((prev) => [
            {
              localId: `row-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              kind: "OK",
              codigoItem: clean,
              timestamp: nowIso,
              movimentacaoId: res.movimentacao_id ?? null,
              entradaId: res.entrada_id ?? null,
              chaveNfeOrigem: res.chave_nfe_origem ?? null,
              saldoRestante: res.saldo_restante ?? null,
              reversed: false,
              detalhe: `${formatNfOrigemShort(res.chave_nfe_origem)} • Saldo lote: ${res.saldo_restante ?? 0}`,
              operadorLabel: opLabel,
            },
            ...prev,
          ]);
        } else {
          playE6ExceptionBuzz();
          triggerStudioFeedback("exception");
          const excMotivo = res.motivo || "SEM_ENTRADA";
          const toastText =
            excMotivo === "SEM_ENTRADA"
              ? "Sem entrada — enviado p/ ADM"
              : "Saldo zerado — enviado p/ ADM";

          triggerTopToast("exception", toastText, 2400);
          setLatestStatusLine({
            tone: "exception",
            title: `EXCEÇÃO (${excMotivo}) • ${clean}`,
            detail: `${toastText} • Câmera liberada para o próximo item.`,
          });

          setSessionHistory((prev) => [
            {
              localId: `row-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              kind: "EXCECAO",
              codigoItem: clean,
              timestamp: nowIso,
              excecaoId: res.excecao_id ?? null,
              motivo: excMotivo,
              reversed: false,
              detalhe: toastText,
              operadorLabel: opLabel,
            },
            ...prev,
          ]);

          if (dataMode !== "supabase") {
            setAdminExceptions((prev) => [
              {
                id: res.excecao_id || `proto-exc-${Date.now()}`,
                codigoItem: clean,
                motivo: excMotivo,
                rotaId: selectedRota?.id ?? null,
                cidadeUf: resolvedCidadeUf,
                motoristaId: selectedMotorista?.id ?? null,
                conferenteSaidaId: currentUser?.id || "",
                dataHoraBip: nowIso,
                status: "PENDENTE",
              },
              ...prev,
            ]);
          } else {
            void refreshSupabaseState();
            if (showAdminExceptionsQueue) {
              void loadSupabaseMetadata();
            }
          }
        }
      } catch (err) {
        playE6ExceptionBuzz();
        triggerStudioFeedback("exception");
        const msg =
          err instanceof Error ? err.message : "Erro ao processar bipagem E6.";
        triggerTopToast("exception", msg, 3000);
      } finally {
        setScanningCount((c) => Math.max(0, c - 1));
      }
    },
    [
      currentUser?.codigoPessoal,
      currentUser?.id,
      currentUser?.nome,
      dataMode,
      invokeRegistrarSaidaE6,
      loadSupabaseMetadata,
      refreshSupabaseState,
      resolvedCidadeUf,
      selectedMotorista?.id,
      selectedRota?.id,
      sessionHeaderLocked,
      showAdminExceptionsQueue,
      triggerStudioFeedback,
      triggerTopToast,
    ]
  );

  // Último bip passível de estorno auditável ("Desfazer último bip")
  const lastUndoableRow = useMemo(
    () =>
      sessionHistory.find(
        (r) => (r.kind === "OK" || r.kind === "EXCECAO") && !r.reversed
      ) ?? null,
    [sessionHistory]
  );

  const handleUndoLastScan = async () => {
    if (!lastUndoableRow || undoing) return;
    setUndoing(true);

    try {
      let undoRes: SaidaE6EstornoResponse;

      if (dataMode !== "supabase") {
        if (lastUndoableRow.kind === "OK" && lastUndoableRow.entradaId) {
          const lot = protoLotsWithBalance.find(
            (l) => l.entradaId === lastUndoableRow.entradaId
          );
          const restored = (lot?.saldo ?? 0) + 1;
          if (lot) {
            setProtoLotSaldoOverrides((prev) => ({
              ...prev,
              [lot.entradaId]: restored,
            }));
          }
          undoRes = {
            status: "ESTORNADO",
            tipo: "OK",
            estorno_id: `proto-estorno-${Date.now()}`,
            original_id: lastUndoableRow.movimentacaoId || lastUndoableRow.localId,
            entrada_id: lastUndoableRow.entradaId,
            codigo_item: lastUndoableRow.codigoItem,
            saldo_restante: restored,
          };
        } else {
          if (lastUndoableRow.excecaoId) {
            setAdminExceptions((prev) =>
              prev.map((ex) =>
                ex.id === lastUndoableRow.excecaoId
                  ? { ...ex, status: "CANCELADO", resolucaoTipo: "ESTORNO_BIP" }
                  : ex
              )
            );
          }
          undoRes = {
            status: "ESTORNADO",
            tipo: "EXCECAO",
            estorno_id: lastUndoableRow.excecaoId || lastUndoableRow.localId,
            original_id: lastUndoableRow.excecaoId || lastUndoableRow.localId,
            codigo_item: lastUndoableRow.codigoItem,
          };
        }
      } else {
        const supabase = createWmsBrowserClient();
        const {
          data: { session },
        } = await supabase.auth.getSession();

        const params = {
          p_movimentacao_id:
            lastUndoableRow.kind === "OK"
              ? lastUndoableRow.movimentacaoId ?? null
              : null,
          p_excecao_id:
            lastUndoableRow.kind === "EXCECAO"
              ? lastUndoableRow.excecaoId ?? null
              : null,
          p_motivo: `Desfazer último bip na tela Etapa E6 (${currentUser?.codigoPessoal || currentUser?.nome || "OP"})`,
        };

        if (session) {
          const { data, error } = await supabase.rpc(
            "estornar_ultimo_bip_e6",
            params
          );
          if (!error && data) {
            undoRes = data as SaidaE6EstornoResponse;
          } else {
            const apiRes = await fetch("/api/wms/saida-e6/undo", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                movimentacaoId: params.p_movimentacao_id,
                excecaoId: params.p_excecao_id,
                motivo: params.p_motivo,
              }),
            });
            const apiJson = (await apiRes.json()) as {
              ok?: boolean;
              message?: string;
              result?: SaidaE6EstornoResponse;
            };
            if (!apiRes.ok || !apiJson.ok || !apiJson.result) {
              throw new Error(
                apiJson.message || error?.message || "Falha ao estornar bip."
              );
            }
            undoRes = apiJson.result;
          }
        } else {
          const apiRes = await fetch("/api/wms/saida-e6/undo", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              movimentacaoId: params.p_movimentacao_id,
              excecaoId: params.p_excecao_id,
              motivo: params.p_motivo,
            }),
          });
          const apiJson = (await apiRes.json()) as {
            ok?: boolean;
            message?: string;
            result?: SaidaE6EstornoResponse;
          };
          if (!apiRes.ok || !apiJson.ok || !apiJson.result) {
            throw new Error(apiJson.message || "Falha ao estornar bip.");
          }
          undoRes = apiJson.result;
        }
      }

      // Se o último bip estornado era o mesmo do debounce, libera leitura imediata caso operador queira rebipar outro válido
      lastAcceptedScanRef.current = { code: "", at: 0 };

      playE6UndoTone();
      const nowIso = new Date().toISOString();
      const opLabel = `${currentUser?.nome || "Operador"} (${
        currentUser?.codigoPessoal || "ADM"
      })`;

      setSessionHistory((prev) => {
        const marked = prev.map((row) =>
          row.localId === lastUndoableRow.localId
            ? { ...row, reversed: true }
            : row
        );
        const estornoRow: SessionScanRow = {
          localId: `estorno-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: "ESTORNO",
          codigoItem: lastUndoableRow.codigoItem,
          timestamp: nowIso,
          movimentacaoId: undoRes.estorno_id,
          estornoDeLocalId: lastUndoableRow.localId,
          saldoRestante: undoRes.saldo_restante ?? null,
          detalhe:
            undoRes.tipo === "OK"
              ? `Estorno auditável registrado • Saldo devolvido (${undoRes.saldo_restante ?? "?"})`
              : "Exceção cancelada por estorno auditável no visor E6",
          operadorLabel: opLabel,
        };
        return [estornoRow, ...marked];
      });

      setLatestStatusLine({
        tone: "undo",
        title: `ESTORNO AUDITÁVEL • ${lastUndoableRow.codigoItem}`,
        detail:
          undoRes.tipo === "OK"
            ? `Histórico preservado e saldo restaurado (${undoRes.saldo_restante ?? "?"}).`
            : "Exceção marcada como cancelada no log de auditoria.",
      });
      triggerTopToast(
        "undo",
        `Estorno registrado para ${lastUndoableRow.codigoItem} (histórico preservado)`
      );

      if (dataMode === "supabase") {
        void refreshSupabaseState();
        if (showAdminExceptionsQueue) {
          void loadSupabaseMetadata();
        }
      }
    } catch (err) {
      playE6ExceptionBuzz();
      triggerTopToast(
        "exception",
        err instanceof Error ? err.message : "Erro ao registrar estorno."
      );
    } finally {
      setUndoing(false);
    }
  };

  const handleUsbFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const val = usbInput;
    setUsbInput("");
    if (val.trim()) {
      void handleContinuousCode(val);
    }
    usbInputRef.current?.focus();
  };

  const handleResolveAdminException = async (
    excecaoId: string,
    status: "EM_ANALISE" | "RESOLVIDO" | "DESCARTADO"
  ) => {
    if (dataMode !== "supabase") {
      setAdminExceptions((prev) =>
        prev.map((ex) =>
          ex.id === excecaoId
            ? {
                ...ex,
                status,
                chaveNfeVinculada: excResolutionKey.trim() || null,
                observacaoAdm: excResolutionNote.trim() || null,
                resolvidoEm: new Date().toISOString(),
              }
            : ex
        )
      );
      setResolvingExcId(null);
      setExcResolutionKey("");
      setExcResolutionNote("");
      return;
    }

    const payload =
      status === "RESOLVIDO"
        ? excResolutionKey.trim()
          ? {
              action: "regularizar_vinculo_nf",
              excecaoId,
              chaveNfe: excResolutionKey.trim(),
              observacao: excResolutionNote.trim() || null,
            }
          : {
              action: "regularizar_ajuste_manual",
              excecaoId,
              observacao:
                excResolutionNote.trim() || "Regularizado na fila rápida ADM",
            }
        : {
            action: "atualizar_status",
            excecaoId,
            status,
            observacaoAdm: excResolutionNote.trim() || null,
          };

    const res = await fetch("/api/wms/saida-e6/excecoes", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      setResolvingExcId(null);
      setExcResolutionKey("");
      setExcResolutionNote("");
      await Promise.all([loadSupabaseMetadata(), refreshSupabaseState()]);
    }
  };

  const activeOkCount = useMemo(
    () => sessionHistory.filter((r) => r.kind === "OK" && !r.reversed).length,
    [sessionHistory]
  );
  const activeExceptionCount = useMemo(
    () =>
      sessionHistory.filter((r) => r.kind === "EXCECAO" && !r.reversed).length,
    [sessionHistory]
  );
  const estornoCount = useMemo(
    () => sessionHistory.filter((r) => r.kind === "ESTORNO").length,
    [sessionHistory]
  );

  // Opções rápidas somente quando estiver no modo protótipo local
  const prototypeSimulatedOptions: SimulatedBarcodeOption[] = useMemo(() => {
    if (dataMode === "supabase") return [];
    const available = protoLotsWithBalance.filter((l) => l.saldo > 0).slice(0, 3);
    const opts: SimulatedBarcodeOption[] = available.map((l) => ({
      label: `Bipar OK (${l.cidadeUf})`,
      code: l.codigoNorm,
      badge: `${l.saldo} un.`,
    }));
    opts.push({
      label: "Simular Sem Entrada (ADM)",
      code: "ETQ-SEM-ENTRADA-999",
      badge: "Exceção",
      tone: "danger",
    });
    return opts;
  }, [dataMode, protoLotsWithBalance]);

  const studioContainerClass =
    studioPulse === "ok"
      ? "bg-white border-[#10B981] animate-ds-e6-green"
      : studioPulse === "exception"
      ? "bg-white border-[#EF4444] animate-ds-e6-red"
      : "bg-white border-[#E2E8F0] shadow-xs";

  const cityStockInfo = resolvedCidadeUf
    ? stockSummaryByCity[resolvedCidadeUf]
    : undefined;

  return (
    <div className="space-y-4">
      {/* Mini-toast discreto no topo (não bloqueante) */}
      <div className="pointer-events-none fixed inset-x-0 top-14 z-50 flex justify-center px-3">
        <AnimatePresence>
          {miniToast && (
            <motion.div
              key={miniToast.id}
              initial={{ opacity: 0, y: -14, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.96 }}
              transition={{ duration: 0.16 }}
              className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-xs font-bold shadow-lg backdrop-blur-xs ${
                miniToast.tone === "exception"
                  ? "border-[#EF4444] bg-[#FEE2E2]/95 text-[#991B1B]"
                  : miniToast.tone === "undo"
                  ? "border-[#F59E0B] bg-[#FEF3C7]/95 text-[#92400E]"
                  : "border-[#0095EB] bg-[#E6F4FD]/95 text-[#0B1C26]"
              }`}
            >
              {miniToast.tone === "exception" ? (
                <ShieldAlert className="h-3.5 w-3.5 text-[#EF4444]" />
              ) : miniToast.tone === "undo" ? (
                <RotateCcw className="h-3.5 w-3.5 text-[#F59E0B]" />
              ) : (
                <Zap className="h-3.5 w-3.5 text-[#0095EB]" />
              )}
              <span>{miniToast.text}</span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 1. Cabeçalho Obrigatório de Sessão E6 */}
      {!sessionHeaderLocked ? (
        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 sm:p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E6F4FD] px-2.5 py-0.5 text-[11px] font-bold text-[#007AC2]">
                <Zap className="h-3 w-3" />
                Etapa E6 • FIFO Automático sem Trava por NF
              </span>
              <h2 className="mt-1.5 text-base font-bold text-[#0B1C26]">
                1. Cabeçalho Obrigatório da Expedição
              </h2>
              <p className="text-xs text-[#64748B]">
                Selecione Cidade/UF (ou Rota), Motorista e Carga/Veículo antes de
                liberar a câmera contínua.
              </p>
            </div>
            {dataMode === "supabase" && (
              <TactileButton
                type="button"
                onClick={() => void loadSupabaseMetadata()}
                disabled={loadingMeta}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 py-1.5 text-xs font-semibold text-[#0B1C26] hover:bg-[#E6F4FD]"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 text-[#0095EB] ${
                    loadingMeta ? "animate-spin" : ""
                  }`}
                />
                <span>Atualizar Listas</span>
              </TactileButton>
            )}
          </div>

          {headerError && (
            <ShakeFeedback shakeKey={headerError}>
              <div className="flex items-center gap-2 rounded-xl border border-[#EF4444]/40 bg-[#FEE2E2] p-3 text-xs font-semibold text-[#991B1B]">
                <AlertTriangle className="h-4 w-4 shrink-0 text-[#EF4444]" />
                <span>{headerError}</span>
              </div>
            </ShakeFeedback>
          )}

          {/* Cidade/UF ou Rota */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-xl bg-[#F4F7F9] p-1 border border-[#E2E8F0]">
                <button
                  type="button"
                  onClick={() => setHeaderMode("CIDADE_UF")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                    headerMode === "CIDADE_UF"
                      ? "bg-[#0B1C26] text-white shadow-2xs"
                      : "text-[#64748B] hover:text-[#0B1C26]"
                  }`}
                >
                  <MapPin className="h-3.5 w-3.5" />
                  <span>Cidade / UF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setHeaderMode("ROTA")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                    headerMode === "ROTA"
                      ? "bg-[#0B1C26] text-white shadow-2xs"
                      : "text-[#64748B] hover:text-[#0B1C26]"
                  }`}
                >
                  <RouteIcon className="h-3.5 w-3.5" />
                  <span>Rota Cadastrada ({rotas.length})</span>
                </button>
              </div>

              {canCreateRoute && (
                <button
                  type="button"
                  onClick={() => setShowNewRoute((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-bold text-[#007AC2] hover:underline"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{showNewRoute ? "Fechar Nova Rota" : "Nova Rota"}</span>
                </button>
              )}
            </div>

            {headerMode === "ROTA" ? (
              <select
                value={selectedRotaId}
                onChange={(e) => handleSelectRota(e.target.value)}
                className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 text-sm font-medium text-[#0B1C26] outline-none focus:border-[#0095EB] focus:bg-white"
              >
                <option value="">
                  {rotas.length === 0
                    ? "Nenhuma rota cadastrada — use Cidade/UF ou cadastre uma rota"
                    : "Selecione a Rota autorizada..."}
                </option>
                {rotas.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.codigo ? `[${r.codigo}] ` : ""}
                    {r.nome} — {r.cidadeUf} ({r.status})
                  </option>
                ))}
              </select>
            ) : (
              <div className="space-y-2">
                <input
                  type="text"
                  list="e6-cities-datalist"
                  value={cidadeUfInput}
                  onChange={(e) => setCidadeUfInput(e.target.value)}
                  onBlur={() =>
                    setCidadeUfInput((v) => normalizeCidadeUfDisplay(v))
                  }
                  placeholder="Digite ou escolha Cidade/UF (ex.: Curitiba/PR ou Belo Horizonte/MG)"
                  className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 text-sm font-medium text-[#0B1C26] outline-none focus:border-[#0095EB] focus:bg-white"
                />
                <datalist id="e6-cities-datalist">
                  {availableCities.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
                {availableCities.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {availableCities.slice(0, 8).map((c) => {
                      const info = stockSummaryByCity[c];
                      const active = resolvedCidadeUf === c;
                      return (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setCidadeUfInput(c)}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                            active
                              ? "border-[#0095EB] bg-[#E6F4FD] text-[#007AC2]"
                              : "border-[#E2E8F0] bg-[#F4F7F9] text-[#0B1C26] hover:border-[#0095EB]/50"
                          }`}
                        >
                          <MapPin className="h-3 w-3 text-[#0095EB]" />
                          <span>{c}</span>
                          {info && (
                            <span className="rounded bg-white px-1.5 py-0.2 font-mono text-[10px] text-[#007AC2]">
                              {info.saldoTotal} un.
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {cityStockInfo && (
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#10B981]">
                <Boxes className="h-3.5 w-3.5" />
                <span>
                  Saldo disponível para {resolvedCidadeUf}:{" "}
                  {cityStockInfo.saldoTotal} unidade(s) em{" "}
                  {cityStockInfo.itens} lote(s)
                </span>
              </p>
            )}

            {showNewRoute && canCreateRoute && (
              <div className="rounded-xl border border-[#0095EB]/30 bg-[#E6F4FD]/40 p-3 grid gap-2 sm:grid-cols-4">
                <input
                  type="text"
                  value={newRouteName}
                  onChange={(e) => setNewRouteName(e.target.value)}
                  placeholder="Nome da Rota *"
                  className="h-9 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs"
                />
                <input
                  type="text"
                  value={newRouteCity}
                  onChange={(e) => setNewRouteCity(e.target.value)}
                  placeholder="Cidade/UF * (ex: Curitiba/PR)"
                  className="h-9 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs"
                />
                <input
                  type="text"
                  value={newRoutePlate}
                  onChange={(e) => setNewRoutePlate(e.target.value)}
                  placeholder="Placa padrão (opcional)"
                  className="h-9 rounded-lg border border-[#E2E8F0] bg-white px-2.5 font-mono text-xs uppercase"
                />
                <TactileButton
                  type="button"
                  disabled={savingRoute}
                  onClick={() => void handleCreateQuickRoute()}
                  className="h-9 rounded-lg bg-[#0095EB] px-3 text-xs font-bold text-white hover:bg-[#007AC2] disabled:opacity-50"
                >
                  {savingRoute ? "Salvando..." : "Salvar Rota"}
                </TactileButton>
              </div>
            )}
          </div>

          {/* Motorista e Carga/Veículo */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-[#0B1C26]">
                  Motorista *
                </label>
                <button
                  type="button"
                  onClick={() => setShowNewDriver((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-[#007AC2] hover:underline"
                >
                  <UserPlus className="h-3 w-3" />
                  <span>
                    {showNewDriver ? "Cancelar" : "+ Cadastrar Motorista"}
                  </span>
                </button>
              </div>
              <select
                value={selectedMotoristaId}
                onChange={(e) => handleSelectMotorista(e.target.value)}
                className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 text-sm font-medium text-[#0B1C26] outline-none focus:border-[#0095EB] focus:bg-white"
              >
                <option value="">Selecione o motorista...</option>
                {motoristas.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.nome}
                    {m.placaVeiculo ? ` • ${m.placaVeiculo}` : ""}
                  </option>
                ))}
              </select>

              {showNewDriver && (
                <div className="rounded-xl border border-[#0095EB]/30 bg-[#E6F4FD]/40 p-2.5 flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={newDriverName}
                    onChange={(e) => setNewDriverName(e.target.value)}
                    placeholder="Nome do Motorista *"
                    className="h-9 flex-1 min-w-[140px] rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs"
                  />
                  <input
                    type="text"
                    value={newDriverPlate}
                    onChange={(e) => setNewDriverPlate(e.target.value)}
                    placeholder="Placa (opcional)"
                    className="h-9 w-28 rounded-lg border border-[#E2E8F0] bg-white px-2.5 font-mono text-xs uppercase"
                  />
                  <TactileButton
                    type="button"
                    disabled={savingDriver}
                    onClick={() => void handleCreateQuickDriver()}
                    className="h-9 rounded-lg bg-[#0B1C26] px-3 text-xs font-bold text-white"
                  >
                    {savingDriver ? "..." : "Salvar"}
                  </TactileButton>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#0B1C26]">
                Carga / Veículo (Placa ou Identificador) *
              </label>
              <input
                type="text"
                value={cargaVeiculo}
                onChange={(e) => setCargaVeiculo(e.target.value)}
                onBlur={() =>
                  setCargaVeiculo((v) =>
                    /^[A-Za-z0-9\-\s]{6,9}$/.test(v.trim())
                      ? normalizePlatePostel(v)
                      : v.trim().toUpperCase()
                  )
                }
                placeholder="Ex.: BRA-2E19 ou CARGA-01 / RTO5G11"
                className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 font-mono text-sm uppercase text-[#0B1C26] outline-none focus:border-[#0095EB] focus:bg-white"
              />
            </div>
          </div>

          <TactileButton
            type="button"
            onClick={handleConfirmHeader}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#0095EB] text-sm font-bold text-white shadow hover:bg-[#007AC2]"
          >
            <ScanBarcode className="h-4 w-4" />
            <span>Confirmar Cabeçalho e Liberar Leitura Contínua</span>
          </TactileButton>
        </section>
      ) : (
        /* Barra compacta do cabeçalho travado + Studio de Leitura Contínua */
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#E2E8F0] bg-[#0B1C26] px-4 py-3 text-white shadow-xs flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
              <span className="inline-flex items-center gap-1.5 font-bold text-[#00B4D8]">
                <MapPin className="h-3.5 w-3.5" />
                {selectedRota
                  ? `${selectedRota.nome} (${resolvedCidadeUf})`
                  : resolvedCidadeUf}
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-200">
                <UserCheck className="h-3.5 w-3.5 text-[#10B981]" />
                {selectedMotorista?.nome}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#132A38] px-2.5 py-0.5 font-mono font-bold text-[#E6F4FD] border border-white/10">
                <Truck className="h-3.5 w-3.5 text-[#0095EB]" />
                {cargaVeiculo}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setSessionHeaderLocked(false)}
              className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-[#132A38] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/10"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 text-[#00B4D8]" />
              <span>Trocar Cabeçalho</span>
            </button>
          </div>

          {/* Card Studio Branco com borda verde pulsante (<400ms) ou vermelha rápida (~300ms) */}
          <div
            key={pulseSeq > 0 ? `pulse-${studioPulse}-${pulseSeq}` : "studio-idle"}
            className={`rounded-2xl border-2 p-4 sm:p-5 transition-colors space-y-4 ${studioContainerClass}`}
          >
            {/* Contadores + Botão Rápido Desfazer Último Bip */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="rounded-xl border border-[#10B981]/30 bg-[#D1FAE5]/55 px-3.5 py-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#065F46]">
                    Bipados na Carga
                  </div>
                  <div className="font-mono text-2xl font-black text-[#0B1C26] leading-tight">
                    {activeOkCount}
                  </div>
                </div>

                <div className="rounded-xl border border-[#EF4444]/30 bg-[#FEE2E2]/55 px-3.5 py-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#991B1B]">
                    Exceções p/ ADM
                  </div>
                  <div className="font-mono text-2xl font-black text-[#991B1B] leading-tight">
                    {activeExceptionCount}
                  </div>
                </div>

                {estornoCount > 0 && (
                  <div className="rounded-xl border border-[#F59E0B]/30 bg-[#FEF3C7]/70 px-3 py-2">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#92400E]">
                      Estornos
                    </div>
                    <div className="font-mono text-lg font-extrabold text-[#92400E] leading-tight">
                      {estornoCount}
                    </div>
                  </div>
                )}
              </div>

              <TactileButton
                type="button"
                disabled={!lastUndoableRow || undoing}
                onClick={() => void handleUndoLastScan()}
                className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#F59E0B]/50 bg-[#FEF3C7] px-4 text-xs font-extrabold text-[#92400E] shadow-2xs hover:bg-[#FDE68A] disabled:opacity-40"
              >
                <RotateCcw
                  className={`h-4 w-4 ${undoing ? "animate-spin" : ""}`}
                />
                <span>
                  {undoing
                    ? "Estornando..."
                    : lastUndoableRow
                    ? `Desfazer último bip (${lastUndoableRow.codigoItem})`
                    : "Desfazer último bip"}
                </span>
              </TactileButton>
            </div>

            {/* Faixa rápida de último resultado ou aviso de debounce */}
            {(latestStatusLine || debounceBanner) && (
              <div
                className={`rounded-xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
                  debounceBanner
                    ? "border-[#E2E8F0] bg-[#F4F7F9] text-[#64748B]"
                    : latestStatusLine?.tone === "ok"
                    ? "border-[#10B981]/40 bg-[#D1FAE5]/60 text-[#065F46]"
                    : latestStatusLine?.tone === "undo"
                    ? "border-[#F59E0B]/40 bg-[#FEF3C7]/70 text-[#92400E]"
                    : "border-[#EF4444]/40 bg-[#FEE2E2]/70 text-[#991B1B]"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {debounceBanner ? (
                    <Clock className="h-4 w-4 shrink-0 text-[#0095EB]" />
                  ) : latestStatusLine?.tone === "ok" ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#10B981]" />
                  ) : latestStatusLine?.tone === "undo" ? (
                    <RotateCcw className="h-4 w-4 shrink-0 text-[#F59E0B]" />
                  ) : (
                    <ShieldAlert className="h-4 w-4 shrink-0 text-[#EF4444]" />
                  )}
                  <div className="min-w-0">
                    <span className="font-bold">
                      {debounceBanner || latestStatusLine?.title}
                    </span>
                    {!debounceBanner && latestStatusLine?.detail && (
                      <span className="ml-2 text-[11px] opacity-90">
                        — {latestStatusLine.detail}
                      </span>
                    )}
                  </div>
                </div>
                {scanningCount > 0 && (
                  <span className="font-mono text-[10px] font-bold text-[#007AC2]">
                    Sincronizando ({scanningCount})…
                  </span>
                )}
              </div>
            )}

            {/* Leitor USB / Pistola contínuo sem modal nem clique extra */}
            <form
              onSubmit={handleUsbFormSubmit}
              className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] p-2.5"
            >
              <ScanBarcode className="h-4 w-4 text-[#0095EB] shrink-0 ml-1" />
              <input
                ref={usbInputRef}
                type="text"
                value={usbInput}
                onChange={(e) => setUsbInput(e.target.value)}
                placeholder="Leitor USB / Pistola contínua (bipe e Enter automático — sem modal)..."
                className="h-9 flex-1 min-w-[200px] bg-transparent px-1 font-mono text-xs font-semibold text-[#0B1C26] outline-none placeholder:text-[#64748B]"
              />
              <span className="rounded-lg bg-white px-2 py-1 font-mono text-[10px] font-semibold text-[#64748B] border border-[#E2E8F0]">
                Debounce mesmo código: 1,75s
              </span>
            </form>

            {/* Câmera Contínua E6 (autoStart + debounce 1750ms + borda visual reativa) */}
            <BarcodeCameraScanner
              title="Leitura Contínua Etapa E6 (Sem trava por NF)"
              subtitle={`FIFO automático • ${resolvedCidadeUf} • Carga ${cargaVeiculo}`}
              mode="VOLUME"
              autoStart
              debounceMs={E6_DEBOUNCE_MS}
              feedbackTone={studioPulse}
              onDetected={(code) => void handleContinuousCode(code)}
              simulatedOptions={prototypeSimulatedOptions}
            />
          </div>

          {/* Histórico da Sessão (Append-only visual, nunca apagado silenciosamente) */}
          <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#0B1C26]">
                  Histórico Auditável desta Sessão ({sessionHistory.length})
                </h3>
                <p className="text-[11px] text-[#64748B]">
                  Todos os bips e estornos ficam gravados em sequência sem
                  exclusão silenciosa.
                </p>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#F4F7F9] px-2.5 py-1 text-[10px] font-bold text-[#64748B]">
                <Lock className="h-3 w-3 text-[#0095EB]" />
                Ledger Append-Only
              </span>
            </div>

            {sessionHistory.length === 0 ? (
              <div className="rounded-xl bg-[#F4F7F9] p-6 text-center text-xs text-[#64748B]">
                Aguardando primeira leitura da carga {cargaVeiculo}. Aponte a
                câmera ou use o leitor contínuo acima.
              </div>
            ) : (
              <div className="divide-y divide-[#E2E8F0] max-h-96 overflow-y-auto rounded-xl border border-[#E2E8F0]">
                {sessionHistory.map((row) => (
                  <div
                    key={row.localId}
                    className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs ${
                      row.kind === "ESTORNO"
                        ? "bg-[#FEF3C7]/45"
                        : row.reversed
                        ? "bg-[#F4F7F9] opacity-75"
                        : row.kind === "EXCECAO"
                        ? "bg-[#FEE2E2]/35"
                        : "bg-white"
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-extrabold ${
                            row.kind === "OK"
                              ? "bg-[#D1FAE5] text-[#065F46]"
                              : row.kind === "EXCECAO"
                              ? "bg-[#FEE2E2] text-[#991B1B]"
                              : "bg-[#FEF3C7] text-[#92400E]"
                          }`}
                        >
                          {row.kind === "OK"
                            ? "SAÍDA OK"
                            : row.kind === "EXCECAO"
                            ? row.motivo || "EXCEÇÃO"
                            : "ESTORNO"}
                        </span>
                        <span
                          className={`font-mono font-bold text-[#0B1C26] ${
                            row.reversed ? "line-through text-[#64748B]" : ""
                          }`}
                        >
                          {row.codigoItem}
                        </span>
                        {row.reversed && (
                          <span className="rounded bg-[#E2E8F0] px-1.5 py-0.5 text-[10px] font-bold text-[#475569]">
                            ESTORNADO
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#64748B] truncate">
                        {row.detalhe} • {row.operadorLabel}
                      </p>
                    </div>

                    <span className="font-mono text-[11px] text-[#64748B] shrink-0">
                      {formatDateTimeBR(row.timestamp)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Painel ADM opcional para triagem imediata de exceções E6 */}
      {showAdminExceptionsQueue && isAdmOperator && (
        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#0B1C26] flex items-center gap-2">
                <ClipboardCheck className="h-4 w-4 text-[#EF4444]" />
                Exceções de Saída E6 Enviadas para o ADM (
                {adminExceptions.filter((e) => e.status === "PENDENTE").length}{" "}
                pendente(s))
              </h3>
              <p className="text-xs text-[#64748B]">
                Itens bipados na expedição sem entrada prévia ou com saldo
                zerado aguardando tratativa administrativa.
              </p>
            </div>
          </div>

          {adminExceptions.length === 0 ? (
            <div className="rounded-xl bg-[#F4F7F9] p-5 text-center text-xs text-[#64748B]">
              Nenhuma exceção registrada em `log_excecoes_saida`.
            </div>
          ) : (
            <div className="space-y-2">
              {adminExceptions.slice(0, 20).map((ex) => (
                <div
                  key={ex.id}
                  className="rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] p-3 text-xs space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-[#0B1C26]">
                        {ex.codigoItem}
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold ${
                          ex.status === "PENDENTE"
                            ? "bg-[#FEE2E2] text-[#991B1B]"
                            : ex.status === "RESOLVIDO"
                            ? "bg-[#D1FAE5] text-[#065F46]"
                            : "bg-[#E2E8F0] text-[#475569]"
                        }`}
                      >
                        {ex.motivo} • {ex.status}
                      </span>
                      {ex.cidadeUf && (
                        <span className="text-[#007AC2] font-semibold">
                          {ex.cidadeUf}
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-[#64748B]">
                      {formatDateTimeBR(ex.dataHoraBip)}
                    </span>
                  </div>

                  {ex.observacaoAdm && (
                    <p className="text-[11px] text-[#475569]">
                      Obs. ADM: {ex.observacaoAdm}
                      {ex.chaveNfeVinculada
                        ? ` • NF vinculada: ${ex.chaveNfeVinculada}`
                        : ""}
                    </p>
                  )}

                  {ex.status === "PENDENTE" && (
                    <>
                      {resolvingExcId === ex.id ? (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <input
                            type="text"
                            value={excResolutionKey}
                            onChange={(e) => setExcResolutionKey(e.target.value)}
                            placeholder="Chave NF 44 dígitos (opcional)"
                            className="h-8 flex-1 min-w-[200px] rounded-lg border border-[#E2E8F0] bg-white px-2.5 font-mono text-[11px]"
                          />
                          <input
                            type="text"
                            value={excResolutionNote}
                            onChange={(e) => setExcResolutionNote(e.target.value)}
                            placeholder="Observação ADM"
                            className="h-8 flex-1 min-w-[160px] rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-[11px]"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              void handleResolveAdminException(ex.id, "RESOLVIDO")
                            }
                            className="h-8 rounded-lg bg-[#10B981] px-3 text-[11px] font-bold text-white"
                          >
                            Resolver
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleResolveAdminException(
                                ex.id,
                                "DESCARTADO"
                              )
                            }
                            className="h-8 rounded-lg bg-[#64748B] px-3 text-[11px] font-bold text-white"
                          >
                            Descartar
                          </button>
                          <button
                            type="button"
                            onClick={() => setResolvingExcId(null)}
                            className="p-1 text-[#64748B] hover:text-[#0B1C26]"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setResolvingExcId(ex.id)}
                          className="text-[11px] font-bold text-[#007AC2] hover:underline"
                        >
                          Tratar Exceção / Vincular NF →
                        </button>
                      )}
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
