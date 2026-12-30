"use client";

import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArchiveRestore,
  CheckCircle2,
  MapPin,
  RefreshCw,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useWms } from "@/components/providers/WmsProvider";
import { NfStatusBadge } from "@/components/ui/StatusBadge";
import { TactileButton } from "@/components/ux/TactileButton";
import { formatDateTimeBR, formatPlate } from "@/lib/nfe-parser";

export default function RecebimentoAdminPage() {
  const { state, saveAdminReceivingAndDeadline, retryPendingNfLookup } = useWms();

  const pendingNfs = useMemo(
    () =>
      state.notasFiscais.filter(
        (n) =>
          n.ativo && (n.status === "CONFERIDA" || n.status === "DIVERGENTE")
      ),
    [state.notasFiscais]
  );

  const [inputs, setInputs] = useState<
    Record<string, { box: string; prazo: string; motivo: string }>
  >({});
  const [feedback, setFeedback] = useState<string | null>(null);

  const getDraft = (
    id: string,
    fallbackBox?: string | null,
    fallbackPrazo?: string | null
  ) =>
    inputs[id] ?? {
      box: fallbackBox ?? "",
      prazo: fallbackPrazo ?? "",
      motivo: "",
    };

  const setDraft = (
    id: string,
    patch: Partial<{ box: string; prazo: string; motivo: string }>,
    fallbackBox?: string | null,
    fallbackPrazo?: string | null
  ) => {
    const curr = getDraft(id, fallbackBox, fallbackPrazo);
    setInputs((prev) => ({ ...prev, [id]: { ...curr, ...patch } }));
  };

  return (
    <AppShell
      requiredArea="ADMIN"
      requiredPermission="recebimentoPrazos"
      title="Recebimento Administrativo & Armazenagem"
      subtitle="Confirmação física das NFs no escritório, cadastro de Rua/Box e Prazo de Entrega"
    >
      <div className="space-y-4">
        {feedback && (
          <div className="flex items-center gap-2 rounded-xl border border-[#10B981]/40 bg-[#D1FAE5] px-4 py-3 text-xs font-semibold text-[#065F46]">
            <CheckCircle2 className="h-4 w-4 text-[#10B981]" />
            <span>{feedback}</span>
          </div>
        )}

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs space-y-4">
          <div className="flex items-center gap-2">
            <ArchiveRestore className="h-5 w-5 text-[#0095EB]" />
            <h2 className="text-base font-bold text-[#0B1C26]">
              NFs Finalizadas no Galpão Aguardando Confirmação ({pendingNfs.length})
            </h2>
          </div>

          {pendingNfs.length === 0 ? (
            <p className="rounded-xl bg-[#F4F7F9] p-6 text-center text-xs text-[#64748B]">
              Todas as notas conferidas já foram recebidas e armazenadas pelo
              escritório.
            </p>
          ) : (
            <div className="space-y-4">
              {pendingNfs.map((nf) => {
                const draft = getDraft(
                  nf.id,
                  nf.localizacaoArmazem,
                  nf.dataLimiteEntrega
                );
                return (
                  <div
                    key={nf.id}
                    className={`rounded-xl border p-4 space-y-3 ${
                      nf.status === "DIVERGENTE"
                        ? "border-[#EF4444]/40 bg-[#FEE2E2]/40"
                        : "border-[#E2E8F0] bg-[#F4F7F9]"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-[#0B1C26]">
                            NF {nf.numeroNf}
                          </span>
                          <NfStatusBadge status={nf.status} />
                          {nf.origemDados === "PENDENTE_CONSULTA" && (
                            <TactileButton
                              type="button"
                              onClick={async () => {
                                const r = await retryPendingNfLookup(nf.id);
                                if (r.ok) {
                                  setFeedback(
                                    `NF ${nf.numeroNf} atualizada pela reconsulta externa.`
                                  );
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-md bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-semibold text-[#92400E]"
                            >
                              <RefreshCw className="h-3 w-3" />
                              <span>Reconsultar Dados NF-e</span>
                            </TactileButton>
                          )}
                        </div>
                        <p className="mt-1 text-xs font-semibold text-[#0B1C26]">
                          Emitente: {nf.emitenteNomeFantasia || nf.emitenteRazaoSocial}{" "}
                          ({nf.emitenteCnpj})
                        </p>
                        <p className="text-xs text-[#64748B] flex items-center gap-1 mt-0.5">
                          <MapPin className="h-3.5 w-3.5 text-[#0095EB]" />
                          <span>
                            Destinatário: {nf.destinatarioNome} —{" "}
                            <strong className="text-[#0B1C26]">
                              {nf.destinatarioCidade}/{nf.destinatarioUf}
                            </strong>
                          </span>
                        </p>
                        <p className="text-[11px] text-[#64748B] mt-0.5">
                          Entrada: {nf.motoristaEntrada} (
                          {formatPlate(nf.placaEntrada || "")}) •{" "}
                          {nf.conferenteEntradaResumo} •{" "}
                          {formatDateTimeBR(nf.criadoEm)}
                        </p>
                      </div>

                      <div className="rounded-lg bg-white px-3 py-1.5 border border-[#E2E8F0] text-right">
                        <div className="text-[10px] uppercase text-[#64748B]">
                          Volumes
                        </div>
                        <div className="font-mono text-sm font-black text-[#0B1C26]">
                          {nf.quantidadeVolumesConferidaEntrada}/
                          {nf.quantidadeVolumesEsperada}
                        </div>
                      </div>
                    </div>

                    {nf.status === "DIVERGENTE" && (
                      <div className="flex items-start gap-2 rounded-lg border border-[#EF4444]/30 bg-[#FEE2E2] p-2.5 text-xs text-[#991B1B]">
                        <AlertTriangle className="h-4 w-4 text-[#EF4444] shrink-0 mt-0.5" />
                        <span>
                          <strong>Divergência registrada:</strong>{" "}
                          {nf.divergenciaObservacao}
                        </span>
                      </div>
                    )}

                    <div className="grid gap-3 sm:grid-cols-4 items-end pt-1">
                      <div>
                        <label className="block text-[11px] font-semibold text-[#0B1C26] mb-1">
                          Localização (Rua / Box opcional)
                        </label>
                        <input
                          type="text"
                          value={draft.box}
                          onChange={(e) =>
                            setDraft(
                              nf.id,
                              { box: e.target.value },
                              nf.localizacaoArmazem,
                              nf.dataLimiteEntrega
                            )
                          }
                          placeholder="Ex.: Rua B - Box 04"
                          className="h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-[#0B1C26] mb-1">
                          Prazo de Entrega (Data Limite)
                        </label>
                        <input
                          type="date"
                          value={draft.prazo}
                          onChange={(e) =>
                            setDraft(
                              nf.id,
                              { prazo: e.target.value },
                              nf.localizacaoArmazem,
                              nf.dataLimiteEntrega
                            )
                          }
                          className="h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-[#0B1C26] mb-1">
                          Observação / Tratativa
                        </label>
                        <input
                          type="text"
                          value={draft.motivo}
                          onChange={(e) =>
                            setDraft(
                              nf.id,
                              { motivo: e.target.value },
                              nf.localizacaoArmazem,
                              nf.dataLimiteEntrega
                            )
                          }
                          placeholder="Opcional"
                          className="h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs"
                        />
                      </div>

                      <TactileButton
                        type="button"
                        onClick={async () => {
                          const r = await saveAdminReceivingAndDeadline({
                            notaFiscalId: nf.id,
                            localizacaoArmazem: draft.box || null,
                            dataLimiteEntrega: draft.prazo || null,
                            motivo: draft.motivo,
                          });
                          if (r.ok) {
                            setFeedback(
                              `NF ${nf.numeroNf} confirmada no escritório e movida para Estoque.`
                            );
                          }
                        }}
                        className="h-10 rounded-xl bg-[#0095EB] px-4 text-xs font-bold text-white hover:bg-[#007AC2]"
                      >
                        Confirmar Armazenamento
                      </TactileButton>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
