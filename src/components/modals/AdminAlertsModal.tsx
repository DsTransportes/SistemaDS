"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Clock3,
  ShieldAlert,
  X,
} from "lucide-react";
import { useWms } from "@/components/providers/WmsProvider";
import { TactileButton } from "@/components/ux/TactileButton";
import { computePrazoInfo, formatDateBR } from "@/lib/nfe-parser";
import type { NotaFiscal, PrazoInfo } from "@/types/wms";

interface CategorizedNf {
  nf: NotaFiscal;
  prazo: PrazoInfo;
}

export function AdminAlertsModal() {
  const { state, showLoginAlertsModal, setShowLoginAlertsModal } = useWms();

  const { vermelhas, amarelas, semPrazo, divergentes } = useMemo(() => {
    const activeStock = state.notasFiscais.filter(
      (n) =>
        n.ativo &&
        ["CONFERIDA", "DIVERGENTE", "ARMAZENADA", "AUTORIZADA_PARA_ENVIO"].includes(
          n.status
        )
    );

    const red: CategorizedNf[] = [];
    const yellow: CategorizedNf[] = [];
    const neutral: CategorizedNf[] = [];
    const div: NotaFiscal[] = [];

    for (const nf of activeStock) {
      if (nf.status === "DIVERGENTE") div.push(nf);
      const prazo = computePrazoInfo(nf.dataLimiteEntrega);
      if (prazo.cor === "VERMELHO") red.push({ nf, prazo });
      else if (prazo.cor === "AMARELO") yellow.push({ nf, prazo });
      else if (prazo.cor === "SEM_PRAZO") neutral.push({ nf, prazo });
    }

    red.sort(
      (a, b) => (a.prazo.diasRestantes ?? 0) - (b.prazo.diasRestantes ?? 0)
    );
    yellow.sort(
      (a, b) => (a.prazo.diasRestantes ?? 0) - (b.prazo.diasRestantes ?? 0)
    );

    return {
      vermelhas: red,
      amarelas: yellow,
      semPrazo: neutral,
      divergentes: div,
    };
  }, [state.notasFiscais]);

  if (!showLoginAlertsModal) return null;

  const totalAlerts =
    vermelhas.length + amarelas.length + semPrazo.length + divergentes.length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1C26]/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-alertas-prazo-title"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 360, damping: 28 }}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl"
      >
        {/* Header #0B1C26 */}
        <div className="flex items-start justify-between gap-4 bg-[#0B1C26] px-5 py-4 text-white">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#0095EB]/20 text-[#00B4D8]">
              <CalendarClock className="h-6 w-6" />
            </div>
            <div>
              <h2
                id="modal-alertas-prazo-title"
                className="text-base sm:text-lg font-bold tracking-tight"
              >
                Alertas Automáticos de Prazo e Galpão
              </h2>
              <p className="text-xs text-slate-300">
                Resumo imediato ao login • {totalAlerts} pendência(s) exigindo atenção do escritório
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowLoginAlertsModal(false)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-[#132A38] hover:text-white"
            aria-label="Fechar modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto bg-[#F4F7F9] p-5">
          {divergentes.length > 0 && (
            <div className="rounded-xl border border-[#EF4444]/40 bg-[#FEE2E2] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[#991B1B] font-bold text-sm">
                  <ShieldAlert className="h-4 w-4 text-[#EF4444]" />
                  <span>
                    {divergentes.length} NF(s) com Divergência Confirmada no Galpão
                  </span>
                </div>
                <Link
                  href="/admin/recebimento"
                  onClick={() => setShowLoginAlertsModal(false)}
                  className="text-xs font-bold text-[#991B1B] underline"
                >
                  Tratar no Recebimento
                </Link>
              </div>
              <div className="mt-2 space-y-1.5">
                {divergentes.map((nf) => (
                  <div
                    key={nf.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 text-xs border border-[#EF4444]/25"
                  >
                    <div>
                      <span className="font-mono font-bold text-[#0B1C26]">
                        NF {nf.numeroNf}
                      </span>{" "}
                      • {nf.destinatarioNome} ({nf.destinatarioCidade}/{nf.destinatarioUf})
                    </div>
                    <span className="font-bold text-[#EF4444]">
                      {nf.quantidadeVolumesConferidaEntrada}/{nf.quantidadeVolumesEsperada} vols
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Vermelho Coral: < 7 dias ou vencida */}
          <div className="rounded-xl border border-[#EF4444]/35 bg-white overflow-hidden">
            <div className="flex items-center justify-between bg-[#EF4444] px-4 py-2 text-white">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-bold uppercase tracking-wide">
                <AlertTriangle className="h-4 w-4" />
                <span>Crítico / Vermelho — Vencidas ou &lt; 7 dias ({vermelhas.length})</span>
              </div>
            </div>
            <div className="divide-y divide-slate-100">
              {vermelhas.length === 0 ? (
                <p className="px-4 py-3 text-xs text-[#64748B]">
                  Nenhuma NF vencida ou com prazo inferior a 7 dias.
                </p>
              ) : (
                vermelhas.map(({ nf, prazo }) => (
                  <div
                    key={nf.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                  >
                    <div>
                      <span className="font-mono font-bold text-[#0B1C26]">
                        NF {nf.numeroNf}
                      </span>{" "}
                      <span className="text-[#64748B]">
                        — {nf.destinatarioNome} ({nf.destinatarioCidade}/{nf.destinatarioUf})
                      </span>
                      <div className="text-[11px] text-[#64748B] mt-0.5">
                        Emitente: {nf.emitenteNomeFantasia || nf.emitenteRazaoSocial} •{" "}
                        {nf.localizacaoArmazem || "Box não informado"}
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="inline-block rounded bg-[#FEE2E2] px-2 py-0.5 font-bold text-[#991B1B]">
                        {prazo.label}
                      </span>
                      <div className="text-[11px] text-[#64748B] mt-0.5">
                        Limite: {formatDateBR(nf.dataLimiteEntrega)}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Âmbar: 7 a 15 dias */}
          <div className="rounded-xl border border-[#F59E0B]/40 bg-white overflow-hidden">
            <div className="flex items-center justify-between bg-[#F59E0B] px-4 py-2 text-[#0B1C26]">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-bold uppercase tracking-wide">
                <Clock3 className="h-4 w-4" />
                <span>Atenção / Amarelo — Entre 7 e 15 dias ({amarelas.length})</span>
              </div>
            </div>
            <div className="divide-y divide-slate-100">
              {amarelas.length === 0 ? (
                <p className="px-4 py-3 text-xs text-[#64748B]">
                  Nenhuma NF na janela de 7 a 15 dias.
                </p>
              ) : (
                amarelas.map(({ nf, prazo }) => (
                  <div
                    key={nf.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                  >
                    <div>
                      <span className="font-mono font-bold text-[#0B1C26]">
                        NF {nf.numeroNf}
                      </span>{" "}
                      <span className="text-[#64748B]">
                        — {nf.destinatarioNome} ({nf.destinatarioCidade}/{nf.destinatarioUf})
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="inline-block rounded bg-[#FEF3C7] px-2 py-0.5 font-bold text-[#92400E]">
                        {prazo.label}
                      </span>
                      <div className="text-[11px] text-[#64748B] mt-0.5">
                        Limite: {formatDateBR(nf.dataLimiteEntrega)}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Neutro/Cinza: Sem prazo */}
          <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
            <div className="flex items-center justify-between bg-[#64748B] px-4 py-2 text-white">
              <span className="text-xs sm:text-sm font-bold uppercase tracking-wide">
                Neutro / Cinza — NFs ainda sem prazo cadastrado ({semPrazo.length})
              </span>
            </div>
            <div className="divide-y divide-slate-100">
              {semPrazo.length === 0 ? (
                <p className="px-4 py-3 text-xs text-[#64748B]">
                  Todas as NFs ativas já possuem prazo limite cadastrado.
                </p>
              ) : (
                semPrazo.map(({ nf }) => (
                  <div
                    key={nf.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                  >
                    <div>
                      <span className="font-mono font-bold text-[#0B1C26]">
                        NF {nf.numeroNf}
                      </span>{" "}
                      <span className="text-[#64748B]">
                        — {nf.destinatarioNome} ({nf.destinatarioCidade}/{nf.destinatarioUf})
                      </span>
                    </div>
                    <Link
                      href="/admin/recebimento"
                      onClick={() => setShowLoginAlertsModal(false)}
                      className="rounded-lg bg-[#E6F4FD] px-2.5 py-1 text-[11px] font-bold text-[#007AC2] hover:bg-[#0095EB] hover:text-white transition"
                    >
                      Cadastrar Prazo
                    </Link>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] bg-white px-5 py-3.5">
          <Link
            href="/admin/alertas"
            onClick={() => setShowLoginAlertsModal(false)}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0095EB] hover:text-[#007AC2]"
          >
            <span>Abrir Central Completa de Alertas</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>

          <TactileButton
            type="button"
            onClick={() => setShowLoginAlertsModal(false)}
            className="rounded-xl bg-[#0095EB] px-4 py-2.5 text-xs sm:text-sm font-bold text-white shadow hover:bg-[#007AC2]"
          >
            Entendido, ir para o Painel
          </TactileButton>
        </div>
      </motion.div>
    </div>
  );
}
