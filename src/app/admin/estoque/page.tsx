"use client";

import React, { useMemo, useState } from "react";
import {
  CheckCircle2,
  CheckSquare,
  Search,
  Send,
  Square,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useWms } from "@/components/providers/WmsProvider";
import { NfStatusBadge, PrazoBadge } from "@/components/ui/StatusBadge";
import {
  LaborIllusionProgress,
  runLaborIllusionSequence,
} from "@/components/ux/LaborIllusionProgress";
import { TactileButton } from "@/components/ux/TactileButton";
import {
  computePrazoInfo,
  formatDateBR,
  formatPlate,
} from "@/lib/nfe-parser";
import { matchesPostelSearch } from "@/lib/postel";
import { hasPermission } from "@/lib/security/permissions";
import type { CorPrazo, StatusNF } from "@/types/wms";

const AUTH_STEPS = [
  "Validando seleção de notas fiscais...",
  "Liberando cargas para conferência de saída...",
  "Registrando autorização em auditoria...",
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
  const [deadlineDraft, setDeadlineDraft] = useState("");
  const [deadlineReason, setDeadlineReason] = useState("");

  const stockNfs = useMemo(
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

  const cities = useMemo(
    () =>
      Array.from(
        new Set(stockNfs.map((n) => `${n.destinatarioCidade}/${n.destinatarioUf}`))
      ).sort(),
    [stockNfs]
  );

  const filtered = useMemo(() => {
    return stockNfs.filter((nf) => {
      const cityUf = `${nf.destinatarioCidade}/${nf.destinatarioUf}`;
      if (cityFilter !== "TODAS" && cityUf !== cityFilter) return false;
      if (statusFilter !== "TODOS" && nf.status !== statusFilter) return false;
      const prazo = computePrazoInfo(nf.dataLimiteEntrega);
      if (corFilter !== "TODAS" && prazo.cor !== corFilter) return false;

      if (!query.trim()) return true;
      const nfVolumes = state.volumes
        .filter((v) => v.notaFiscalId === nf.id)
        .map((v) => v.codigoBarras)
        .join(" ");

      const haystack = [
        nf.chaveAcesso,
        nf.numeroNf,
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
        nfVolumes,
      ].join(" ");

      // Lei de Postel na pesquisa global: ignora acentos, pontos, traços e barras
      return matchesPostelSearch(haystack, query);
    });
  }, [stockNfs, state.volumes, query, cityFilter, statusFilter, corFilter]);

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
              placeholder="Ex.: 12345678000190 encontra 12.345.678/0001-90 • sao paulo encontra São Paulo • NF, placa, volume, CONF-XXXX"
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
                <option value="TODOS">Todos Status</option>
                <option value="ARMAZENADA">Armazenada</option>
                <option value="AUTORIZADA_PARA_ENVIO">Autorizada p/ Envio</option>
                <option value="CONFERIDA">Conferida (Aguard. ADM)</option>
                <option value="DIVERGENTE">Divergente</option>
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

        {/* Lista de Estoque */}
        <div className="rounded-2xl border border-[#E2E8F0] bg-white shadow-2xs overflow-hidden">
          <div className="divide-y divide-slate-100">
            {filtered.map((nf) => {
              const prazo = computePrazoInfo(nf.dataLimiteEntrega);
              const selected = selectedIds.includes(nf.id);
              const canAuthorize =
                nf.status === "ARMAZENADA" || nf.status === "CONFERIDA";

              return (
                <div
                  key={nf.id}
                  className="p-4 space-y-2.5 hover:bg-[#E6F4FD]/30 transition"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      {canAuthorize ? (
                        <button
                          type="button"
                          onClick={() => toggleSelect(nf.id)}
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
                          <span className="font-mono text-sm font-bold text-[#0B1C26]">
                            NF {nf.numeroNf}
                          </span>
                          <NfStatusBadge status={nf.status} />
                          <PrazoBadge cor={prazo.cor} label={prazo.label} />
                        </div>

                        <p className="text-xs font-semibold text-[#0B1C26]">
                          Emitente: {nf.emitenteNomeFantasia || nf.emitenteRazaoSocial}{" "}
                          <span className="font-mono text-[#64748B]">
                            ({nf.emitenteCnpj})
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
                      </span>
                      {hasPermission(currentUser, "recebimentoPrazos") && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingDeadlineNfId(
                              editingDeadlineNfId === nf.id ? null : nf.id
                            );
                            setDeadlineDraft(nf.dataLimiteEntrega ?? "");
                            setDeadlineReason("");
                          }}
                          className="text-[11px] font-bold text-[#0095EB] underline hover:text-[#007AC2]"
                        >
                          Alterar Prazo / Box
                        </button>
                      )}
                    </div>
                  </div>

                  {editingDeadlineNfId === nf.id &&
                    hasPermission(currentUser, "recebimentoPrazos") && (
                    <div className="ml-8 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] p-3 flex flex-wrap items-end gap-2">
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
                          placeholder="Motivo da alteração de prazo"
                          className="h-9 w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs"
                        />
                      </div>
                      <TactileButton
                        type="button"
                        onClick={async () => {
                          const r = await saveAdminReceivingAndDeadline({
                            notaFiscalId: nf.id,
                            dataLimiteEntrega: deadlineDraft || null,
                            motivo: deadlineReason,
                          });
                          if (r.ok) {
                            setEditingDeadlineNfId(null);
                            setFeedback(
                              `Prazo da NF ${nf.numeroNf} atualizado com log de auditoria.`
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
            })}
          </div>
          {filtered.length === 0 && (
            <p className="p-8 text-center text-xs text-[#64748B]">
              Nenhuma NF encontrada no estoque ativo para os filtros aplicados.
            </p>
          )}
        </div>
      </div>
    </AppShell>
  );
}
