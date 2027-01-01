"use client";

import React, { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  CheckSquare,
  Eye,
  FileDown,
  Search,
  Send,
  Square,
  Zap,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import {
  buildVolumeSearchText,
  NfDetailsDrawer,
} from "@/components/modals/NfDetailsDrawer";
import { useWms } from "@/components/providers/WmsProvider";
import { NfStatusBadge, PrazoBadge } from "@/components/ui/StatusBadge";
import {
  LaborIllusionProgress,
  runLaborIllusionSequence,
} from "@/components/ux/LaborIllusionProgress";
import { TactileButton } from "@/components/ux/TactileButton";
import { exportConsultaMercadoriaToPDF } from "@/lib/export";
import { buildDocumentTreeGroups } from "@/lib/nfe/tree-linking";
import {
  AwaitingXmlChips,
  CteGroupHeader,
  formatShortDocNumber,
  MdfeGroupHeader,
  PdfFallbackBadge,
} from "@/components/wms/FiscalTreeBadges";
import {
  computePrazoInfo,
  formatDateBR,
  formatPlate,
  getDocumentoFiscalInfo,
} from "@/lib/nfe-parser";
import { matchesPostelSearch } from "@/lib/postel";
import { maskCnpj } from "@/lib/security/masking";
import {
  hasAnyAdminPermission,
  hasPermission,
  isEscritorioOrAdm,
} from "@/lib/security/permissions";
import type { CorPrazo, NotaFiscal, StatusNF } from "@/types/wms";

const AUTH_STEPS = [
  "Validando seleção de notas fiscais...",
  "Liberando cargas para conferência de saída...",
  "Registrando autorização em auditoria...",
];

const PDF_CONSULTA_STEPS = [
  "Carregando dados e logo oficial da empresa...",
  "Organizando emitente, NF, data e status...",
  "Gerando comprovante PDF da consulta...",
];

export default function EstoqueRastreioPage() {
  const {
    state,
    currentUser,
    authorizeDispatch,
    saveAdminReceivingAndDeadline,
  } = useWms();

  const [query, setQuery] = useState("");
  const [cityFilter, setCityFilter] = useState("TODAS");
  const [statusFilter, setStatusFilter] = useState<"TODOS" | StatusNF>("TODOS");
  const [corFilter, setCorFilter] = useState<"TODAS" | CorPrazo>("TODAS");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [authorizing, setAuthorizing] = useState(false);
  const [authStepIdx, setAuthStepIdx] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [editingDeadlineNfId, setEditingDeadlineNfId] = useState<string | null>(
    null
  );
  const [boxDraft, setBoxDraft] = useState("");
  const [deadlineDraft, setDeadlineDraft] = useState("");
  const [deadlineReason, setDeadlineReason] = useState("");
  const [selectedNfId, setSelectedNfId] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [pdfStepIdx, setPdfStepIdx] = useState(0);
  const [collapsedTreeIds, setCollapsedTreeIds] = useState<
    Record<string, boolean>
  >({});

  const ctesById = useMemo(
    () => new Map(state.cteDocumentos.map((c) => [c.id, c])),
    [state.cteDocumentos]
  );
  const mdfesById = useMemo(
    () => new Map(state.mdfeDocumentos.map((m) => [m.id, m])),
    [state.mdfeDocumentos]
  );

  const canEditDeadlineOrBox = hasPermission(currentUser, "recebimentoPrazos");
  const canDownloadConsultaPdf =
    isEscritorioOrAdm(currentUser) || hasAnyAdminPermission(currentUser);

  const activeStockNfs = useMemo(
    () =>
      state.notasFiscais.filter(
        (n) =>
          n.ativo &&
          [
            "CONFERIDA",
            "DIVERGENTE",
            "ARMAZENADA",
            "AUTORIZADA_PARA_ENVIO",
          ].includes(n.status)
      ),
    [state.notasFiscais]
  );

  const shippedNfs = useMemo(
    () =>
      state.notasFiscais.filter((n) => n.ativo && n.status === "ENVIADA"),
    [state.notasFiscais]
  );

  const cities = useMemo(
    () =>
      Array.from(
        new Set(
          [...activeStockNfs, ...shippedNfs].map(
            (n) => `${n.destinatarioCidade}/${n.destinatarioUf}`
          )
        )
      ).sort(),
    [activeStockNfs, shippedNfs]
  );

  const matchesFilters = useCallback(
    (nf: NotaFiscal) => {
      const cityUf = `${nf.destinatarioCidade}/${nf.destinatarioUf}`;
      if (cityFilter !== "TODAS" && cityUf !== cityFilter) return false;
      const prazo = computePrazoInfo(nf.dataLimiteEntrega);
      if (corFilter !== "TODAS" && prazo.cor !== corFilter) return false;

      if (!query.trim()) return true;
      const nfVolumes = state.volumes
        .filter((v) => v.notaFiscalId === nf.id)
        .map((v) => buildVolumeSearchText(v, nf.quantidadeVolumesEsperada))
        .join(" ");
      const nfProdTexts = state.nfItens
        .filter((it) => it.nfId === nf.id && it.ativo)
        .map((it) => `${it.cProd} ${it.cEan} ${it.cEanTrib} ${it.xProd}`)
        .join(" ");

      const sessaoSaida = nf.sessaoSaidaId
        ? state.sessoes.find((s) => s.id === nf.sessaoSaidaId)
        : undefined;
      const linkedCte = nf.cteId ? ctesById.get(nf.cteId) : undefined;
      const linkedMdfe = nf.mdfeId ? mdfesById.get(nf.mdfeId) : undefined;

      const haystack = [
        nf.chaveAcesso,
        nf.numeroNf,
        linkedCte?.numero || "",
        linkedCte?.chave || "",
        linkedCte?.remetente || "",
        linkedMdfe?.numero || "",
        linkedMdfe?.chave || "",
        nf.emitenteRazaoSocial,
        nf.emitenteNomeFantasia || "",
        nf.emitenteCnpj,
        nf.destinatarioNome,
        nf.destinatarioDocumento,
        nf.destinatarioCidade,
        nf.destinatarioUf,
        cityUf,
        nf.placaEntrada || "",
        nf.motoristaEntrada || "",
        nf.conferenteEntradaResumo || "",
        nf.localizacaoArmazem || "",
        sessaoSaida?.motoristaNome || "",
        sessaoSaida?.placaVeiculo || "",
        nfVolumes,
        nfProdTexts,
      ].join(" ");

      // Lei de Postel na pesquisa global: ignora acentos, pontos, traços e barras
      return matchesPostelSearch(haystack, query);
    },
    [
      state.volumes,
      state.nfItens,
      state.sessoes,
      ctesById,
      mdfesById,
      query,
      cityFilter,
      corFilter,
    ]
  );

  const filteredActive = useMemo(() => {
    if (statusFilter === "ENVIADA") return [];
    return activeStockNfs.filter((nf) => {
      if (statusFilter !== "TODOS" && nf.status !== statusFilter) return false;
      return matchesFilters(nf);
    });
  }, [activeStockNfs, statusFilter, matchesFilters]);

  const filteredShipped = useMemo(() => {
    if (statusFilter !== "ENVIADA" && !(statusFilter === "TODOS" && query.trim())) {
      return [];
    }
    return shippedNfs.filter(matchesFilters);
  }, [shippedNfs, statusFilter, query, matchesFilters]);

  const filtered =
    statusFilter === "ENVIADA" ? filteredShipped : filteredActive;

  const pdfConsultaResults = useMemo(() => {
    if (statusFilter === "ENVIADA") return filteredShipped;
    if (statusFilter === "TODOS" && query.trim()) {
      return [...filteredActive, ...filteredShipped];
    }
    return filteredActive;
  }, [statusFilter, query, filteredActive, filteredShipped]);

  const handleDownloadConsultaPdf = async () => {
    if (!canDownloadConsultaPdf || pdfConsultaResults.length === 0) return;
    setExportingPdf(true);
    try {
      await runLaborIllusionSequence(
        PDF_CONSULTA_STEPS.length,
        setPdfStepIdx,
        120
      );
      await exportConsultaMercadoriaToPDF({
        empresaConfig: state.empresaConfig,
        notasFiscais: pdfConsultaResults,
        sessoes: state.sessoes,
        registrosEnviados: state.registrosEnviados,
        cteDocumentos: state.cteDocumentos,
        mdfeDocumentos: state.mdfeDocumentos,
        searchQuery: query,
      });
    } finally {
      setExportingPdf(false);
    }
  };

  const selectedNf = useMemo(
    () =>
      selectedNfId
        ? state.notasFiscais.find((n) => n.id === selectedNfId && n.ativo) ??
          null
        : null,
    [selectedNfId, state.notasFiscais]
  );

  const selectedNfVolumes = useMemo(
    () =>
      selectedNf
        ? state.volumes.filter((v) => v.notaFiscalId === selectedNf.id)
        : [],
    [selectedNf, state.volumes]
  );

  const selectedEntradaSessao = useMemo(
    () =>
      selectedNf?.sessaoEntradaId
        ? state.sessoes.find((s) => s.id === selectedNf.sessaoEntradaId) ?? null
        : null,
    [selectedNf, state.sessoes]
  );

  const selectedSaidaSessao = useMemo(
    () =>
      selectedNf?.sessaoSaidaId
        ? state.sessoes.find((s) => s.id === selectedNf.sessaoSaidaId) ?? null
        : null,
    [selectedNf, state.sessoes]
  );

  const selectedRegistroEnviado = useMemo(
    () =>
      selectedNf
        ? state.registrosEnviados.find(
            (r) => r.notaFiscalId === selectedNf.id
          ) ?? null
        : null,
    [selectedNf, state.registrosEnviados]
  );

  const openDeadlineEditor = (nf: NotaFiscal) => {
    setSelectedNfId(null);
    setEditingDeadlineNfId(nf.id);
    setBoxDraft(nf.localizacaoArmazem ?? "");
    setDeadlineDraft(nf.dataLimiteEntrega ?? "");
    setDeadlineReason("");
    window.setTimeout(() => {
      document
        .getElementById(`nf-card-${nf.id}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 120);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleAuthorize = async () => {
    setAuthorizing(true);
    try {
      await runLaborIllusionSequence(AUTH_STEPS.length, setAuthStepIdx, 140);
      const res = await authorizeDispatch(selectedIds);
      if (!res.ok) {
        setFeedback(res.message || "Não foi possível autorizar.");
        return;
      }
      setSelectedIds([]);
      setFeedback(
        `${res.count} NF(s) alterada(s) para AUTORIZADA_PARA_ENVIO e liberada(s) para os conferentes na Saída.`
      );
    } finally {
      setAuthorizing(false);
    }
  };

  return (
    <AppShell
      requiredArea="ADMIN"
      requiredPermission="estoqueAutorizarEnvio"
      title="Estoque do Galpão & Rastreio Global"
      subtitle="Pesquisa tolerante (Lei de Postel): busca sem acentos, pontos, traços ou barras"
    >
      <div className="space-y-4">
        {authorizing && (
          <LaborIllusionProgress
            title="Autorizando Expedição"
            steps={AUTH_STEPS}
            currentStepIndex={authStepIdx}
          />
        )}

        {exportingPdf && (
          <LaborIllusionProgress
            title="Gerando PDF da Consulta"
            steps={PDF_CONSULTA_STEPS}
            currentStepIndex={pdfStepIdx}
          />
        )}

        {feedback && !authorizing && (
          <div className="flex items-center gap-2 rounded-xl border border-[#10B981]/40 bg-[#D1FAE5] px-4 py-3 text-xs font-semibold text-[#065F46]">
            <CheckCircle2 className="h-4 w-4 text-[#10B981]" />
            <span>{feedback}</span>
          </div>
        )}

        {/* Barra de Pesquisa Global + Filtros */}
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs space-y-3">
          <div className="relative">
            <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#0095EB]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ex.: 12345678000190 encontra 12.345.678/0001-90 • sao paulo encontra São Paulo • NF, placa, volume, descrição, CONF-XXXX"
              className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] pl-10 pr-4 text-xs sm:text-sm outline-none focus:border-[#0095EB] focus:bg-white"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <select
                value={cityFilter}
                onChange={(e) => setCityFilter(e.target.value)}
                className="h-9 rounded-lg border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 text-xs font-medium"
              >
                <option value="TODAS">Todas Cidades/UF</option>
                {cities.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as "TODOS" | StatusNF)
                }
                className="h-9 rounded-lg border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 text-xs font-medium"
              >
                <option value="TODOS">Todos Status (Ativo)</option>
                <option value="ARMAZENADA">Armazenada</option>
                <option value="AUTORIZADA_PARA_ENVIO">Autorizada p/ Envio</option>
                <option value="CONFERIDA">Conferida (Aguard. ADM)</option>
                <option value="DIVERGENTE">Divergente</option>
                <option value="ENVIADA">Já Enviada (Saiu do Galpão)</option>
              </select>

              <select
                value={corFilter}
                onChange={(e) =>
                  setCorFilter(e.target.value as "TODAS" | CorPrazo)
                }
                className="h-9 rounded-lg border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 text-xs font-medium"
              >
                <option value="TODAS">Todas Cores de Prazo</option>
                <option value="VERMELHO">Vermelho (&lt; 7d / Vencida)</option>
                <option value="AMARELO">Amarelo (7 a 15d)</option>
                <option value="VERDE">Verde (&gt; 15d)</option>
                <option value="SEM_PRAZO">Neutro (Sem Prazo)</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canDownloadConsultaPdf && (
                <TactileButton
                  type="button"
                  disabled={pdfConsultaResults.length === 0 || exportingPdf}
                  onClick={() => void handleDownloadConsultaPdf()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0B1C26] px-3.5 text-xs font-bold text-white shadow hover:bg-[#132A38] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <FileDown className="h-3.5 w-3.5 text-[#00B4D8]" />
                  <span>
                    Baixar PDF da Consulta
                    {pdfConsultaResults.length > 0
                      ? ` (${pdfConsultaResults.length})`
                      : ""}
                  </span>
                </TactileButton>
              )}

              <Link
                href="/admin/saida-e6"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#0095EB]/40 bg-[#E6F4FD] px-3 text-xs font-bold text-[#007AC2] hover:bg-[#0095EB] hover:text-white transition"
              >
                <Zap className="h-3.5 w-3.5" />
                <span>Operação E6 (Sem NF)</span>
              </Link>

              <TactileButton
                type="button"
                disabled={selectedIds.length === 0 || authorizing}
                onClick={() => void handleAuthorize()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0095EB] px-3.5 text-xs font-bold text-white shadow hover:bg-[#007AC2] disabled:opacity-45"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Autorizar Envio ({selectedIds.length})</span>
              </TactileButton>
            </div>
          </div>

          {canDownloadConsultaPdf && pdfConsultaResults.length === 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-[#F59E0B]/40 bg-[#FEF3C7]/60 px-3 py-2 text-xs font-semibold text-[#92400E]">
              <AlertCircle className="h-4 w-4 shrink-0 text-[#F59E0B]" />
              <span>
                Produto não encontrado — possivelmente ainda não deu entrada no
                galpão.
              </span>
            </div>
          )}
        </div>

        {/* Lista de Estoque Agrupada em Árvore (MDF-e -> CT-e -> NF-e) */}
        {(() => {
          const relevantCteIds = new Set(
            filtered.map((n) => n.cteId).filter((x): x is string => Boolean(x))
          );
          const relevantMdfeIds = new Set(
            filtered.map((n) => n.mdfeId).filter((x): x is string => Boolean(x))
          );
          for (const c of state.cteDocumentos) {
            if (relevantCteIds.has(c.id) && c.mdfeId) {
              relevantMdfeIds.add(c.mdfeId);
            }
          }

          const stockTree = buildDocumentTreeGroups({
            notasFiscais: filtered,
            mdfeDocumentos: state.mdfeDocumentos.filter((m) =>
              relevantMdfeIds.has(m.id)
            ),
            cteDocumentos: state.cteDocumentos.filter((c) =>
              relevantCteIds.has(c.id)
            ),
            documentosVinculados: state.documentosVinculados,
          });

          const renderStockNfCard = (nf: NotaFiscal) => {
            const prazo = computePrazoInfo(nf.dataLimiteEntrega);
            const selected = selectedIds.includes(nf.id);
            const canAuthorize =
              nf.status === "ARMAZENADA" || nf.status === "CONFERIDA";
            const nfVols = state.volumes.filter(
              (v) => v.notaFiscalId === nf.id
            );
            const matchedVolumesCount = query.trim()
              ? nfVols.filter((v) =>
                  matchesPostelSearch(
                    buildVolumeSearchText(v, nf.quantidadeVolumesEsperada),
                    query
                  )
                ).length
              : 0;
            const shippedVolsCount = nfVols.filter(
              (v) => v.conferidoSaida
            ).length;
            const linkedCte = nf.cteId ? ctesById.get(nf.cteId) : undefined;
            const linkedMdfe = nf.mdfeId ? mdfesById.get(nf.mdfeId) : undefined;

            return (
              <div
                key={nf.id}
                id={`nf-card-${nf.id}`}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedNfId(nf.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedNfId(nf.id);
                  }
                }}
                className="cursor-pointer border-l-4 border-l-transparent p-4 space-y-2.5 hover:border-l-[#0095EB] hover:bg-[#E6F4FD]/45 focus:bg-[#E6F4FD]/45 focus:outline-none transition"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    {canAuthorize ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelect(nf.id);
                        }}
                        className="mt-0.5 text-[#64748B] hover:text-[#0095EB]"
                        aria-label={`Selecionar NF ${nf.numeroNf}`}
                      >
                        {selected ? (
                          <CheckSquare className="h-5 w-5 text-[#0095EB]" />
                        ) : (
                          <Square className="h-5 w-5 text-slate-400" />
                        )}
                      </button>
                    ) : (
                      <div className="w-5" />
                    )}

                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {getDocumentoFiscalInfo(nf.chaveAcesso).tipo === "CTE" && (
                          <span className="rounded bg-[#7C3AED] px-2 py-0.5 font-mono text-[10px] font-extrabold text-white">
                            CT-e
                          </span>
                        )}
                        <span className="font-mono text-sm font-bold text-[#0B1C26]">
                          {getDocumentoFiscalInfo(nf.chaveAcesso).tipo === "CTE"
                            ? `CT-e ${nf.numeroNf}`
                            : `NF ${nf.numeroNf}`}
                        </span>
                        <NfStatusBadge status={nf.status} />
                        <PrazoBadge cor={prazo.cor} label={prazo.label} />
                        {nf.origemDados === "PDF_FALLBACK" && (
                          <PdfFallbackBadge compact />
                        )}
                        {linkedCte && (
                          <span className="rounded bg-[#7C3AED]/15 px-2 py-0.5 font-mono text-[10px] font-bold text-[#6D28D9]">
                            CT-e {formatShortDocNumber(linkedCte.numero)}
                          </span>
                        )}
                        {linkedMdfe && (
                          <span className="rounded bg-[#0B1C26]/10 px-2 py-0.5 font-mono text-[10px] font-bold text-[#0B1C26]">
                            MDF-e {formatShortDocNumber(linkedMdfe.numero)}
                          </span>
                        )}
                        {matchedVolumesCount > 0 && (
                          <span className="rounded-full bg-[#0095EB] px-2 py-0.5 text-[10px] font-bold text-white">
                            {matchedVolumesCount} volume(s) na busca
                          </span>
                        )}
                      </div>

                      <p className="text-xs font-semibold text-[#0B1C26]">
                        Emitente: {nf.emitenteNomeFantasia || nf.emitenteRazaoSocial}{" "}
                        <span className="font-mono text-[#64748B]">
                          ({maskCnpj(nf.emitenteCnpj)})
                        </span>
                      </p>
                      <p className="text-xs text-[#0B1C26]">
                        Destinatário: <strong>{nf.destinatarioNome}</strong> —{" "}
                        <span className="font-bold text-[#007AC2]">
                          {nf.destinatarioCidade}/{nf.destinatarioUf}
                        </span>
                      </p>
                      <p className="text-[11px] text-[#64748B]">
                        Box: <strong>{nf.localizacaoArmazem || "—"}</strong> •
                        Prazo:{" "}
                        <strong>{formatDateBR(nf.dataLimiteEntrega)}</strong> •
                        Entrada: {nf.motoristaEntrada} (
                        {formatPlate(nf.placaEntrada || "")}) •{" "}
                        {nf.conferenteEntradaResumo}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1.5">
                    <span className="font-mono text-xs font-bold text-[#0B1C26]">
                      {nf.quantidadeVolumesConferidaEntrada}/
                      {nf.quantidadeVolumesEsperada} vols
                      {shippedVolsCount > 0 &&
                        nf.status !== "ENVIADA" &&
                        ` • ${shippedVolsCount} saiu`}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[#E6F4FD] px-2 py-0.5 text-[11px] font-semibold text-[#007AC2]">
                      <Eye className="h-3 w-3" />
                      <span>Ver volumes →</span>
                    </span>
                    {canEditDeadlineOrBox && nf.status !== "ENVIADA" && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (editingDeadlineNfId === nf.id) {
                            setEditingDeadlineNfId(null);
                          } else {
                            setEditingDeadlineNfId(nf.id);
                            setBoxDraft(nf.localizacaoArmazem ?? "");
                            setDeadlineDraft(nf.dataLimiteEntrega ?? "");
                            setDeadlineReason("");
                          }
                        }}
                        className="text-[11px] font-bold text-[#0095EB] underline hover:text-[#007AC2]"
                      >
                        Alterar Prazo / Box
                      </button>
                    )}
                  </div>
                </div>

                {editingDeadlineNfId === nf.id && canEditDeadlineOrBox && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                    className="ml-8 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] p-3 flex flex-wrap items-end gap-2"
                  >
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-[#64748B] mb-1">
                        Box / Rua
                      </label>
                      <input
                        type="text"
                        value={boxDraft}
                        onChange={(e) => setBoxDraft(e.target.value)}
                        placeholder="Ex.: Rua B - Box 04"
                        className="h-9 w-36 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-[#64748B] mb-1">
                        Data Limite
                      </label>
                      <input
                        type="date"
                        value={deadlineDraft}
                        onChange={(e) => setDeadlineDraft(e.target.value)}
                        className="h-9 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs"
                      />
                    </div>
                    <div className="flex-1 min-w-[180px]">
                      <label className="block text-[10px] font-bold uppercase text-[#64748B] mb-1">
                        Motivo (auditoria)
                      </label>
                      <input
                        type="text"
                        value={deadlineReason}
                        onChange={(e) => setDeadlineReason(e.target.value)}
                        placeholder="Motivo da alteração de prazo ou box"
                        className="h-9 w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs"
                      />
                    </div>
                    <TactileButton
                      type="button"
                      onClick={async () => {
                        const r = await saveAdminReceivingAndDeadline({
                          notaFiscalId: nf.id,
                          localizacaoArmazem: boxDraft.trim() || null,
                          dataLimiteEntrega: deadlineDraft || null,
                          motivo: deadlineReason,
                        });
                        if (r.ok) {
                          setEditingDeadlineNfId(null);
                          setFeedback(
                            `Prazo/Box da NF ${nf.numeroNf} atualizado com log de auditoria.`
                          );
                        }
                      }}
                      className="h-9 rounded-lg bg-[#0B1C26] px-3 text-xs font-bold text-white"
                    >
                      Salvar
                    </TactileButton>
                  </div>
                )}
              </div>
            );
          };

          return (
            <div className="space-y-3">
              {stockTree.mdfeGroups.map((group) => {
                const mExp =
                  collapsedTreeIds[`est-mdfe-${group.mdfe.id}`] !== true;
                return (
                  <div
                    key={group.mdfe.id}
                    className="rounded-2xl border border-[#0B1C26]/20 bg-white p-3.5 shadow-2xs space-y-2.5"
                  >
                    <MdfeGroupHeader
                      group={group}
                      isExpanded={mExp}
                      onToggle={() =>
                        setCollapsedTreeIds((prev) => ({
                          ...prev,
                          [`est-mdfe-${group.mdfe.id}`]: mExp,
                        }))
                      }
                    />
                    {mExp && (
                      <div className="pl-2 sm:pl-4 space-y-2.5">
                        {group.ctes.map((branch) => {
                          const cExp =
                            collapsedTreeIds[`est-cte-${branch.cte.id}`] !==
                            true;
                          return (
                            <div key={branch.cte.id} className="space-y-2">
                              <CteGroupHeader
                                branch={branch}
                                isExpanded={cExp}
                                onToggle={() =>
                                  setCollapsedTreeIds((prev) => ({
                                    ...prev,
                                    [`est-cte-${branch.cte.id}`]: cExp,
                                  }))
                                }
                              />
                              {cExp && (
                                <div className="rounded-xl border border-[#E2E8F0] bg-white divide-y divide-slate-100 overflow-hidden">
                                  {branch.notasFiscais.map(renderStockNfCard)}
                                  {branch.aguardandoXmlChaves.length > 0 && (
                                    <div className="p-3">
                                      <AwaitingXmlChips
                                        chaves={branch.aguardandoXmlChaves}
                                      />
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}

                        {group.notasDiretas.length > 0 && (
                          <div className="rounded-xl border border-[#E2E8F0] bg-white divide-y divide-slate-100 overflow-hidden">
                            {group.notasDiretas.map(renderStockNfCard)}
                          </div>
                        )}
                        <AwaitingXmlChips chaves={group.aguardandoXmlChaves} />
                      </div>
                    )}
                  </div>
                );
              })}

              {stockTree.standaloneCtes.map((branch) => {
                const cExp =
                  collapsedTreeIds[`est-cte-${branch.cte.id}`] !== true;
                return (
                  <div
                    key={branch.cte.id}
                    className="rounded-2xl border border-[#7C3AED]/30 bg-white p-3.5 shadow-2xs space-y-2.5"
                  >
                    <CteGroupHeader
                      branch={branch}
                      isExpanded={cExp}
                      onToggle={() =>
                        setCollapsedTreeIds((prev) => ({
                          ...prev,
                          [`est-cte-${branch.cte.id}`]: cExp,
                        }))
                      }
                    />
                    {cExp && (
                      <div className="rounded-xl border border-[#E2E8F0] bg-white divide-y divide-slate-100 overflow-hidden">
                        {branch.notasFiscais.map(renderStockNfCard)}
                        {branch.aguardandoXmlChaves.length > 0 && (
                          <div className="p-3">
                            <AwaitingXmlChips
                              chaves={branch.aguardandoXmlChaves}
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {stockTree.standaloneNfs.length > 0 && (
                <div className="rounded-2xl border border-[#E2E8F0] bg-white shadow-2xs overflow-hidden">
                  <div className="divide-y divide-slate-100">
                    {stockTree.standaloneNfs.map(renderStockNfCard)}
                  </div>
                </div>
              )}

              {filtered.length === 0 && (
                <div className="rounded-2xl border border-[#E2E8F0] bg-white shadow-2xs overflow-hidden">
                  <p className="p-8 text-center text-xs text-[#64748B]">
                    Nenhuma NF encontrada para os filtros aplicados.
                  </p>
                </div>
              )}
            </div>
          );
        })()}

        {/* Resultados complementares de NFs já enviadas na pesquisa global */}
        {statusFilter === "TODOS" &&
          query.trim() &&
          filteredShipped.length > 0 && (
            <div className="rounded-2xl border border-[#0095EB]/30 bg-white shadow-2xs overflow-hidden">
              <div className="border-b border-[#E2E8F0] bg-[#E6F4FD]/60 px-4 py-2.5 flex items-center justify-between">
                <span className="text-xs font-bold text-[#007AC2]">
                  Expedidos / Já Saíram do Galpão ({filteredShipped.length}{" "}
                  encontrada(s) na busca)
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {filteredShipped.map((nf) => {
                  const prazo = computePrazoInfo(nf.dataLimiteEntrega);
                  return (
                    <div
                      key={nf.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedNfId(nf.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedNfId(nf.id);
                        }
                      }}
                      className="cursor-pointer border-l-4 border-l-transparent p-4 flex flex-wrap items-center justify-between gap-3 hover:border-l-[#0095EB] hover:bg-[#E6F4FD]/45 transition"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {getDocumentoFiscalInfo(nf.chaveAcesso).tipo === "CTE" && (
                            <span className="rounded bg-[#7C3AED] px-2 py-0.5 font-mono text-[10px] font-extrabold text-white">
                              CT-e
                            </span>
                          )}
                          <span className="font-mono text-sm font-bold text-[#0B1C26]">
                            {getDocumentoFiscalInfo(nf.chaveAcesso).tipo === "CTE"
                              ? `CT-e ${nf.numeroNf}`
                              : `NF ${nf.numeroNf}`}
                          </span>
                          <NfStatusBadge status={nf.status} />
                          <PrazoBadge cor={prazo.cor} label={prazo.label} />
                        </div>
                        <p className="text-xs text-[#64748B]">
                          {nf.emitenteNomeFantasia || nf.emitenteRazaoSocial} →{" "}
                          <strong className="text-[#0B1C26]">
                            {nf.destinatarioNome}
                          </strong>{" "}
                          ({nf.destinatarioCidade}/{nf.destinatarioUf})
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1 rounded-lg bg-[#E6F4FD] px-2.5 py-1 text-xs font-semibold text-[#007AC2]">
                        <Eye className="h-3.5 w-3.5" />
                        <span>Ver saída & volumes →</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
      </div>

      <NfDetailsDrawer
        nf={selectedNf}
        volumes={selectedNfVolumes}
        nfItens={
          selectedNf
            ? state.nfItens.filter((it) => it.nfId === selectedNf.id && it.ativo)
            : []
        }
        cteDoc={
          selectedNf?.cteId ? ctesById.get(selectedNf.cteId) ?? null : null
        }
        mdfeDoc={
          selectedNf?.mdfeId ? mdfesById.get(selectedNf.mdfeId) ?? null : null
        }
        entradaSessao={selectedEntradaSessao}
        saidaSessao={selectedSaidaSessao}
        bipagens={state.bipagens}
        registroEnviado={selectedRegistroEnviado}
        usuarios={state.usuarios}
        searchQuery={query}
        canEditDeadlineOrBox={canEditDeadlineOrBox}
        onClose={() => setSelectedNfId(null)}
        onEditDeadlineOrBox={openDeadlineEditor}
      />
    </AppShell>
  );
}
