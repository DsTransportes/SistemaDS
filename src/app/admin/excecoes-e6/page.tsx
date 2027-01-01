"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  History,
  Link2,
  RefreshCw,
  Search,
  ShieldAlert,
  Truck,
  UserCheck,
  Wrench,
  X,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useWms } from "@/components/providers/WmsProvider";
import {
  LaborIllusionProgress,
  runLaborIllusionSequence,
} from "@/components/ux/LaborIllusionProgress";
import { SwipeableTabs } from "@/components/ux/SwipeableTabs";
import { ShakeFeedback, TactileButton } from "@/components/ux/TactileButton";
import {
  exportMovimentacoesSaidaToCSV,
  exportMovimentacoesSaidaToExcel,
  exportMovimentacoesSaidaToPDF,
} from "@/lib/export";
import { validarChaveNFe } from "@/lib/nfe/nf-data-provider";
import { formatDateBR, formatDateTimeBR } from "@/lib/nfe-parser";
import { matchesPostelSearch, sanitizeBarcodeOrKeyPostel } from "@/lib/postel";
import type {
  ExcecaoSaidaE6Rich,
  MovimentacaoSaidaE6Rich,
  SaidaE6RegularizacaoResponse,
} from "@/types/wms";

type PeriodFilter = "all" | "today" | "7d" | "custom";
type ExceptionStatusFilter = "ALL" | "PENDENTE" | "EM_ANALISE" | "REGULARIZADO";

interface EligibleNfOption {
  id: string;
  chaveAcesso: string;
  numeroNf: string;
  emitente: string;
  destinatario: string;
  cidadeUf: string;
  status: string;
}

const REG_STEPS = [
  "Validando autorização administrativa...",
  "Registrando entrada retroativa e baixa FIFO...",
  "Atualizando log de exceção e auditoria imutável...",
];

const EXPORT_STEPS = [
  "Consolidando rastreio completo de saídas...",
  "Aplicando cabeçalho institucional DS Transportes...",
  "Gerando arquivo para download...",
];

function getTodayDateBrt(): string {
  const brt = new Date(Date.now() - 3 * 60 * 60 * 1000);
  return brt.toISOString().slice(0, 10);
}

function getDateNDaysAgoBrt(days: number): string {
  const brt = new Date(Date.now() - 3 * 60 * 60 * 1000 - days * 86400000);
  return brt.toISOString().slice(0, 10);
}

