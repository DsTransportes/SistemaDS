"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Clock,
  MapPin,
  PackageCheck,
  PackagePlus,
  PlayCircle,
  Truck,
  Users,
  Zap,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useWms } from "@/components/providers/WmsProvider";
import { NfStatusBadge, SessaoStatusBadge } from "@/components/ui/StatusBadge";
import { SwipeableTabs } from "@/components/ux/SwipeableTabs";
import { TactileButton } from "@/components/ux/TactileButton";
import { formatDateTimeBR, formatPlate } from "@/lib/nfe-parser";
import { hasPermission } from "@/lib/security/permissions";
import { userCanAccessSession } from "@/lib/wms-engine";
import { formatQtyCount, getNfProgressStats } from "@/lib/wms-progress";

export default function ConferenteHomePage() {
  const router = useRouter();
  const { state, currentUser } = useWms();
  const [activeTab, setActiveTab] = useState("entrada");
  const canEntrada = hasPermission(currentUser, "conferenciaEntrada");
  const canSaida = hasPermission(currentUser, "conferenciaSaida");

  const openSessions = useMemo(() => {
    if (!currentUser) return [];
    return state.sessoes.filter(
      (s) =>
        s.ativo &&
        (s.status === "ABERTA" || s.status === "EM_CONFERENCIA") &&
        userCanAccessSession(currentUser, s)
    );
  }, [state.sessoes, currentUser]);

  const recentClosedEntrySessions = useMemo(() => {
    if (!currentUser) return [];
    return state.sessoes
      .filter(
        (s) =>
          s.ativo &&
          s.tipoOperacao === "ENTRADA" &&
          (s.status === "FINALIZADA" ||
            s.status === "FINALIZADA_COM_DIVERGENCIA") &&
          userCanAccessSession(currentUser, s)
      )
      .slice(0, 6);
  }, [state.sessoes, currentUser]);

  const authorizedOutboundNfs = useMemo(
    () =>
      state.notasFiscais.filter(
        (n) => n.ativo && n.status === "AUTORIZADA_PARA_ENVIO"
      ),
    [state.notasFiscais]
  );

  const tabs = [
    ...(canEntrada
      ? [
          {
            id: "entrada",
            label: "Entrada",
            icon: <PackagePlus className="h-4 w-4 text-[#0095EB]" />,
            content: (
              <div className="space-y-3">
                <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#E6F4FD] text-[#0095EB]">
                      <PackagePlus className="h-6 w-6" />
                    </div>
                    <span className="rounded-full bg-[#E6F4FD] px-2.5 py-1 text-[11px] font-bold text-[#007AC2]">
                      Digitação Mínima
                    </span>
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-[#0B1C26]">
                      Nova Conferência de Entrada / Descarga
                    </h2>
                    <p className="mt-1 text-xs text-[#64748B] leading-relaxed">
                      Informe apenas motorista e placa, vincule auxiliares por
                      código pessoal e capture todas as NFs (44 dígitos) pela
                      câmera ou XML antes de iniciar a bipagem.
                    </p>
                  </div>
                  <TactileButton
                    type="button"
                    onClick={() => router.push("/conferente/entrada/nova")}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#0095EB] text-sm font-bold text-white shadow hover:bg-[#007AC2]"
                  >
                    <span>Abrir Nova Entrada</span>
                    <ArrowRight className="h-4 w-4" />
                  </TactileButton>
                </div>
              </div>
            ),
          },
        ]
      : []),
    {
      id: "andamento",
      label: "Em Andamento",
      badge: openSessions.length,
      icon: <PlayCircle className="h-4 w-4 text-[#00B4D8]" />,
      content: (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 sm:p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#0B1C26]">
              Sessões Abertas no Galpão ({openSessions.length})
            </h2>
          </div>

          {openSessions.length === 0 ? (
            <p className="rounded-xl bg-[#F4F7F9] p-5 text-center text-xs text-[#64748B]">
              Nenhuma conferência em andamento no momento.
            </p>
          ) : (
            <div className="space-y-3">
              {openSessions.map((ses) => {
                const nfs = state.notasFiscais.filter((n) =>
                  ses.tipoOperacao === "ENTRADA"
                    ? n.sessaoEntradaId === ses.id
                    : n.sessaoSaidaId === ses.id
                );
                const totalExp =
                  ses.tipoOperacao === "ENTRADA"
                    ? nfs.reduce((a, n) => {
                        const st = getNfProgressStats(
                          n,
                          state.nfItens.filter((it) => it.nfId === n.id),
                          state.volumes.filter((v) => v.notaFiscalId === n.id)
                        );
                        return a + st.expected;
                      }, 0)
                    : nfs.reduce((a, n) => a + n.quantidadeVolumesEsperada, 0);
                const totalRead =
                  ses.tipoOperacao === "ENTRADA"
                    ? nfs.reduce((a, n) => {
                        const st = getNfProgressStats(
                          n,
                          state.nfItens.filter((it) => it.nfId === n.id),
                          state.volumes.filter((v) => v.notaFiscalId === n.id)
                        );
                        return a + st.done;
                      }, 0)
                    : nfs.reduce((a, n) => a + n.quantidadeVolumesConferidaSaida, 0);
                const href =
                  ses.tipoOperacao === "ENTRADA"
                    ? `/conferente/entrada/${ses.id}`
                    : `/conferente/saida/${ses.id}`;

                return (
                  <Link
                    key={ses.id}
                    href={href}
                    className="block rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] p-4 transition hover:border-[#0095EB] hover:bg-[#E6F4FD]/40"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#0B1C26]">
                          {ses.codigoSessao}
                        </span>
                        <SessaoStatusBadge status={ses.status} />
                      </div>
                      <span className="font-mono text-xs font-bold text-[#007AC2]">
                        {formatQtyCount(totalRead)}/{formatQtyCount(totalExp)} un.
                      </span>
                    </div>

                    <div className="mt-2 grid gap-1.5 text-xs text-[#0B1C26] sm:grid-cols-2">
                      <div className="flex items-center gap-1.5">
                        <Truck className="h-3.5 w-3.5 text-[#0095EB]" />
                        <span>
                          <strong>{formatPlate(ses.placaVeiculo)}</strong> •{" "}
                          {ses.motoristaNome}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[#64748B]">
                        <Clock className="h-3.5 w-3.5" />
                        <span>Início: {formatDateTimeBR(ses.dataHoraInicio)}</span>
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B]">
                      <span className="flex items-center gap-1">
                        <Users className="h-3.5 w-3.5" />
                        Principal: {ses.conferentePrincipalCodigo}
                        {ses.auxiliares.length > 0 &&
                          ` + ${ses.auxiliares.length} auxiliar(es)`}
                      </span>
                      <span className="font-bold text-[#0095EB]">
                        Retomar Bipagem →
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}

          {canEntrada && recentClosedEntrySessions.length > 0 && (
            <div className="border-t border-[#E2E8F0] pt-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
                  Planilhas de Carga Fechadas (Reabrir p/ Adicionar)
                </h3>
                <span className="text-[11px] font-semibold text-[#007AC2]">
                  {recentClosedEntrySessions.length} recente(s)
                </span>
              </div>
              <div className="space-y-2">
                {recentClosedEntrySessions.map((ses) => {
                  const itemsCount = state.conferenciaCargaItens.filter(
                    (i) => i.sessaoId === ses.id && !i.removido
                  ).length;
                  return (
                    <Link
                      key={ses.id}
                      href={`/conferente/entrada/${ses.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2.5 text-xs transition hover:border-[#0095EB] hover:bg-[#E6F4FD]/40"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-[#0B1C26]">
                            {ses.codigoSessao}
                          </span>
                          <SessaoStatusBadge status={ses.status} />
                        </div>
                        <p className="text-[11px] text-[#64748B]">
                          <strong>{formatPlate(ses.placaVeiculo)}</strong> •{" "}
                          {ses.motoristaNome} • {itemsCount} item(ns) na planilha
                        </p>
                      </div>
                      <span className="font-bold text-[#0095EB]">
                        Ver Planilha / Reabrir →
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ),
    },
    ...(canSaida
      ? [
          {
            id: "saida",
            label: "Saída",
            badge: authorizedOutboundNfs.length,
            icon: <PackageCheck className="h-4 w-4 text-[#10B981]" />,
            content: (
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#132A38] text-[#00B4D8]">
                    <PackageCheck className="h-6 w-6" />
                  </div>
                  <span className="rounded-full bg-[#E6F4FD] px-2.5 py-1 text-[11px] font-bold text-[#007AC2]">
                    {authorizedOutboundNfs.length} NF(s) autorizada(s)
                  </span>
                </div>

                <div>
                  <h2 className="text-base font-bold text-[#0B1C26]">
                    Conferência de Saída / Expedição
                  </h2>
                  <p className="mt-1 text-xs text-[#64748B]">
                    Cargas liberadas pelo escritório prontas para embarque com
                    baixa automática para Enviados.
                  </p>
                </div>

                {authorizedOutboundNfs.length > 0 && (
                  <div className="space-y-2">
                    {authorizedOutboundNfs.slice(0, 4).map((nf) => (
                      <div
                        key={nf.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 py-2 text-xs"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-[#0B1C26]">
                              NF {nf.numeroNf}
                            </span>
                            <NfStatusBadge status={nf.status} />
                          </div>
                          <p className="mt-0.5 flex items-center gap-1 text-[#64748B]">
                            <MapPin className="h-3 w-3 text-[#0095EB]" />
                            {nf.destinatarioCidade}/{nf.destinatarioUf}
                          </p>
                        </div>
                        <span className="font-mono font-bold text-[#0B1C26]">
                          {nf.quantidadeVolumesEsperada} vol(s)
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-2.5">
                  <TactileButton
                    type="button"
                    onClick={() => router.push("/conferente/saida/e6")}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#0095EB] text-sm font-bold text-white shadow hover:bg-[#007AC2]"
                  >
                    <Zap className="h-4 w-4" />
                    <span>Saída Rápida E6 (Contínua sem NF)</span>
                    <ArrowRight className="h-4 w-4" />
                  </TactileButton>

                  <TactileButton
                    type="button"
                    onClick={() => router.push("/conferente/saida")}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0B1C26] text-xs font-bold text-white shadow hover:bg-[#132A38]"
                  >
                    <span>Conferência de Saída por NFs Autorizadas</span>
                    <ArrowRight className="h-4 w-4 text-[#00B4D8]" />
                  </TactileButton>
                </div>
              </div>
            ),
          },
        ]
      : []),
  ];

  const resolvedTab = tabs.some((t) => t.id === activeTab)
    ? activeTab
    : tabs[0]?.id ?? "andamento";

  return (
    <AppShell
      requiredArea="CONFERENTE"
      title="Operação do Galpão"
      subtitle="Deslize entre as abas disponíveis para o seu perfil"
    >
      <div className="space-y-4">
        {/* Cartão do Conferente + Código Pessoal */}
        <div className="rounded-2xl bg-[#0B1C26] p-4 text-white shadow-sm border border-white/10">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-400">
                Conferente Autenticado
              </p>
              <p className="text-lg font-bold">{currentUser?.nome}</p>
            </div>
            <div className="rounded-xl border border-[#0095EB]/40 bg-[#132A38] px-3.5 py-2 text-right">
              <div className="text-[10px] uppercase tracking-wider text-[#E6F4FD]">
                Código Pessoal
              </div>
              <div className="font-mono text-base font-black text-[#00B4D8]">
                {currentUser?.codigoPessoal}
              </div>
            </div>
          </div>
        </div>

        {/* Abas Deslizáveis (Swipeable Tabs) */}
        <SwipeableTabs
          activeId={resolvedTab}
          onChange={setActiveTab}
          layoutId="conferente-home-tabs"
          tabs={tabs}
        />
      </div>
    </AppShell>
  );
}
