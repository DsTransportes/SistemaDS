"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  CheckCircle2,
  PackageCheck,
  ShieldAlert,
  Truck,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useWms } from "@/components/providers/WmsProvider";
import {
  BarcodeCameraScanner,
  type SimulatedBarcodeOption,
} from "@/components/scanner/BarcodeCameraScanner";
import { NfStatusBadge, SessaoStatusBadge } from "@/components/ui/StatusBadge";
import {
  AnimatedCheckSvg,
  ShakeFeedback,
} from "@/components/ux/TactileButton";
import {
  playErrorBuzz,
  playNfCompleteChime,
  playSuccessBeep,
} from "@/lib/audio";
import { formatPlate } from "@/lib/nfe-parser";
import type { MetodoLeitura } from "@/types/wms";

export default function BipagemSaidaPage() {
  const params = useParams<{ id: string }>();
  const { state, scanBarcode } = useWms();

  const sessao = state.sessoes.find((s) => s.id === params.id);
  const sessionNfs = useMemo(
    () => state.notasFiscais.filter((n) => n.sessaoSaidaId === params.id),
    [state.notasFiscais, params.id]
  );
  const sessionVolumes = useMemo(() => {
    const ids = new Set(sessionNfs.map((n) => n.id));
    return state.volumes.filter((v) => ids.has(v.notaFiscalId));
  }, [state.volumes, sessionNfs]);

  const [banner, setBanner] = useState<{
    tone: "success" | "complete" | "danger";
    title: string;
    detail: string;
    key: number;
  } | null>(null);

  const simulatedOptions: SimulatedBarcodeOption[] = useMemo(() => {
    const pending = sessionVolumes.filter((v) => !v.conferidoSaida);
    const done = sessionVolumes.filter((v) => v.conferidoSaida);
    const list: SimulatedBarcodeOption[] = pending.map((v) => {
      const nf = sessionNfs.find((n) => n.id === v.notaFiscalId);
      return {
        label: `Expedir NF ${nf?.numeroNf} (${v.numeroSequencial}/${nf?.quantidadeVolumesEsperada})`,
        code: v.codigoBarras,
        badge: v.codigoBarras,
      };
    });
    if (done[0]) {
      list.push({
        label: "Testar Duplicidade Saída",
        code: done[0].codigoBarras,
        badge: "Antifraude",
        tone: "danger",
      });
    }
    return list;
  }, [sessionVolumes, sessionNfs]);

  const handleScan = async (code: string, method: MetodoLeitura) => {
    if (!sessao) return;
    const res = await scanBarcode(sessao.id, code, method);
    if (!res.ok) {
      playErrorBuzz();
      setBanner((prev) => ({
        tone: "danger",
        title: "ANTIFRAUDE / LEITURA RECUSADA",
        detail: res.message,
        key: (prev?.key ?? 0) + 1,
      }));
      return;
    }

    if (res.nfCompleta) {
      playNfCompleteChime();
      setBanner((prev) => ({
        tone: "complete",
        title: `NF ${res.notaFiscal?.numeroNf} EXPEDIDA E BAIXADA AUTOMATICAMENTE!`,
        detail:
          "Saiu do estoque ativo e dos alertas de prazo, salva permanentemente no Registro de Enviados.",
        key: (prev?.key ?? 0) + 1,
      }));
    } else {
      playSuccessBeep();
      setBanner((prev) => ({
        tone: "success",
        title: `Volume de Saída Bipado • ${res.bipagem?.conferenteCodigo}`,
        detail: res.message,
        key: (prev?.key ?? 0) + 1,
      }));
    }
  };

  if (!sessao) {
    return (
      <AppShell
        requiredArea="CONFERENTE"
        requiredPermission="conferenciaSaida"
        title="Saída não encontrada"
      >
        <div className="rounded-xl bg-white p-6 text-center text-sm text-[#64748B]">
          Sessão de saída não encontrada.
        </div>
      </AppShell>
    );
  }

  const allSent =
    sessionNfs.length > 0 && sessionNfs.every((n) => n.status === "ENVIADA");

  return (
    <AppShell
      requiredArea="CONFERENTE"
      requiredPermission="conferenciaSaida"
      title={`Expedição • ${sessao.codigoSessao}`}
      subtitle="Bipagem de saída com baixa automática para Registro de Enviados"
    >
      <div className="space-y-4">
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-[#0B1C26]">
            <Truck className="h-4 w-4 text-[#0095EB]" />
            <span className="font-mono font-bold text-[#0B1C26]">
              {formatPlate(sessao.placaVeiculo)}
            </span>
            <span className="text-[#64748B]">
              • Motorista: {sessao.motoristaNome}
            </span>
          </div>
          <SessaoStatusBadge status={sessao.status} />
        </div>

        {!allSent && (
          <BarcodeCameraScanner
            title="Câmera de Saída (Conferência de Embarque)"
            subtitle="Ao completar 100% da NF, a baixa de estoque ocorre automaticamente"
            mode="VOLUME"
            onDetected={(code, method) => void handleScan(code, method)}
            simulatedOptions={simulatedOptions}
          />
        )}

        {banner && (
          <ShakeFeedback
            shakeKey={banner.tone === "danger" ? banner.key : "ok"}
          >
            <div
              className={`rounded-2xl border-2 p-4 ${
                banner.tone === "danger"
                  ? "border-[#EF4444] bg-[#FEE2E2] text-[#991B1B]"
                  : banner.tone === "complete"
                  ? "border-[#10B981] bg-[#D1FAE5] text-[#065F46]"
                  : "border-[#0095EB] bg-[#E6F4FD] text-[#0B1C26]"
              }`}
            >
              <div className="flex items-start gap-2.5">
                {banner.tone === "danger" ? (
                  <ShieldAlert className="h-5 w-5 text-[#EF4444] shrink-0 mt-0.5" />
                ) : banner.tone === "complete" ? (
                  <AnimatedCheckSvg className="h-5 w-5 text-[#10B981] shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="h-5 w-5 text-[#0095EB] shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="text-sm font-extrabold">{banner.title}</p>
                  <p className="text-xs mt-0.5">{banner.detail}</p>
                </div>
              </div>
            </div>
          </ShakeFeedback>
        )}

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-xs space-y-3">
          <h2 className="text-sm font-bold text-[#0B1C26]">
            NFs deste Embarque ({sessionNfs.length})
          </h2>

          {sessionNfs.map((nf) => {
            const nfVols = sessionVolumes.filter((v) => v.notaFiscalId === nf.id);
            const pct =
              nf.quantidadeVolumesEsperada > 0
                ? Math.round(
                    (nf.quantidadeVolumesConferidaSaida /
                      nf.quantidadeVolumesEsperada) *
                      100
                  )
                : 0;
            return (
              <div
                key={nf.id}
                className="rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-[#0B1C26]">
                        NF {nf.numeroNf}
                      </span>
                      <NfStatusBadge status={nf.status} />
                    </div>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      {nf.destinatarioNome} —{" "}
                      <strong className="text-[#0B1C26]">
                        {nf.destinatarioCidade}/{nf.destinatarioUf}
                      </strong>
                    </p>
                  </div>
                  <span className="font-mono text-sm font-extrabold text-[#007AC2]">
                    {nf.quantidadeVolumesConferidaSaida}/
                    {nf.quantidadeVolumesEsperada}
                  </span>
                </div>

                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className={`h-full transition-all ${
                      pct >= 100 ? "bg-[#10B981]" : "bg-[#0095EB]"
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div className="mt-2 flex flex-wrap gap-1.5">
                  {nfVols.map((v) => (
                    <span
                      key={v.id}
                      className={`rounded-md border px-2 py-0.5 font-mono text-[11px] ${
                        v.conferidoSaida
                          ? "border-[#10B981]/40 bg-[#D1FAE5] text-[#065F46] font-semibold"
                          : "border-[#E2E8F0] bg-white text-[#64748B]"
                      }`}
                    >
                      {v.codigoBarras}
                      {v.conferidoSaida ? ` • ${v.conferidoSaidaCodigo}` : ""}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {allSent && (
          <div className="rounded-2xl border border-[#10B981]/40 bg-[#D1FAE5] p-5 text-center space-y-3">
            <div className="flex justify-center">
              <AnimatedCheckSvg className="h-10 w-10 text-[#10B981]" />
            </div>
            <h3 className="text-base font-bold text-[#065F46]">
              Expedição Concluída e Baixada!
            </h3>
            <p className="text-xs text-[#065F46]">
              Todas as NFs desta saída foram autenticadas e registradas no módulo
              permanente de Enviados.
            </p>
            <Link
              href="/conferente"
              className="inline-flex items-center gap-2 rounded-xl bg-[#0B1C26] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#132A38]"
            >
              <PackageCheck className="h-4 w-4 text-[#00B4D8]" />
              <span>Voltar para Home do Galpão</span>
            </Link>
          </div>
        )}
      </div>
    </AppShell>
  );
}
