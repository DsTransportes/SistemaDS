"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  BellRing,
  Boxes,
  CheckCircle2,
  Clock,
  FileClock,
  FileSpreadsheet,
  Radio,
  Send,
  ShieldAlert,
  Truck,
  Users,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { AdminRemovalAuthModal } from "@/components/modals/AdminRemovalAuthModal";
import { useWms } from "@/components/providers/WmsProvider";
import {
  NfStatusBadge,
  PrazoBadge,
  SessaoStatusBadge,
} from "@/components/ui/StatusBadge";
import { ConferenciaCargaSheet } from "@/components/wms/ConferenciaCargaSheet";
import { SwipeableTabs } from "@/components/ux/SwipeableTabs";
import {
  computePrazoInfo,
  formatDateTimeBR,
  formatPlate,
} from "@/lib/nfe-parser";
import { hasPermission } from "@/lib/security/permissions";
import type { ConferenciaCargaItem } from "@/types/wms";

export default function MonitoramentoAoVivoPage() {
  const {
    state,
    currentUser,
    reopenEntrySession,
    removeCargaItemWithAdm,
  } = useWms();
  const [admTab, setAdmTab] = useState("resumo");
  const [selectedSheetSessaoId, setSelectedSheetSessaoId] = useState<
    string | null
  >(null);
  const [itemPendingRemoval, setItemPendingRemoval] =
    useState<ConferenciaCargaItem | null>(null);
  const [reopeningSheet, setReopeningSheet] = useState(false);

  const selectedSheetSessao = useMemo(
    () =>
      selectedSheetSessaoId
        ? state.sessoes.find((s) => s.id === selectedSheetSessaoId) ?? null
        : null,
    [selectedSheetSessaoId, state.sessoes]
  );

  const liveSessions = useMemo(
    () =>
      state.sessoes.filter(
        (s) => s.ativo && (s.status === "ABERTA" || s.status === "EM_CONFERENCIA")
      ),
    [state.sessoes]
  );

  const divergentNfs = useMemo(
    () =>
      state.notasFiscais.filter((n) => n.ativo && n.status === "DIVERGENTE"),
    [state.notasFiscais]
  );

  const recentFraudAlerts = useMemo(
    () =>
      state.auditoriaLogs
        .filter((l) => l.categoria === "BIPAGEM_ANTIFRAUDE")
        .slice(0, 6),
    [state.auditoriaLogs]
  );

  const recentScans = useMemo(() => state.bipagens.slice(0, 10), [state.bipagens]);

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

  const inWarehouseConferenceNfs = state.notasFiscais.filter(
    (n) => n.ativo && n.status === "EM_CONFERENCIA"
  ).length;

  return (
    <AppShell
      requiredArea="ADMIN"
      requiredPermission="monitoramentoAoVivo"
      title="Monitoramento ao Vivo do Galpão"
      subtitle="Acompanhamento em tempo real + abas deslizáveis do escritório"
    >
      <SwipeableTabs
        activeId={admTab}
        onChange={setAdmTab}
        layoutId="admin-monitor-tabs"
        tabs={[
          {
            id: "resumo",
            label: "Resumo",
            badge: liveSessions.length,
            icon: <Activity className="h-4 w-4 text-[#0095EB]" />,
            content: (
              <div className="space-y-5">
                {/* KPIs */}
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs">
                    <div className="flex items-center justify-between text-xs font-semibold text-[#64748B]">
                      <span>Sessões Abertas Agora</span>
                      <Radio className="h-4 w-4 text-[#00B4D8] animate-pulse" />
                    </div>
                    <div className="mt-2 text-2xl font-black text-[#0B1C26]">
                      {liveSessions.length}
                    </div>
                    <div className="text-[11px] text-[#64748B]">
                      {inWarehouseConferenceNfs} NF(s) &quot;Em conferência no galpão&quot;
                    </div>
                  </div>

                  <div className="rounded-2xl border border-[#EF4444]/35 bg-[#FEE2E2]/60 p-4 shadow-2xs">
                    <div className="flex items-center justify-between text-xs font-semibold text-[#991B1B]">
                      <span>Divergências Pendentes</span>
                      <AlertTriangle className="h-4 w-4 text-[#EF4444]" />
                    </div>
                    <div className="mt-2 text-2xl font-black text-[#991B1B]">
                      {divergentNfs.length}
                    </div>
                    <div className="text-[11px] text-[#991B1B]">
                      Aguardando contato com responsável
                    </div>
                  </div>

                  <div className="rounded-2xl border border-[#F59E0B]/40 bg-[#FEF3C7]/70 p-4 shadow-2xs">
                    <div className="flex items-center justify-between text-xs font-semibold text-[#92400E]">
                      <span>Bloqueios Antifraude</span>
                      <ShieldAlert className="h-4 w-4 text-[#F59E0B]" />
                    </div>
                    <div className="mt-2 text-2xl font-black text-[#92400E]">
                      {recentFraudAlerts.length}
                    </div>
                    <div className="text-[11px] text-[#92400E]">
                      Bips duplicados / etiquetas inválidas
                    </div>
                  </div>

                  <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs">
                    <div className="flex items-center justify-between text-xs font-semibold text-[#64748B]">
                      <span>Aguard. Recebimento ADM</span>
                      <CheckCircle2 className="h-4 w-4 text-[#0095EB]" />
                    </div>
                    <div className="mt-2 text-2xl font-black text-[#0B1C26]">
                      {
                        state.notasFiscais.filter(
                          (n) => n.status === "CONFERIDA" || n.status === "DIVERGENTE"
                        ).length
                      }
                    </div>
                    {hasPermission(currentUser, "recebimentoPrazos") && (
                      <Link
                        href="/admin/recebimento"
                        className="text-[11px] font-bold text-[#0095EB] hover:underline"
                      >
                        Ir para Recebimento →
                      </Link>
                    )}
                  </div>
                </div>

                {/* Alerta de Divergência */}
                {divergentNfs.length > 0 && (
                  <div className="rounded-2xl border-2 border-[#EF4444]/60 bg-[#FEE2E2] p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-bold text-[#991B1B] text-sm">
                        <AlertTriangle className="h-5 w-5 text-[#EF4444]" />
                        <span>ALERTA IMEDIATO: NFs com Falta de Volumes</span>
                      </div>
                      {hasPermission(currentUser, "recebimentoPrazos") && (
                        <Link
                          href="/admin/recebimento"
                          className="rounded-xl bg-[#EF4444] px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-600"
                        >
                          Abrir Recebimento ADM
                        </Link>
                      )}
                    </div>
                    <div className="grid gap-2 md:grid-cols-2">
                      {divergentNfs.map((nf) => (
                        <div
                          key={nf.id}
                          className="rounded-xl border border-[#EF4444]/30 bg-white p-3 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-mono font-bold text-[#0B1C26]">
                              NF {nf.numeroNf} —{" "}
                              {nf.emitenteNomeFantasia || nf.emitenteRazaoSocial}
                            </span>
                            <span className="font-mono font-bold text-[#EF4444]">
                              {nf.quantidadeVolumesConferidaEntrada}/
                              {nf.quantidadeVolumesEsperada} vols
                            </span>
                          </div>
                          <p className="text-[#64748B]">
                            Conferente: {nf.conferenteEntradaResumo} • Placa:{" "}
                            {formatPlate(nf.placaEntrada || "")}
                          </p>
                          {nf.divergenciaObservacao && (
                            <p className="rounded bg-[#FEE2E2]/70 p-2 text-[#991B1B] italic">
                              &quot;{nf.divergenciaObservacao}&quot;
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Sessões Ao Vivo */}
                <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Activity className="h-5 w-5 text-[#0095EB]" />
                      <h2 className="text-base font-bold text-[#0B1C26]">
                        Operações em Andamento no Galpão ({liveSessions.length})
                      </h2>
                    </div>
                    <span className="text-[11px] font-medium text-[#007AC2]">
                      Sincronização em tempo real
                    </span>
                  </div>

                  {liveSessions.length === 0 ? (
                    <p className="rounded-xl bg-[#F4F7F9] p-6 text-center text-xs text-[#64748B]">
                      Nenhuma descarga ou embarque em andamento neste instante.
                    </p>
                  ) : (
                    <div className="grid gap-4 lg:grid-cols-2">
                      {liveSessions.map((ses) => {
                        const nfs = state.notasFiscais.filter((n) =>
                          ses.tipoOperacao === "ENTRADA"
                            ? n.sessaoEntradaId === ses.id
                            : n.sessaoSaidaId === ses.id
                        );

                        return (
                          <div
                            key={ses.id}
                            className="rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] p-4 space-y-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs font-black text-[#0B1C26]">
                                  {ses.codigoSessao}
                                </span>
                                <SessaoStatusBadge status={ses.status} />
                              </div>
                              <span className="rounded bg-[#0B1C26] px-2 py-0.5 text-[10px] font-bold text-[#00B4D8]">
                                {ses.tipoOperacao}
                              </span>
                            </div>

                            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#0B1C26]">
                              <span className="inline-flex items-center gap-1">
                                <Truck className="h-3.5 w-3.5 text-[#0095EB]" />
                                <strong>{formatPlate(ses.placaVeiculo)}</strong> •{" "}
                                {ses.motoristaNome}
                              </span>
                              <span className="inline-flex items-center gap-1 text-[#64748B]">
                                <Users className="h-3.5 w-3.5" />
                                {ses.conferentePrincipalNome} (
                                {ses.conferentePrincipalCodigo})
                              </span>
                              <span className="inline-flex items-center gap-1 text-[#64748B]">
                                <Clock className="h-3.5 w-3.5" />
                                {formatDateTimeBR(ses.dataHoraInicio)}
                              </span>
                            </div>

                            <div className="space-y-2">
                              {nfs.map((nf) => {
                                const done =
                                  ses.tipoOperacao === "ENTRADA"
                                    ? nf.quantidadeVolumesConferidaEntrada
                                    : nf.quantidadeVolumesConferidaSaida;
                                const pct =
                                  nf.quantidadeVolumesEsperada > 0
                                    ? Math.round(
                                        (done / nf.quantidadeVolumesEsperada) * 100
                                      )
                                    : 0;
                                return (
                                  <div
                                    key={nf.id}
                                    className="rounded-lg border border-[#E2E8F0] bg-white p-2.5 text-xs"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="flex items-center gap-2">
                                        <span className="font-mono font-bold text-[#0B1C26]">
                                          NF {nf.numeroNf}
                                        </span>
                                        <NfStatusBadge status={nf.status} />
                                      </div>
                                      <span className="font-mono font-bold text-[#007AC2]">
                                        {done}/{nf.quantidadeVolumesEsperada}
                                      </span>
                                    </div>
                                    <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                                      <div
                                        className="h-full bg-[#0095EB] transition-all"
                                        style={{ width: `${pct}%` }}
                                      />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>

                            {ses.tipoOperacao === "ENTRADA" && (
                              <div className="pt-1 flex justify-end">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSelectedSheetSessaoId(
                                      selectedSheetSessaoId === ses.id
                                        ? null
                                        : ses.id
                                    )
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#0095EB]/35 bg-white px-2.5 py-1 text-[11px] font-bold text-[#007AC2] hover:bg-[#E6F4FD]"
                                >
                                  <FileSpreadsheet className="h-3.5 w-3.5" />
                                  <span>
                                    {selectedSheetSessaoId === ses.id
                                      ? "Ocultar Planilha da Carga"
                                      : "Ver Planilha da Carga"}
                                  </span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {selectedSheetSessao && (
                    <div className="pt-2">
                      <ConferenciaCargaSheet
                        sessao={selectedSheetSessao}
                        items={state.conferenciaCargaItens.filter(
                          (i) => i.sessaoId === selectedSheetSessao.id
                        )}
                        currentUser={currentUser}
                        reopening={reopeningSheet}
                        onReopen={async () => {
                          setReopeningSheet(true);
                          try {
                            await reopenEntrySession(selectedSheetSessao.id);
                          } finally {
                            setReopeningSheet(false);
                          }
                        }}
                        onRequestRemove={(item) => setItemPendingRemoval(item)}
                      />
                    </div>
                  )}
                </section>

                {/* Feed + Antifraude */}
                <div className="grid gap-4 lg:grid-cols-2">
                  <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs">
                    <h3 className="text-sm font-bold text-[#0B1C26] mb-3">
                      Feed de Bipagens Recentes no Galpão
                    </h3>
                    <div className="divide-y divide-slate-100 text-xs">
                      {recentScans.map((b) => (
                        <div
                          key={b.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2"
                        >
                          <div>
                            <span className="font-mono font-bold text-[#0B1C26]">
                              {b.codigoBarrasLido}
                            </span>{" "}
                            <span className="text-[#64748B]">
                              (NF {b.numeroNf} • {b.tipoOperacao})
                            </span>
                          </div>
                          <div className="text-[#64748B]">
                            {b.conferenteNome}{" "}
                            <span className="font-mono font-semibold text-[#007AC2]">
                              {b.conferenteCodigo}
                            </span>{" "}
                            • {new Date(b.bipadoEm).toLocaleTimeString("pt-BR")}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs">
                    <h3 className="text-sm font-bold text-[#0B1C26] mb-3">
                      Ocorrências Antifraude (Duplicidades / Etiquetas Inválidas)
                    </h3>
                    <div className="space-y-2">
                      {recentFraudAlerts.map((log) => (
                        <div
                          key={log.id}
                          className="rounded-xl border border-[#EF4444]/30 bg-[#FEE2E2]/60 p-3 text-xs"
                        >
                          <div className="flex items-center justify-between font-bold text-[#991B1B]">
                            <span>{log.acao}</span>
                            <span className="font-mono text-[11px]">
                              {formatDateTimeBR(log.criadoEm)}
                            </span>
                          </div>
                          <p className="mt-1 text-[#991B1B]">{log.detalhes}</p>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              </div>
            ),
          },
          ...(hasPermission(currentUser, "estoqueAutorizarEnvio")
            ? [
                {
                  id: "estoque",
                  label: "Estoque",
                  badge: stockNfs.length,
                  icon: <Boxes className="h-4 w-4 text-[#0095EB]" />,
                  content: (
                    <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-sm font-bold text-[#0B1C26]">
                          Visão Rápida de Estoque ({stockNfs.length} NFs)
                        </h2>
                        <Link
                          href="/admin/estoque"
                          className="rounded-xl bg-[#0095EB] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#007AC2]"
                        >
                          Abrir Rastreio Completo & Autorizar Envio →
                        </Link>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {stockNfs.slice(0, 6).map((nf) => {
                          const prazo = computePrazoInfo(nf.dataLimiteEntrega);
                          return (
                            <div
                              key={nf.id}
                              className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                            >
                              <div>
                                <span className="font-mono font-bold text-[#0B1C26]">
                                  NF {nf.numeroNf}
                                </span>{" "}
                                — {nf.destinatarioNome} ({nf.destinatarioCidade}/
                                {nf.destinatarioUf})
                              </div>
                              <div className="flex items-center gap-2">
                                <PrazoBadge cor={prazo.cor} label={prazo.label} />
                                <NfStatusBadge status={nf.status} />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ),
                },
              ]
            : []),
          ...(hasPermission(currentUser, "recebimentoPrazos")
            ? [
                {
                  id: "alertas",
                  label: "Alertas",
                  icon: <BellRing className="h-4 w-4 text-[#EF4444]" />,
                  content: (
                    <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-sm font-bold text-[#0B1C26]">
                          Resumo de Prazos Críticos e Atenção
                        </h2>
                        <Link
                          href="/admin/alertas"
                          className="rounded-xl bg-[#0095EB] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#007AC2]"
                        >
                          Gerenciar Prazos na Central →
                        </Link>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {stockNfs
                          .filter((nf) => {
                            const p = computePrazoInfo(nf.dataLimiteEntrega);
                            return p.cor !== "VERDE";
                          })
                          .map((nf) => {
                            const p = computePrazoInfo(nf.dataLimiteEntrega);
                            return (
                              <div
                                key={nf.id}
                                className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                              >
                                <span>
                                  <strong className="font-mono">NF {nf.numeroNf}</strong>{" "}
                                  • {nf.destinatarioCidade}/{nf.destinatarioUf}
                                </span>
                                <PrazoBadge cor={p.cor} label={p.label} />
                              </div>
                            );
                          })}
                      </div>
                    </div>
                  ),
                },
              ]
            : []),
          ...(hasPermission(currentUser, "enviadosExportar")
            ? [
                {
                  id: "enviados",
                  label: "Enviados",
                  badge: state.registrosEnviados.length,
                  icon: <Send className="h-4 w-4 text-[#10B981]" />,
                  content: (
                    <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-sm font-bold text-[#0B1C26]">
                          Últimos Envios Baixados ({state.registrosEnviados.length})
                        </h2>
                        <Link
                          href="/admin/enviados"
                          className="rounded-xl bg-[#0095EB] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#007AC2]"
                        >
                          Filtrar por Período & Exportar CSV/Excel/PDF →
                        </Link>
                      </div>
                      <div className="divide-y divide-slate-100 text-xs">
                        {state.registrosEnviados.slice(0, 5).map((r) => (
                          <div
                            key={r.id}
                            className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                          >
                            <span>
                              <strong className="font-mono">NF {r.numeroNf}</strong> •{" "}
                              {r.destinatarioNome} ({r.cidadeUfDestino})
                            </span>
                            <span className="text-[#64748B]">
                              {r.motoristaSaida} ({formatPlate(r.placaSaida)}) •{" "}
                              {formatDateTimeBR(r.dataSaida)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ),
                },
              ]
            : []),
          ...(hasPermission(currentUser, "auditoriaVer")
            ? [
                {
                  id: "auditoria",
                  label: "Auditoria",
                  badge: state.auditoriaLogs.length,
                  icon: <FileClock className="h-4 w-4 text-[#64748B]" />,
                  content: (
                    <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-sm font-bold text-[#0B1C26]">
                          Eventos Recentes de Auditoria Imutável
                        </h2>
                        <Link
                          href="/admin/auditoria"
                          className="rounded-xl bg-[#0095EB] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#007AC2]"
                        >
                          Ver Auditoria Completa →
                        </Link>
                      </div>
                      <div className="divide-y divide-slate-100 text-xs">
                        {state.auditoriaLogs.slice(0, 6).map((l) => (
                          <div
                            key={l.id}
                            className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div>
                              <span className="font-mono font-bold text-[#0B1C26]">
                                {l.acao}
                              </span>{" "}
                              — <span className="text-[#64748B]">{l.detalhes}</span>
                            </div>
                            <span className="font-mono text-[11px] text-[#64748B]">
                              {formatDateTimeBR(l.criadoEm)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ),
                },
              ]
            : []),
        ]}
      />

      <AdminRemovalAuthModal
        item={itemPendingRemoval}
        currentUser={currentUser}
        onClose={() => setItemPendingRemoval(null)}
        onConfirm={removeCargaItemWithAdm}
      />
    </AppShell>
  );
}