export default function AdminExcecoesE6Page() {
  const { dataMode, state, currentUser, refreshSupabaseState } = useWms();
  const [activeTab, setActiveTab] = useState("excecoes");

  // Filtros — Aba Exceções E6
  const [excPeriod, setExcPeriod] = useState<PeriodFilter>("all");
  const [excStartDate, setExcStartDate] = useState("");
  const [excEndDate, setExcEndDate] = useState("");
  const [excStatus, setExcStatus] = useState<ExceptionStatusFilter>("PENDENTE");
  const [excMotoristaId, setExcMotoristaId] = useState("");
  const [excConferenteId, setExcConferenteId] = useState("");
  const [excCidadeUf, setExcCidadeUf] = useState("");
  const [excSearch, setExcSearch] = useState("");

  // Dados Supabase — Exceções
  const [sbExceptions, setSbExceptions] = useState<ExcecaoSaidaE6Rich[]>([]);
  const [sbPendingCount, setSbPendingCount] = useState<number>(0);
  const [filterMotoristas, setFilterMotoristas] = useState<
    Array<{ id: string; nome: string; placaVeiculo?: string | null }>
  >([]);
  const [filterConferentes, setFilterConferentes] = useState<
    Array<{ id: string; nome: string; codigoPessoal: string }>
  >([]);
  const [filterCidades, setFilterCidades] = useState<string[]>([]);
  const [eligibleNfs, setEligibleNfs] = useState<EligibleNfOption[]>([]);
  const [loadingExc, setLoadingExc] = useState(false);

  // Modal de Regularização
  const [modalExc, setModalExc] = useState<ExcecaoSaidaE6Rich | null>(null);
  const [regOption, setRegOption] = useState<"VINCULADO_NF" | "AJUSTE_MANUAL">(
    "VINCULADO_NF"
  );
  const [nfSearchQuery, setNfSearchQuery] = useState("");
  const [selectedNfId, setSelectedNfId] = useState("");
  const [manualChave44, setManualChave44] = useState("");
  const [regObservacao, setRegObservacao] = useState("");
  const [regError, setRegError] = useState<string | null>(null);
  const [regLoading, setRegLoading] = useState(false);
  const [regStepIdx, setRegStepIdx] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Protótipo local state overrides (sem Supabase)
  const [protoExceptionsOverride, setProtoExceptionsOverride] = useState<
    ExcecaoSaidaE6Rich[] | null
  >(null);
  const [protoMovsOverride, setProtoMovsOverride] = useState<
    MovimentacaoSaidaE6Rich[] | null
  >(null);

  // Filtros — Aba Auditoria de Saídas (movimentacoes_saida)
  const [movPeriod, setMovPeriod] = useState<PeriodFilter>("all");
  const [movStartDate, setMovStartDate] = useState("");
  const [movEndDate, setMovEndDate] = useState("");
  const [movStatus, setMovStatus] = useState<"ALL" | "OK" | "ESTORNO">("ALL");
  const [movMotoristaId, setMovMotoristaId] = useState("");
  const [movConferenteId, setMovConferenteId] = useState("");
  const [movCidadeUf, setMovCidadeUf] = useState("");
  const [movSearch, setMovSearch] = useState("");
  const [sbMovements, setSbMovements] = useState<MovimentacaoSaidaE6Rich[]>([]);
  const [loadingMov, setLoadingMov] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportStepIdx, setExportStepIdx] = useState(0);

  const buildExceptionsQs = useCallback(() => {
    const qs = new URLSearchParams();
    qs.set("period", excPeriod);
    if (excPeriod === "custom") {
      if (excStartDate) qs.set("startDate", excStartDate);
      if (excEndDate) qs.set("endDate", excEndDate);
    }
    qs.set("status", excStatus);
    if (excMotoristaId) qs.set("motoristaId", excMotoristaId);
    if (excConferenteId) qs.set("conferenteId", excConferenteId);
    if (excCidadeUf) qs.set("cidadeUf", excCidadeUf);
    if (excSearch.trim()) qs.set("q", excSearch.trim());
    return qs.toString();
  }, [
    excPeriod,
    excStartDate,
    excEndDate,
    excStatus,
    excMotoristaId,
    excConferenteId,
    excCidadeUf,
    excSearch,
  ]);

  const buildMovementsQs = useCallback(() => {
    const qs = new URLSearchParams();
    qs.set("period", movPeriod);
    if (movPeriod === "custom") {
      if (movStartDate) qs.set("startDate", movStartDate);
      if (movEndDate) qs.set("endDate", movEndDate);
    }
    qs.set("status", movStatus);
    if (movMotoristaId) qs.set("motoristaId", movMotoristaId);
    if (movConferenteId) qs.set("conferenteId", movConferenteId);
    if (movCidadeUf) qs.set("cidadeUf", movCidadeUf);
    if (movSearch.trim()) qs.set("q", movSearch.trim());
    return qs.toString();
  }, [
    movPeriod,
    movStartDate,
    movEndDate,
    movStatus,
    movMotoristaId,
    movConferenteId,
    movCidadeUf,
    movSearch,
  ]);

  const loadSupabaseExceptions = useCallback(async () => {
    if (dataMode !== "supabase") return;
    setLoadingExc(true);
    try {
      const res = await fetch(`/api/wms/saida-e6/excecoes?${buildExceptionsQs()}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = (await res.json()) as {
        ok?: boolean;
        pendingCount?: number;
        rows?: ExcecaoSaidaE6Rich[];
        filterOptions?: {
          motoristas?: Array<{
            id: string;
            nome: string;
            placaVeiculo?: string | null;
          }>;
          conferentes?: Array<{
            id: string;
            nome: string;
            codigoPessoal: string;
          }>;
          cidades?: string[];
          notasFiscais?: EligibleNfOption[];
        };
      };
      if (json.ok) {
        setSbExceptions(json.rows ?? []);
        setSbPendingCount(Number(json.pendingCount ?? 0));
        if (json.filterOptions) {
          setFilterMotoristas(json.filterOptions.motoristas ?? []);
          setFilterConferentes(json.filterOptions.conferentes ?? []);
          setFilterCidades(json.filterOptions.cidades ?? []);
          setEligibleNfs(json.filterOptions.notasFiscais ?? []);
        }
      }
    } finally {
      setLoadingExc(false);
    }
  }, [dataMode, buildExceptionsQs]);

  const loadSupabaseMovements = useCallback(async () => {
    if (dataMode !== "supabase") return;
    setLoadingMov(true);
    try {
      const res = await fetch(
        `/api/wms/saida-e6/movimentacoes?${buildMovementsQs()}`,
        { cache: "no-store" }
      );
      if (!res.ok) return;
      const json = (await res.json()) as {
        ok?: boolean;
        rows?: MovimentacaoSaidaE6Rich[];
      };
      if (json.ok) {
        setSbMovements(json.rows ?? []);
      }
    } finally {
      setLoadingMov(false);
    }
  }, [dataMode, buildMovementsQs]);

  useEffect(() => {
    if (dataMode !== "supabase") return;
    let cancelled = false;
    async function syncExc() {
      try {
        const res = await fetch(
          `/api/wms/saida-e6/excecoes?${buildExceptionsQs()}`,
          { cache: "no-store" }
        );
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as {
          ok?: boolean;
          pendingCount?: number;
          rows?: ExcecaoSaidaE6Rich[];
          filterOptions?: {
            motoristas?: Array<{
              id: string;
              nome: string;
              placaVeiculo?: string | null;
            }>;
            conferentes?: Array<{
              id: string;
              nome: string;
              codigoPessoal: string;
            }>;
            cidades?: string[];
            notasFiscais?: EligibleNfOption[];
          };
        };
        if (json.ok && !cancelled) {
          setSbExceptions(json.rows ?? []);
          setSbPendingCount(Number(json.pendingCount ?? 0));
          if (json.filterOptions) {
            setFilterMotoristas(json.filterOptions.motoristas ?? []);
            setFilterConferentes(json.filterOptions.conferentes ?? []);
            setFilterCidades(json.filterOptions.cidades ?? []);
            setEligibleNfs(json.filterOptions.notasFiscais ?? []);
          }
        }
      } catch {
        // fallback silencioso
      }
    }
    void syncExc();
    return () => {
      cancelled = true;
    };
  }, [dataMode, buildExceptionsQs, state.pendingE6ExceptionsCount]);

  useEffect(() => {
    if (dataMode !== "supabase") return;
    let cancelled = false;
    async function syncMov() {
      try {
        const res = await fetch(
          `/api/wms/saida-e6/movimentacoes?${buildMovementsQs()}`,
          { cache: "no-store" }
        );
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as {
          ok?: boolean;
          rows?: MovimentacaoSaidaE6Rich[];
        };
        if (json.ok && !cancelled) {
          setSbMovements(json.rows ?? []);
        }
      } catch {
        // fallback silencioso
      }
    }
    void syncMov();
    return () => {
      cancelled = true;
    };
  }, [dataMode, buildMovementsQs, state.pendingE6ExceptionsCount]);

  // Enriquecimento puro para modo protótipo
  const protoEnrichedExceptions: ExcecaoSaidaE6Rich[] = useMemo(() => {
    if (protoExceptionsOverride) return protoExceptionsOverride;
    const usersById = new Map(state.usuarios.map((u) => [u.id, u]));
    const protoDriverById: Record<string, string> = {
      "proto-mot-1": "Cláudio Roberto Nunes",
      "proto-mot-2": "Valdir José Martins",
    };
    return (state.e6Exceptions ?? []).map((ex) => {
      const conf = usersById.get(ex.conferenteSaidaId);
      const resUser = ex.resolvidoPorId
        ? usersById.get(ex.resolvidoPorId)
        : undefined;
      return {
        ...ex,
        motoristaNome: ex.motoristaId
          ? protoDriverById[ex.motoristaId] || ex.motoristaId
          : null,
        conferenteNome: conf?.nome ?? "Conferente",
        conferenteCodigo: conf?.codigoPessoal ?? "CONF",
        resolvidoPorNome: resUser?.nome ?? null,
        resolvidoPorCodigo: resUser?.codigoPessoal ?? null,
      };
    });
  }, [protoExceptionsOverride, state.e6Exceptions, state.usuarios]);

  const protoEnrichedMovements: MovimentacaoSaidaE6Rich[] = useMemo(() => {
    if (protoMovsOverride) return protoMovsOverride;
    const usersById = new Map(state.usuarios.map((u) => [u.id, u]));
    const nfsByChave = new Map(
      state.notasFiscais.map((n) => [n.chaveAcesso, n])
    );
    const protoDriverById: Record<string, string> = {
      "proto-mot-1": "Cláudio Roberto Nunes",
      "proto-mot-2": "Valdir José Martins",
    };
    const estornados = new Set(
      (state.e6Movimentacoes ?? [])
        .filter((m) => m.status === "ESTORNO" && m.estornoDeId)
        .map((m) => m.estornoDeId!)
    );
    return (state.e6Movimentacoes ?? []).map((m) => {
      const conf = usersById.get(m.conferenteSaidaId);
      const nf = nfsByChave.get(m.chaveNfeOrigem);
      return {
        ...m,
        numeroNfOrigem: nf?.numeroNf ?? m.chaveNfeOrigem.slice(25, 34),
        emitenteOrigem: nf?.emitenteRazaoSocial ?? null,
        destinatarioOrigem: nf?.destinatarioNome ?? null,
        dataEntradaOrigem: nf?.criadoEm ?? null,
        motoristaNome: m.motoristaId
          ? protoDriverById[m.motoristaId] || m.motoristaId
          : null,
        conferenteNome: conf?.nome ?? "Conferente",
        conferenteCodigo: conf?.codigoPessoal ?? "CONF",
        estornada: estornados.has(m.id),
      };
    });
  }, [
    protoMovsOverride,
    state.e6Movimentacoes,
    state.notasFiscais,
    state.usuarios,
  ]);

  const filteredProtoExceptions = useMemo(() => {
    if (dataMode === "supabase") return [];
    const today = getTodayDateBrt();
    const sevenDaysAgo = getDateNDaysAgoBrt(6);

    return protoEnrichedExceptions.filter((ex) => {
      if (excStatus !== "ALL") {
        if (excStatus === "REGULARIZADO") {
          if (!["REGULARIZADO", "RESOLVIDO", "RESOLVIDA"].includes(ex.status)) {
            return false;
          }
        } else if (ex.status !== excStatus) {
          return false;
        }
      }
      if (excMotoristaId && ex.motoristaId !== excMotoristaId) return false;
      if (excConferenteId && ex.conferenteSaidaId !== excConferenteId)
        return false;
      if (excCidadeUf && ex.cidadeUf !== excCidadeUf) return false;

      const d = ex.dataHoraBip.slice(0, 10);
      if (excPeriod === "today" && d !== today) return false;
      if (excPeriod === "7d" && d < sevenDaysAgo) return false;
      if (excPeriod === "custom") {
        if (excStartDate && d < excStartDate) return false;
        if (excEndDate && d > excEndDate) return false;
      }

      if (!excSearch.trim()) return true;
      const hay = [
        ex.codigoItem,
        ex.motivo,
        ex.cidadeUf || "",
        ex.motoristaNome || "",
        ex.conferenteNome || "",
        ex.conferenteCodigo || "",
        ex.cargaVeiculo || "",
        ex.chaveNfeVinculada || "",
      ].join(" ");
      return matchesPostelSearch(hay, excSearch);
    });
  }, [
    dataMode,
    protoEnrichedExceptions,
    excStatus,
    excMotoristaId,
    excConferenteId,
    excCidadeUf,
    excPeriod,
    excStartDate,
    excEndDate,
    excSearch,
  ]);

  const filteredProtoMovements = useMemo(() => {
    if (dataMode === "supabase") return [];
    const today = getTodayDateBrt();
    const sevenDaysAgo = getDateNDaysAgoBrt(6);

    return protoEnrichedMovements.filter((m) => {
      if (movStatus !== "ALL" && m.status !== movStatus) return false;
      if (movMotoristaId && m.motoristaId !== movMotoristaId) return false;
      if (movConferenteId && m.conferenteSaidaId !== movConferenteId)
        return false;
      if (movCidadeUf && m.cidadeUf !== movCidadeUf) return false;

      const d = m.dataHoraSaida.slice(0, 10);
      if (movPeriod === "today" && d !== today) return false;
      if (movPeriod === "7d" && d < sevenDaysAgo) return false;
      if (movPeriod === "custom") {
        if (movStartDate && d < movStartDate) return false;
        if (movEndDate && d > movEndDate) return false;
      }

      if (!movSearch.trim()) return true;
      const hay = [
        m.codigoItem,
        m.itemDescricao || "",
        m.chaveNfeOrigem,
        m.numeroNfOrigem || "",
        m.emitenteOrigem || "",
        m.destinatarioOrigem || "",
        m.cidadeUf,
        m.motoristaNome || "",
        m.conferenteNome || "",
        m.conferenteCodigo || "",
        m.cargaVeiculo || "",
      ].join(" ");
      return matchesPostelSearch(hay, movSearch);
    });
  }, [
    dataMode,
    protoEnrichedMovements,
    movStatus,
    movMotoristaId,
    movConferenteId,
    movCidadeUf,
    movPeriod,
    movStartDate,
    movEndDate,
    movSearch,
  ]);

  const displayedExceptions =
    dataMode === "supabase" ? sbExceptions : filteredProtoExceptions;
  const displayedMovements =
    dataMode === "supabase" ? sbMovements : filteredProtoMovements;

  const pendingBadgeCount =
    dataMode === "supabase"
      ? sbPendingCount
      : protoEnrichedExceptions.filter((e) => e.status === "PENDENTE").length;

  const nfOptionsForModal: EligibleNfOption[] = useMemo(() => {
    const base: EligibleNfOption[] =
      dataMode === "supabase"
        ? eligibleNfs
        : state.notasFiscais
            .filter((n) => n.ativo)
            .map((n) => ({
              id: n.id,
              chaveAcesso: n.chaveAcesso,
              numeroNf: n.numeroNf,
              emitente: n.emitenteRazaoSocial,
              destinatario: n.destinatarioNome,
              cidadeUf: `${n.destinatarioCidade}/${n.destinatarioUf}`,
              status: n.status,
            }));
    if (!nfSearchQuery.trim()) return base.slice(0, 40);
    return base
      .filter((nf) =>
        matchesPostelSearch(
          `${nf.numeroNf} ${nf.chaveAcesso} ${nf.emitente} ${nf.destinatario} ${nf.cidadeUf}`,
          nfSearchQuery
        )
      )
      .slice(0, 40);
  }, [dataMode, eligibleNfs, state.notasFiscais, nfSearchQuery]);

  const openRegularizeModal = (exc: ExcecaoSaidaE6Rich) => {
    setModalExc(exc);
    setRegOption("VINCULADO_NF");
    setNfSearchQuery("");
    setSelectedNfId("");
    setManualChave44("");
    setRegObservacao("");
    setRegError(null);
  };

  const handleMarkEmAnalise = async (exc: ExcecaoSaidaE6Rich) => {
    if (dataMode !== "supabase") {
      setProtoExceptionsOverride(
        protoEnrichedExceptions.map((r) =>
          r.id === exc.id ? { ...r, status: "EM_ANALISE" } : r
        )
      );
      setFeedback(`Exceção ${exc.codigoItem} movida para EM_ANALISE.`);
      return;
    }

    const res = await fetch("/api/wms/saida-e6/excecoes", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "atualizar_status",
        excecaoId: exc.id,
        status: "EM_ANALISE",
      }),
    });
    if (res.ok) {
      setFeedback(`Exceção ${exc.codigoItem} marcada como Em Análise.`);
      await Promise.all([loadSupabaseExceptions(), refreshSupabaseState()]);
    }
  };

  const handleConfirmRegularization = async () => {
    if (!modalExc) return;
    setRegError(null);

    if (regOption === "VINCULADO_NF") {
      const cleanKey = sanitizeBarcodeOrKeyPostel(manualChave44).replace(
        /\D/g,
        ""
      );
      if (!selectedNfId && !cleanKey) {
        setRegError(
          "Selecione uma NF de entrada na lista ou digite a chave de acesso de 44 dígitos."
        );
        return;
      }
      if (!selectedNfId && cleanKey) {
        const keyCheck = validarChaveNFe(cleanKey);
        if (!keyCheck.valid) {
          setRegError(keyCheck.error || "Chave de acesso de 44 dígitos inválida.");
          return;
        }
      }
    } else {
      if (regObservacao.trim().length < 3) {
        setRegError(
          "Informe uma observação obrigatória (mínimo 3 caracteres) para ajuste/erro manual."
        );
        return;
      }
    }

    setRegLoading(true);
    try {
      await runLaborIllusionSequence(REG_STEPS.length, setRegStepIdx, 140);

      if (dataMode !== "supabase") {
        const nowIso = new Date().toISOString();
        const chosenNf = selectedNfId
          ? state.notasFiscais.find((n) => n.id === selectedNfId)
          : undefined;
        const chaveFinal =
          chosenNf?.chaveAcesso ||
          sanitizeBarcodeOrKeyPostel(manualChave44).replace(/\D/g, "") ||
          null;

        const nextExcs = protoEnrichedExceptions.map((r) =>
          r.id === modalExc.id
            ? {
                ...r,
                status: "REGULARIZADO" as const,
                resolucaoTipo: regOption,
                chaveNfeVinculada:
                  regOption === "VINCULADO_NF" ? chaveFinal : null,
                observacaoAdm:
                  regObservacao.trim() ||
                  (regOption === "VINCULADO_NF"
                    ? `Vinculado à NF ${chosenNf?.numeroNf || chaveFinal?.slice(25, 34)}`
                    : null),
                resolvidoPorId: currentUser?.id ?? null,
                resolvidoPorNome: currentUser?.nome ?? null,
                resolvidoPorCodigo: currentUser?.codigoPessoal ?? "ADM",
                resolvidoEm: nowIso,
              }
            : r
        );
        setProtoExceptionsOverride(nextExcs);

        if (regOption === "VINCULADO_NF" && chaveFinal) {
          const newMov: MovimentacaoSaidaE6Rich = {
            id: `mov-reg-${Date.now()}`,
            codigoItem: modalExc.codigoItem,
            entradaId: `ent-retro-${Date.now()}`,
            chaveNfeOrigem: chaveFinal,
            rotaId: modalExc.rotaId ?? null,
            cidadeUf: modalExc.cidadeUf || chosenNf?.destinatarioCidade || "",
            motoristaId: modalExc.motoristaId ?? null,
            conferenteSaidaId: modalExc.conferenteSaidaId,
            cargaVeiculo: modalExc.cargaVeiculo ?? null,
            dataHoraSaida: modalExc.dataHoraBip,
            status: "OK",
            numeroNfOrigem:
              chosenNf?.numeroNf ?? chaveFinal.slice(25, 34),
            emitenteOrigem: chosenNf?.emitenteRazaoSocial ?? "Entrada Retroativa",
            destinatarioOrigem: chosenNf?.destinatarioNome ?? null,
            dataEntradaOrigem: modalExc.dataHoraBip,
            motoristaNome: modalExc.motoristaNome ?? null,
            conferenteNome: modalExc.conferenteNome ?? null,
            conferenteCodigo: modalExc.conferenteCodigo ?? null,
            estornada: false,
          };
          setProtoMovsOverride([newMov, ...protoEnrichedMovements]);
        }

        setFeedback(
          regOption === "VINCULADO_NF"
            ? `Exceção ${modalExc.codigoItem} regularizada com entrada retroativa e baixa vinculada à NF.`
            : `Exceção ${modalExc.codigoItem} regularizada via ajuste manual auditado.`
        );
        setModalExc(null);
        return;
      }

      const payload =
        regOption === "VINCULADO_NF"
          ? {
              action: "regularizar_vinculo_nf",
              excecaoId: modalExc.id,
              notaFiscalId: selectedNfId || null,
              chaveNfe: selectedNfId
                ? null
                : sanitizeBarcodeOrKeyPostel(manualChave44).replace(/\D/g, ""),
              observacao: regObservacao.trim() || null,
            }
          : {
              action: "regularizar_ajuste_manual",
              excecaoId: modalExc.id,
              observacao: regObservacao.trim(),
            };

      const res = await fetch("/api/wms/saida-e6/excecoes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        message?: string;
        result?: SaidaE6RegularizacaoResponse;
      };
      if (!res.ok || !json.ok) {
        setRegError(json.message || "Falha ao regularizar exceção.");
        return;
      }

      setFeedback(
        regOption === "VINCULADO_NF"
          ? `Exceção ${modalExc.codigoItem} regularizada (${json.result?.resolucao_tipo}) com vínculo à NF ${json.result?.numero_nf || ""} e baixa de saldo.`
          : `Exceção ${modalExc.codigoItem} regularizada via AJUSTE_MANUAL e gravada em auditoria.`
      );
      setModalExc(null);
      await Promise.all([
        loadSupabaseExceptions(),
        loadSupabaseMovements(),
        refreshSupabaseState(),
      ]);
    } finally {
      setRegLoading(false);
    }
  };

  const movPeriodoLabel = useMemo(() => {
    if (movPeriod === "today") return `Hoje (${formatDateBR(getTodayDateBrt())})`;
    if (movPeriod === "7d") return "Últimos 7 dias";
    if (movPeriod === "custom") {
      return `${movStartDate ? formatDateBR(movStartDate) : "Início"} até ${
        movEndDate ? formatDateBR(movEndDate) : "Hoje"
      }`;
    }
    return "Todo o histórico";
  }, [movPeriod, movStartDate, movEndDate]);

  const handleExportMovements = async (kind: "CSV" | "EXCEL" | "PDF") => {
    if (displayedMovements.length === 0) return;
    setExporting(kind);
    try {
      await runLaborIllusionSequence(
        EXPORT_STEPS.length,
        setExportStepIdx,
        130
      );
      if (kind === "CSV") exportMovimentacoesSaidaToCSV(displayedMovements);
      else if (kind === "EXCEL")
        exportMovimentacoesSaidaToExcel(displayedMovements);
      else {
        await exportMovimentacoesSaidaToPDF(
          displayedMovements,
          movPeriodoLabel,
          state.empresaConfig
        );
      }
    } finally {
      setExporting(null);
    }
  };

  // Opções de filtro compartilhadas entre Supabase e Protótipo
  const driverFilterOptions = useMemo(() => {
    if (dataMode === "supabase") return filterMotoristas;
    return [
      { id: "proto-mot-1", nome: "Cláudio Roberto Nunes" },
      { id: "proto-mot-2", nome: "Valdir José Martins" },
    ];
  }, [dataMode, filterMotoristas]);

  const confFilterOptions = useMemo(() => {
    if (dataMode === "supabase") return filterConferentes;
    return state.usuarios
      .filter((u) => u.ativo && !u.excluido)
      .map((u) => ({
        id: u.id,
        nome: u.nome,
        codigoPessoal: u.codigoPessoal,
      }));
  }, [dataMode, filterConferentes, state.usuarios]);

  const cityFilterOptions = useMemo(() => {
    if (dataMode === "supabase") return filterCidades;
    return Array.from(
      new Set(
        [
          ...protoEnrichedExceptions.map((e) => e.cidadeUf || ""),
          ...protoEnrichedMovements.map((m) => m.cidadeUf || ""),
        ].filter(Boolean)
      )
    ).sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [
    dataMode,
    filterCidades,
    protoEnrichedExceptions,
    protoEnrichedMovements,
  ]);

  const renderExceptionStatusBadge = (
    exc: ExcecaoSaidaE6Rich
  ): React.ReactNode => {
    if (exc.status === "PENDENTE") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[#FEE2E2] px-2.5 py-0.5 text-[11px] font-bold text-[#991B1B] border border-[#EF4444]/30">
          PENDENTE
        </span>
      );
    }
    if (exc.status === "EM_ANALISE") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-bold text-[#92400E] border border-[#F59E0B]/30">
          EM ANÁLISE
        </span>
      );
    }
    if (["REGULARIZADO", "RESOLVIDO", "RESOLVIDA"].includes(exc.status)) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[#D1FAE5] px-2.5 py-0.5 text-[11px] font-bold text-[#065F46] border border-[#10B981]/30">
          REGULARIZADO
          {exc.resolucaoTipo ? ` • ${exc.resolucaoTipo}` : ""}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2.5 py-0.5 text-[11px] font-bold text-[#475569]">
        {exc.status}
      </span>
    );
  };

  return (
    <AppShell
      requiredArea="ADMIN"
      requiredRole={["ADM", "ESCRITORIO"]}
      title="Exceções de Saída (E6) & Auditoria"
      subtitle="Tratativa de itens sem entrada/saldo zerado e rastreio completo de movimentacoes_saida"
    >
      <div className="space-y-4">
        {feedback && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[#10B981]/40 bg-[#D1FAE5] px-4 py-3 text-xs font-semibold text-[#065F46]">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-[#10B981] shrink-0" />
              {feedback}
            </span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-[#065F46] hover:opacity-70"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <SwipeableTabs
          activeId={activeTab}
          onChange={setActiveTab}
          layoutId="admin-excecoes-e6-tabs"
          tabs={[
            {
              id: "excecoes",
              label: "Exceções de Saída (E6)",
              badge: pendingBadgeCount,
              icon: <ShieldAlert className="h-4 w-4 text-[#EF4444]" />,
              content: (
                <div className="space-y-4">
                  {/* Filtros no topo */}
                  <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Filter className="h-4 w-4 text-[#0095EB] mr-1" />
                        {(
                          [
                            { id: "today", label: "Hoje" },
                            { id: "7d", label: "7 dias" },
                            { id: "custom", label: "Personalizado" },
                            { id: "all", label: "Todo período" },
                          ] as const
                        ).map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setExcPeriod(p.id)}
                            className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                              excPeriod === p.id
                                ? "bg-[#0B1C26] text-white"
                                : "border border-[#E2E8F0] bg-[#F4F7F9] text-[#0B1C26] hover:bg-[#E6F4FD]"
                            }`}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>

                      {dataMode === "supabase" && (
                        <TactileButton
                          type="button"
                          onClick={() => void loadSupabaseExceptions()}
                          disabled={loadingExc}
                          className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 text-xs font-semibold text-[#0B1C26]"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 text-[#0095EB] ${
                              loadingExc ? "animate-spin" : ""
                            }`}
                          />
                          <span>Atualizar</span>
                        </TactileButton>
                      )}
                    </div>

                    {excPeriod === "custom" && (
                      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F4F7F9] p-2.5 border border-[#E2E8F0]">
                        <span className="text-xs font-semibold text-[#64748B]">
                          Período:
                        </span>
                        <input
                          type="date"
                          value={excStartDate}
                          onChange={(e) => setExcStartDate(e.target.value)}
                          className="h-8 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs"
                        />
                        <span className="text-xs text-[#64748B]">até</span>
                        <input
                          type="date"
                          value={excEndDate}
                          onChange={(e) => setExcEndDate(e.target.value)}
                          className="h-8 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs"
                        />
                      </div>
                    )}

                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                      <div className="relative lg:col-span-2">
                        <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#0095EB]" />
                        <input
                          type="text"
                          value={excSearch}
                          onChange={(e) => setExcSearch(e.target.value)}
                          placeholder="Buscar código lido, motorista, CONF-XXXX, NF..."
                          className="h-9 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] pl-8 pr-3 text-xs outline-none focus:border-[#0095EB] focus:bg-white"
                        />
                      </div>

                      <select
                        value={excStatus}
                        onChange={(e) =>
                          setExcStatus(e.target.value as ExceptionStatusFilter)
                        }
                        className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 text-xs font-semibold"
                      >
                        <option value="PENDENTE">Status: PENDENTE</option>
                        <option value="EM_ANALISE">Status: EM_ANALISE</option>
                        <option value="REGULARIZADO">
                          Status: REGULARIZADO
                        </option>
                        <option value="ALL">Todos os Status</option>
                      </select>

                      <select
                        value={excMotoristaId}
                        onChange={(e) => setExcMotoristaId(e.target.value)}
                        className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 text-xs font-medium"
                      >
                        <option value="">Todos Motoristas</option>
                        {driverFilterOptions.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.nome}
                          </option>
                        ))}
                      </select>

                      <select
                        value={excConferenteId}
                        onChange={(e) => setExcConferenteId(e.target.value)}
                        className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 text-xs font-medium"
                      >
                        <option value="">Todos Conferentes</option>
                        {confFilterOptions.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.nome} ({c.codigoPessoal})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <select
                        value={excCidadeUf}
                        onChange={(e) => setExcCidadeUf(e.target.value)}
                        className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 text-xs font-medium min-w-[200px]"
                      >
                        <option value="">Todas Cidades/UF</option>
                        {cityFilterOptions.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>

                      <span className="text-xs font-semibold text-[#64748B]">
                        Exibindo {displayedExceptions.length} registro(s) •{" "}
                        <strong className="text-[#EF4444]">
                          {pendingBadgeCount} pendente(s)
                        </strong>
                      </span>
                    </div>
                  </div>

                  {/* Tabela de Exceções E6 */}
                  <div className="rounded-2xl border border-[#E2E8F0] bg-white shadow-2xs overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-[#E2E8F0] text-xs">
                        <thead className="bg-[#0B1C26] text-white">
                          <tr>
                            <th className="px-3.5 py-3 text-left font-bold">
                              Data/Hora
                            </th>
                            <th className="px-3.5 py-3 text-left font-bold">
                              Código Lido
                            </th>
                            <th className="px-3.5 py-3 text-left font-bold">
                              Motivo
                            </th>
                            <th className="px-3.5 py-3 text-left font-bold">
                              Rota / Cidade-UF
                            </th>
                            <th className="px-3.5 py-3 text-left font-bold">
                              Motorista
                            </th>
                            <th className="px-3.5 py-3 text-left font-bold">
                              Conferente
                            </th>
                            <th className="px-3.5 py-3 text-left font-bold">
                              Status
                            </th>
                            <th className="px-3.5 py-3 text-right font-bold">
                              Ação
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 bg-white">
                          {displayedExceptions.length === 0 ? (
                            <tr>
                              <td
                                colSpan={8}
                                className="px-4 py-10 text-center text-xs text-[#64748B]"
                              >
                                Nenhuma exceção de saída encontrada com os
                                filtros aplicados.
                              </td>
                            </tr>
                          ) : (
                            displayedExceptions.map((ex) => {
                              const canRegularize =
                                ex.status === "PENDENTE" ||
                                ex.status === "EM_ANALISE";
                              return (
                                <tr
                                  key={ex.id}
                                  className="hover:bg-[#F4F7F9]/70 transition"
                                >
                                  <td className="px-3.5 py-3 font-mono text-[11px] text-[#0B1C26] whitespace-nowrap">
                                    {formatDateTimeBR(ex.dataHoraBip)}
                                  </td>
                                  <td className="px-3.5 py-3">
                                    <div className="font-mono font-bold text-[#0B1C26]">
                                      {ex.codigoItem}
                                    </div>
                                    {ex.cargaVeiculo && (
                                      <div className="mt-0.5 font-mono text-[10px] text-[#64748B]">
                                        Carga: {ex.cargaVeiculo}
                                      </div>
                                    )}
                                  </td>
                                  <td className="px-3.5 py-3 whitespace-nowrap">
                                    <span
                                      className={`rounded px-2 py-0.5 font-mono text-[10px] font-extrabold ${
                                        ex.motivo === "SEM_ENTRADA"
                                          ? "bg-[#FEE2E2] text-[#991B1B]"
                                          : "bg-[#FEF3C7] text-[#92400E]"
                                      }`}
                                    >
                                      {ex.motivo}
                                    </span>
                                  </td>
                                  <td className="px-3.5 py-3">
                                    <div className="font-semibold text-[#007AC2]">
                                      {ex.cidadeUf || "Não informada"}
                                    </div>
                                    {ex.rotaNome && (
                                      <div className="text-[11px] text-[#64748B]">
                                        {ex.rotaNome}
                                      </div>
                                    )}
                                  </td>
                                  <td className="px-3.5 py-3 text-[#0B1C26]">
                                    {ex.motoristaNome || "—"}
                                  </td>
                                  <td className="px-3.5 py-3">
                                    <div className="font-medium text-[#0B1C26]">
                                      {ex.conferenteNome || "—"}
                                    </div>
                                    {ex.conferenteCodigo && (
                                      <div className="font-mono text-[10px] text-[#007AC2]">
                                        {ex.conferenteCodigo}
                                      </div>
                                    )}
                                  </td>
                                  <td className="px-3.5 py-3">
                                    <div>{renderExceptionStatusBadge(ex)}</div>
                                    {ex.chaveNfeVinculada && (
                                      <div className="mt-1 font-mono text-[10px] text-[#065F46]">
                                        NF: …{ex.chaveNfeVinculada.slice(-14)}
                                      </div>
                                    )}
                                    {ex.observacaoAdm && (
                                      <div className="mt-0.5 max-w-[220px] truncate text-[10px] text-[#64748B]">
                                        {ex.observacaoAdm}
                                      </div>
                                    )}
                                  </td>
                                  <td className="px-3.5 py-3 text-right whitespace-nowrap">
                                    {canRegularize ? (
                                      <div className="inline-flex items-center gap-1.5">
                                        {ex.status === "PENDENTE" && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void handleMarkEmAnalise(ex)
                                            }
                                            className="rounded-lg border border-[#F59E0B]/40 bg-[#FEF3C7] px-2.5 py-1.5 text-[11px] font-bold text-[#92400E] hover:bg-[#FDE68A]"
                                          >
                                            Analisar
                                          </button>
                                        )}
                                        <TactileButton
                                          type="button"
                                          onClick={() => openRegularizeModal(ex)}
                                          className="inline-flex items-center gap-1 rounded-lg bg-[#0095EB] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#007AC2]"
                                        >
                                          <Wrench className="h-3 w-3" />
                                          <span>Regularizar</span>
                                        </TactileButton>
                                      </div>
                                    ) : (
                                      <span className="text-[11px] text-[#64748B]">
                                        {ex.resolvidoPorNome
                                          ? `${ex.resolvidoPorNome} (${ex.resolvidoPorCodigo || "ADM"})`
                                          : "Auditado"}
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              ),
            },
            {
              id: "movimentacoes",
              label: "Auditoria de Saídas (FIFO)",
              badge: displayedMovements.length,
              icon: <History className="h-4 w-4 text-[#0095EB]" />,
              content: (
                <div className="space-y-4">
                  {exporting && (
                    <LaborIllusionProgress
                      title={`Exportando Auditoria de Saídas (${exporting})`}
                      steps={EXPORT_STEPS}
                      currentStepIndex={exportStepIdx}
                    />
                  )}

                  {/* Filtros + Exportações */}
                  <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Filter className="h-4 w-4 text-[#0095EB] mr-1" />
                        {(
                          [
                            { id: "today", label: "Hoje" },
                            { id: "7d", label: "7 dias" },
                            { id: "custom", label: "Personalizado" },
                            { id: "all", label: "Todo período" },
                          ] as const
                        ).map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setMovPeriod(p.id)}
                            className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                              movPeriod === p.id
                                ? "bg-[#0B1C26] text-white"
                                : "border border-[#E2E8F0] bg-[#F4F7F9] text-[#0B1C26] hover:bg-[#E6F4FD]"
                            }`}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <TactileButton
                          type="button"
                          disabled={
                            displayedMovements.length === 0 || Boolean(exporting)
                          }
                          onClick={() => void handleExportMovements("CSV")}
                          className="inline-flex h-8 items-center gap-1 rounded-xl border border-[#E2E8F0] bg-white px-2.5 text-xs font-semibold text-[#0B1C26] disabled:opacity-45"
                        >
                          <Download className="h-3.5 w-3.5 text-[#0095EB]" />
                          <span>CSV</span>
                        </TactileButton>

                        <TactileButton
                          type="button"
                          disabled={
                            displayedMovements.length === 0 || Boolean(exporting)
                          }
                          onClick={() => void handleExportMovements("EXCEL")}
                          className="inline-flex h-8 items-center gap-1 rounded-xl border border-[#10B981]/40 bg-[#D1FAE5] px-2.5 text-xs font-semibold text-[#065F46] disabled:opacity-45"
                        >
                          <FileSpreadsheet className="h-3.5 w-3.5 text-[#10B981]" />
                          <span>Excel</span>
                        </TactileButton>

                        <TactileButton
                          type="button"
                          disabled={
                            displayedMovements.length === 0 || Boolean(exporting)
                          }
                          onClick={() => void handleExportMovements("PDF")}
                          className="inline-flex h-8 items-center gap-1 rounded-xl bg-[#0095EB] px-3 text-xs font-bold text-white hover:bg-[#007AC2] disabled:opacity-45"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          <span>PDF ({displayedMovements.length})</span>
                        </TactileButton>

                        {dataMode === "supabase" && (
                          <button
                            type="button"
                            onClick={() => void loadSupabaseMovements()}
                            disabled={loadingMov}
                            className="inline-flex h-8 items-center gap-1 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 text-xs font-semibold text-[#0B1C26]"
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 text-[#0095EB] ${
                                loadingMov ? "animate-spin" : ""
                              }`}
                            />
                          </button>
                        )}
                      </div>
                    </div>

                    {movPeriod === "custom" && (
                      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F4F7F9] p-2.5 border border-[#E2E8F0]">
                        <span className="text-xs font-semibold text-[#64748B]">
                          Período:
                        </span>
                        <input
                          type="date"
                          value={movStartDate}
                          onChange={(e) => setMovStartDate(e.target.value)}
                          className="h-8 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs"
                        />
                        <span className="text-xs text-[#64748B]">até</span>
                        <input
                          type="date"
                          value={movEndDate}
                          onChange={(e) => setMovEndDate(e.target.value)}
                          className="h-8 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs"
                        />
                      </div>
                    )}

                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                      <div className="relative lg:col-span-2">
                        <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#0095EB]" />
                        <input
                          type="text"
                          value={movSearch}
                          onChange={(e) => setMovSearch(e.target.value)}
                          placeholder="Rastrear produto, nº ou chave NF entrada, placa/carga, motorista..."
                          className="h-9 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] pl-8 pr-3 text-xs outline-none focus:border-[#0095EB] focus:bg-white"
                        />
                      </div>

                      <select
                        value={movStatus}
                        onChange={(e) =>
                          setMovStatus(
                            e.target.value as "ALL" | "OK" | "ESTORNO"
                          )
                        }
                        className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 text-xs font-semibold"
                      >
                        <option value="ALL">Status: Todos</option>
                        <option value="OK">Somente OK</option>
                        <option value="ESTORNO">Somente ESTORNO</option>
                      </select>

                      <select
                        value={movMotoristaId}
                        onChange={(e) => setMovMotoristaId(e.target.value)}
                        className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 text-xs font-medium"
                      >
                        <option value="">Todos Motoristas</option>
                        {driverFilterOptions.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.nome}
                          </option>
                        ))}
                      </select>

                      <select
                        value={movConferenteId}
                        onChange={(e) => setMovConferenteId(e.target.value)}
                        className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 text-xs font-medium"
                      >
                        <option value="">Todos Conferentes</option>
                        {confFilterOptions.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.nome} ({c.codigoPessoal})
                          </option>
                        ))}
                      </select>
                    </div>

                    <select
                      value={movCidadeUf}
                      onChange={(e) => setMovCidadeUf(e.target.value)}
                      className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 text-xs font-medium min-w-[200px]"
                    >
                      <option value="">Todas Cidades/UF</option>
                      {cityFilterOptions.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Tabela Rastreio Completo movimentacoes_saida */}
                  <div className="rounded-2xl border border-[#E2E8F0] bg-white shadow-2xs overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-[#E2E8F0] text-xs">
                        <thead className="bg-[#0B1C26] text-white">
                          <tr>
                            <th className="px-3.5 py-3 text-left font-bold">
                              Dia/Hora Saída
                            </th>
                            <th className="px-3.5 py-3 text-left font-bold">
                              Produto / Código
                            </th>
                            <th className="px-3.5 py-3 text-left font-bold">
                              NF de Entrada (Origem)
                            </th>
                            <th className="px-3.5 py-3 text-left font-bold">
                              Rota / Cidade-UF
                            </th>
                            <th className="px-3.5 py-3 text-left font-bold">
                              Motorista & Carga
                            </th>
                            <th className="px-3.5 py-3 text-left font-bold">
                              Conferente
                            </th>
                            <th className="px-3.5 py-3 text-left font-bold">
                              Status
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 bg-white">
                          {displayedMovements.length === 0 ? (
                            <tr>
                              <td
                                colSpan={7}
                                className="px-4 py-10 text-center text-xs text-[#64748B]"
                              >
                                Nenhuma movimentação registrada em
                                `movimentacoes_saida` para estes filtros.
                              </td>
                            </tr>
                          ) : (
                            displayedMovements.map((m) => (
                              <tr
                                key={m.id}
                                className={
                                  m.status === "ESTORNO"
                                    ? "bg-[#FEF3C7]/35"
                                    : m.estornada
                                    ? "bg-[#F4F7F9] opacity-80"
                                    : "hover:bg-[#E6F4FD]/30 transition"
                                }
                              >
                                <td className="px-3.5 py-3 font-mono text-[11px] text-[#0B1C26] whitespace-nowrap">
                                  {formatDateTimeBR(m.dataHoraSaida)}
                                </td>
                                <td className="px-3.5 py-3">
                                  <div
                                    className={`font-mono font-bold text-[#0B1C26] ${
                                      m.estornada ? "line-through text-[#64748B]" : ""
                                    }`}
                                  >
                                    {m.codigoItem}
                                  </div>
                                  {m.itemDescricao && (
                                    <div className="text-[11px] text-[#64748B] max-w-[220px] truncate">
                                      {m.itemDescricao}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3.5 py-3">
                                  <div className="font-mono font-bold text-[#0B1C26]">
                                    {m.numeroNfOrigem
                                      ? `NF ${m.numeroNfOrigem}`
                                      : "Sem NF"}
                                  </div>
                                  {m.chaveNfeOrigem && (
                                    <div className="font-mono text-[10px] text-[#64748B]">
                                      {m.chaveNfeOrigem}
                                    </div>
                                  )}
                                  {m.emitenteOrigem && (
                                    <div className="text-[10px] text-[#007AC2] truncate max-w-[220px]">
                                      {m.emitenteOrigem}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3.5 py-3">
                                  <div className="font-semibold text-[#007AC2]">
                                    {m.cidadeUf || "—"}
                                  </div>
                                  {m.rotaNome && (
                                    <div className="text-[11px] text-[#64748B]">
                                      {m.rotaNome}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3.5 py-3">
                                  <div className="flex items-center gap-1 font-medium text-[#0B1C26]">
                                    <UserCheck className="h-3.5 w-3.5 text-[#10B981] shrink-0" />
                                    <span>{m.motoristaNome || "—"}</span>
                                  </div>
                                  {m.cargaVeiculo && (
                                    <div className="mt-0.5 flex items-center gap-1 font-mono text-[11px] font-bold text-[#007AC2]">
                                      <Truck className="h-3 w-3 shrink-0" />
                                      <span>{m.cargaVeiculo}</span>
                                    </div>
                                  )}
                                </td>
                                <td className="px-3.5 py-3">
                                  <div className="font-medium text-[#0B1C26]">
                                    {m.conferenteNome || "—"}
                                  </div>
                                  {m.conferenteCodigo && (
                                    <div className="font-mono text-[10px] text-[#007AC2]">
                                      {m.conferenteCodigo}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3.5 py-3 whitespace-nowrap">
                                  <span
                                    className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-extrabold ${
                                      m.status === "ESTORNO"
                                        ? "bg-[#FEF3C7] text-[#92400E]"
                                        : m.estornada
                                        ? "bg-[#E2E8F0] text-[#475569]"
                                        : "bg-[#D1FAE5] text-[#065F46]"
                                    }`}
                                  >
                                    {m.status === "ESTORNO"
                                      ? "ESTORNO"
                                      : m.estornada
                                      ? "OK (ESTORNADA)"
                                      : "OK"}
                                  </span>
                                  {m.estornoMotivo && (
                                    <div className="mt-1 max-w-[180px] truncate text-[10px] text-[#92400E]">
                                      {m.estornoMotivo}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              ),
            },
          ]}
        />
      </div>

      {/* Modal de Regularização Administrativa (Opção A e Opção B, preservando log original) */}
      <AnimatePresence>
        {modalExc && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1C26]/70 p-4 backdrop-blur-xs"
          >
            <motion.div
              initial={{ scale: 0.96, y: 12 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.96, y: 12 }}
              className="w-full max-w-xl rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
            >
              <div className="flex items-center justify-between bg-[#0B1C26] px-5 py-4 text-white">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#00B4D8]">
                    Regularização Auditável (Preserva Log Original)
                  </span>
                  <h3 className="text-base font-bold">
                    Exceção: <span className="font-mono">{modalExc.codigoItem}</span>
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setModalExc(null)}
                  className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] p-3 text-xs grid gap-1.5 sm:grid-cols-2">
                  <div>
                    <span className="text-[#64748B]">Motivo: </span>
                    <strong className="text-[#991B1B]">{modalExc.motivo}</strong>
                  </div>
                  <div>
                    <span className="text-[#64748B]">Data/Hora Bip: </span>
                    <strong className="font-mono">
                      {formatDateTimeBR(modalExc.dataHoraBip)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[#64748B]">Cidade/UF: </span>
                    <strong>{modalExc.cidadeUf || "Não informada"}</strong>
                  </div>
                  <div>
                    <span className="text-[#64748B]">Motorista / Carga: </span>
                    <strong>
                      {modalExc.motoristaNome || "—"}
                      {modalExc.cargaVeiculo ? ` (${modalExc.cargaVeiculo})` : ""}
                    </strong>
                  </div>
                </div>

                {regLoading && (
                  <LaborIllusionProgress
                    title="Executando Regularização E6"
                    steps={REG_STEPS}
                    currentStepIndex={regStepIdx}
                  />
                )}

                {regError && (
                  <ShakeFeedback shakeKey={regError}>
                    <div className="flex items-center gap-2 rounded-xl border border-[#EF4444]/40 bg-[#FEE2E2] p-3 text-xs font-semibold text-[#991B1B]">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-[#EF4444]" />
                      <span>{regError}</span>
                    </div>
                  </ShakeFeedback>
                )}

                {/* Seletor Opção A vs Opção B */}
                <div className="grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRegOption("VINCULADO_NF");
                      setRegError(null);
                    }}
                    className={`rounded-xl border p-3 text-left transition ${
                      regOption === "VINCULADO_NF"
                        ? "border-[#0095EB] bg-[#E6F4FD] ring-2 ring-[#0095EB]/20"
                        : "border-[#E2E8F0] bg-white hover:bg-[#F4F7F9]"
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-bold text-[#0B1C26]">
                      <Link2 className="h-4 w-4 text-[#0095EB]" />
                      <span>Opção A: Vincular a NF</span>
                    </div>
                    <p className="mt-1 text-[11px] text-[#64748B]">
                      Cria entrada retroativa auditada, baixa saldo e atualiza
                      para VINCULADO_NF.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setRegOption("AJUSTE_MANUAL");
                      setRegError(null);
                    }}
                    className={`rounded-xl border p-3 text-left transition ${
                      regOption === "AJUSTE_MANUAL"
                        ? "border-[#F59E0B] bg-[#FEF3C7]/70 ring-2 ring-[#F59E0B]/20"
                        : "border-[#E2E8F0] bg-white hover:bg-[#F4F7F9]"
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-bold text-[#0B1C26]">
                      <Wrench className="h-4 w-4 text-[#F59E0B]" />
                      <span>Opção B: Ajuste Manual</span>
                    </div>
                    <p className="mt-1 text-[11px] text-[#64748B]">
                      Registra erro/ajuste manual com observação obrigatória
                      (AJUSTE_MANUAL).
                    </p>
                  </button>
                </div>

                {regOption === "VINCULADO_NF" ? (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#0B1C26] mb-1">
                        Selecionar NF já cadastrada (ou busque abaixo)
                      </label>
                      <input
                        type="text"
                        value={nfSearchQuery}
                        onChange={(e) => setNfSearchQuery(e.target.value)}
                        placeholder="Filtrar NF por número, emitente, destinatário ou cidade..."
                        className="mb-2 h-9 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 text-xs outline-none focus:border-[#0095EB] focus:bg-white"
                      />
                      <select
                        value={selectedNfId}
                        onChange={(e) => {
                          setSelectedNfId(e.target.value);
                          if (e.target.value) setManualChave44("");
                        }}
                        className="h-10 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 text-xs font-medium"
                      >
                        <option value="">
                          — Selecione uma NF da lista (ou digite a chave abaixo) —
                        </option>
                        {nfOptionsForModal.map((nf) => (
                          <option key={nf.id} value={nf.id}>
                            NF {nf.numeroNf} • {nf.emitente} → {nf.cidadeUf} (
                            {nf.status})
                          </option>
                        ))}
                      </select>
                    </div>

                    {!selectedNfId && (
                      <div>
                        <label className="block text-xs font-semibold text-[#0B1C26] mb-1">
                          Ou informar Chave de Acesso da NF-e (44 dígitos)
                        </label>
                        <input
                          type="text"
                          value={manualChave44}
                          onChange={(e) => setManualChave44(e.target.value)}
                          placeholder="44 dígitos numéricos da DANFE (validada via Módulo 11)"
                          className="h-10 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 font-mono text-xs outline-none focus:border-[#0095EB] focus:bg-white"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-semibold text-[#0B1C26] mb-1">
                        Observação Administrativa (opcional)
                      </label>
                      <input
                        type="text"
                        value={regObservacao}
                        onChange={(e) => setRegObservacao(e.target.value)}
                        placeholder="Ex.: XML importado após descarga / DANFE conferida no escritório"
                        className="h-10 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 text-xs"
                      />
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-[#0B1C26] mb-1">
                      Observação Obrigatória (AJUSTE_MANUAL) *
                    </label>
                    <textarea
                      rows={3}
                      value={regObservacao}
                      onChange={(e) => setRegObservacao(e.target.value)}
                      placeholder="Descreva o motivo do ajuste/erro manual (mínimo 3 caracteres — gravado em auditoria imutável)..."
                      className="w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] p-3 text-xs outline-none focus:border-[#0095EB] focus:bg-white"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#E2E8F0] bg-[#F4F7F9] px-5 py-3.5">
                <button
                  type="button"
                  onClick={() => setModalExc(null)}
                  className="rounded-xl border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-semibold text-[#0B1C26]"
                >
                  Cancelar
                </button>
                <TactileButton
                  type="button"
                  disabled={regLoading}
                  onClick={() => void handleConfirmRegularization()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0095EB] px-4 py-2 text-xs font-bold text-white shadow hover:bg-[#007AC2] disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>
                    {regLoading
                      ? "Regularizando..."
                      : "Confirmar Regularização (REGULARIZADO)"}
                  </span>
                </TactileButton>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </AppShell>
  );
}
