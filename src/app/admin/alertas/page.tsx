"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock3,
  Send,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useWms } from "@/components/providers/WmsProvider";
import { NfStatusBadge, PrazoBadge } from "@/components/ui/StatusBadge";
import { TactileButton } from "@/components/ux/TactileButton";
import { computePrazoInfo, formatDateBR } from "@/lib/nfe-parser";
import { hasPermission } from "@/lib/security/permissions";
import type { CorPrazo } from "@/types/wms";

export default function AdminAlertasPage() {
  const { state, currentUser, saveAdminReceivingAndDeadline, authorizeDispatch } =
    useWms();
  const [tab, setTab] = useState<"TODOS" | CorPrazo>("TODOS");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [newDate, setNewDate] = useState("");
  const [reason, setReason] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  const items = useMemo(() => {
    return state.notasFiscais
      .filter(
        (n) =>
          n.ativo &&
          [
            "CONFERIDA",
            "DIVERGENTE",
            "ARMAZENADA",
            "AUTORIZADA_PARA_ENVIO",
          ].includes(n.status)
      )
      .map((nf) => ({
        nf,
        prazo: computePrazoInfo(nf.dataLimiteEntrega),
      }))
      .sort((a, b) => {
        const order: Record<CorPrazo, number> = {
          VERMELHO: 0,
          AMARELO: 1,
          SEM_PRAZO: 2,
          VERDE: 3,
        };
        if (order[a.prazo.cor] !== order[b.prazo.cor]) {
          return order[a.prazo.cor] - order[b.prazo.cor];
        }
        return (a.prazo.diasRestantes ?? 999) - (b.prazo.diasRestantes ?? 999);
      });
  }, [state.notasFiscais]);

  const counts = useMemo(
    () => ({
      VERMELHO: items.filter((i) => i.prazo.cor === "VERMELHO").length,
      AMARELO: items.filter((i) => i.prazo.cor === "AMARELO").length,
      SEM_PRAZO: items.filter((i) => i.prazo.cor === "SEM_PRAZO").length,
      VERDE: items.filter((i) => i.prazo.cor === "VERDE").length,
    }),
    [items]
  );

  const filtered = useMemo(
    () => (tab === "TODOS" ? items : items.filter((i) => i.prazo.cor === tab)),
    [items, tab]
  );

  return (
    <AppShell
      requiredArea="ADMIN"
      requiredPermission="recebimentoPrazos"
      title="Central de Alertas de Prazo"
      subtitle="Monitoramento por criticidade (Vermelho < 7d, Amarelo 7-15d, Neutro sem prazo)"
    >
      <div className="space-y-5">
        {feedback && (
          <div className="flex items-center gap-2 rounded-xl border border-[#10B981]/40 bg-[#D1FAE5] px-4 py-3 text-xs font-semibold text-[#065F46]">
            <CheckCircle2 className="h-4 w-4 text-[#10B981]" />
            <span>{feedback}</span>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-4">
          <TactileButton
            type="button"
            onClick={() => setTab(tab === "VERMELHO" ? "TODOS" : "VERMELHO")}
            className={`rounded-2xl border p-4 text-left transition ${
              tab === "VERMELHO"
                ? "border-[#EF4444] bg-[#FEE2E2] ring-2 ring-[#EF4444]/25"
                : "border-[#EF4444]/30 bg-white hover:bg-[#FEE2E2]/40"
            }`}
          >
            <div className="flex items-center justify-between text-[#991B1B]">
              <span className="text-xs font-bold uppercase">Vermelho (&lt; 7d)</span>
              <AlertTriangle className="h-4 w-4 text-[#EF4444]" />
            </div>
            <div className="mt-2 text-2xl font-black text-[#991B1B]">
              {counts.VERMELHO}
            </div>
            <div className="text-[11px] text-[#991B1B]">Vencidas ou críticas</div>
          </TactileButton>

          <TactileButton
            type="button"
            onClick={() => setTab(tab === "AMARELO" ? "TODOS" : "AMARELO")}
            className={`rounded-2xl border p-4 text-left transition ${
              tab === "AMARELO"
                ? "border-[#F59E0B] bg-[#FEF3C7] ring-2 ring-[#F59E0B]/25"
                : "border-[#F59E0B]/35 bg-white hover:bg-[#FEF3C7]/40"
            }`}
          >
            <div className="flex items-center justify-between text-[#92400E]">
              <span className="text-xs font-bold uppercase">Amarelo (7–15d)</span>
              <Clock3 className="h-4 w-4 text-[#F59E0B]" />
            </div>
            <div className="mt-2 text-2xl font-black text-[#92400E]">
              {counts.AMARELO}
            </div>
            <div className="text-[11px] text-[#92400E]">Janela de atenção</div>
          </TactileButton>

          <TactileButton
            type="button"
            onClick={() => setTab(tab === "SEM_PRAZO" ? "TODOS" : "SEM_PRAZO")}
            className={`rounded-2xl border p-4 text-left transition ${
              tab === "SEM_PRAZO"
                ? "border-[#64748B] bg-slate-100 ring-2 ring-slate-400/25"
                : "border-[#E2E8F0] bg-white hover:bg-slate-50"
            }`}
          >
            <div className="flex items-center justify-between text-[#64748B]">
              <span className="text-xs font-bold uppercase">Neutro (Sem Prazo)</span>
              <CalendarClock className="h-4 w-4" />
            </div>
            <div className="mt-2 text-2xl font-black text-[#0B1C26]">
              {counts.SEM_PRAZO}
            </div>
            <div className="text-[11px] text-[#64748B]">Aguardando cadastro</div>
          </TactileButton>

          <TactileButton
            type="button"
            onClick={() => setTab("TODOS")}
            className={`rounded-2xl border p-4 text-left transition ${
              tab === "TODOS"
                ? "border-[#0B1C26] bg-[#0B1C26] text-white"
                : "border-[#E2E8F0] bg-white text-[#0B1C26] hover:bg-[#E6F4FD]/40"
            }`}
          >
            <div className="text-xs font-bold uppercase opacity-80">
              Total em Estoque Ativo
            </div>
            <div className="mt-2 text-2xl font-black">{items.length}</div>
            <div className="text-[11px] opacity-80">
              {counts.VERDE} no prazo (&gt; 15 dias)
            </div>
          </TactileButton>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white shadow-2xs overflow-hidden">
          <div className="divide-y divide-slate-100">
            {filtered.map(({ nf, prazo }) => {
              const isEditing = editingId === nf.id;
              return (
                <div key={nf.id} className="p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-[#0B1C26]">
                          NF {nf.numeroNf}
                        </span>
                        <PrazoBadge cor={prazo.cor} label={prazo.label} />
                        <NfStatusBadge status={nf.status} />
                      </div>
                      <p className="text-xs font-semibold text-[#0B1C26]">
                        Destinatário: {nf.destinatarioNome} —{" "}
                        <span className="text-[#007AC2]">
                          {nf.destinatarioCidade}/{nf.destinatarioUf}
                        </span>
                      </p>
                      <p className="text-[11px] text-[#64748B]">
                        Emitente: {nf.emitenteNomeFantasia || nf.emitenteRazaoSocial} •{" "}
                        Local: {nf.localizacaoArmazem || "Sem box"} • Data limite:{" "}
                        <strong>{formatDateBR(nf.dataLimiteEntrega)}</strong>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(isEditing ? null : nf.id);
                          setNewDate(nf.dataLimiteEntrega ?? "");
                          setReason("");
                        }}
                        className="rounded-xl border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#0B1C26] hover:bg-[#F4F7F9]"
                      >
                        {isEditing ? "Cancelar" : "Editar Prazo"}
                      </button>

                      {nf.status === "ARMAZENADA" &&
                        hasPermission(currentUser, "estoqueAutorizarEnvio") && (
                          <TactileButton
                            type="button"
                            onClick={async () => {
                              const r = await authorizeDispatch([nf.id]);
                              if (r.ok) {
                                setFeedback(
                                  `NF ${nf.numeroNf} autorizada para envio pelos conferentes.`
                                );
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-xl bg-[#0095EB] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#007AC2]"
                          >
                            <Send className="h-3.5 w-3.5" />
                            <span>Autorizar Envio</span>
                          </TactileButton>
                        )}
                    </div>
                  </div>

                  {isEditing && (
                    <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] p-3 flex flex-wrap items-end gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-[#0B1C26] mb-1">
                          Nova Data Limite
                        </label>
                        <input
                          type="date"
                          value={newDate}
                          onChange={(e) => setNewDate(e.target.value)}
                          className="h-9 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs"
                        />
                      </div>
                      <div className="flex-1 min-w-[200px]">
                        <label className="block text-[11px] font-semibold text-[#0B1C26] mb-1">
                          Motivo da alteração (gravado em auditoria)
                        </label>
                        <input
                          type="text"
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          placeholder="Ex.: Reagendamento acordado com cliente"
                          className="h-9 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs"
                        />
                      </div>
                      <TactileButton
                        type="button"
                        onClick={async () => {
                          const r = await saveAdminReceivingAndDeadline({
                            notaFiscalId: nf.id,
                            dataLimiteEntrega: newDate || null,
                            motivo: reason,
                          });
                          if (r.ok) {
                            setEditingId(null);
                            setFeedback(
                              `Prazo da NF ${nf.numeroNf} atualizado e auditado.`
                            );
                          }
                        }}
                        className="h-9 rounded-lg bg-[#0B1C26] px-4 text-xs font-bold text-white"
                      >
                        Salvar Prazo
                      </TactileButton>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {filtered.length === 0 && (
            <div className="p-8 text-center text-xs text-[#64748B]">
              Nenhuma NF nesta faixa de prazo.{" "}
              <Link href="/admin/estoque" className="underline text-[#0095EB]">
                Ver estoque completo
              </Link>
              .
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
