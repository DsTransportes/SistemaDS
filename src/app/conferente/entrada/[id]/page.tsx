"use client";

import React, { useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Flag,
  PlusCircle,
  ShieldAlert,
  Truck,
  UserPlus,
  Users,
  Zap,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { AdminRemovalAuthModal } from "@/components/modals/AdminRemovalAuthModal";
import { useWms } from "@/components/providers/WmsProvider";
import {
  BarcodeCameraScanner,
  type SimulatedBarcodeOption,
} from "@/components/scanner/BarcodeCameraScanner";
import { NfStatusBadge, SessaoStatusBadge } from "@/components/ui/StatusBadge";
import { ConferenciaCargaSheet } from "@/components/wms/ConferenciaCargaSheet";
import {
  LaborIllusionProgress,
  runLaborIllusionSequence,
} from "@/components/ux/LaborIllusionProgress";
import {
  AnimatedCheckSvg,
  ShakeFeedback,
  TactileButton,
} from "@/components/ux/TactileButton";
import {
  playErrorBuzz,
  playNfCompleteChime,
  playSuccessBeep,
} from "@/lib/audio";
import { formatDateTimeBR, formatPlate, getDocumentoFiscalInfo } from "@/lib/nfe-parser";
import type {
  ConferenciaCargaItem,
  MetodoLeitura,
  NotaFiscal,
} from "@/types/wms";

const CLOSE_STEPS = [
  "Consolidando volumes bipados...",
  "Verificando integridade de autoria...",
  "Sincronizando status com o escritório...",
];

export default function BipagemEntradaPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const {
    state,
    currentUser,
    addAuxiliary,
    scanBarcode,
    confirmNfItemManually,
    attachUnknownBarcodeToPendingNf,
    finishEntrySession,
    reopenEntrySession,
    removeCargaItemWithAdm,
  } = useWms();

  const sessao = state.sessoes.find((s) => s.id === params.id);
  const sessionNfs = useMemo(
    () => state.notasFiscais.filter((n) => n.sessaoEntradaId === params.id),
    [state.notasFiscais, params.id]
  );
  const sessionVolumes = useMemo(() => {
    const nfIds = new Set(sessionNfs.map((n) => n.id));
    return state.volumes.filter((v) => nfIds.has(v.notaFiscalId));
  }, [state.volumes, sessionNfs]);
  const sessionNfItens = useMemo(() => {
    const nfIds = new Set(sessionNfs.map((n) => n.id));
    return state.nfItens.filter((it) => it.ativo && nfIds.has(it.nfId));
  }, [state.nfItens, sessionNfs]);
  const sessionCargaItems = useMemo(
    () =>
      state.conferenciaCargaItens.filter((c) => c.sessaoId === params.id),
    [state.conferenciaCargaItens, params.id]
  );

  const [lastBanner, setLastBanner] = useState<{
    tone: "success" | "complete" | "danger";
    title: string;
    detail: string;
    key: number;
  } | null>(null);

  const [closingProgress, setClosingProgress] = useState(false);
  const [closeStepIdx, setCloseStepIdx] = useState(0);

  const [divergenceModal, setDivergenceModal] = useState<{
    missingNfs: NotaFiscal[];
  } | null>(null);
  const [divergenceObs, setDivergenceObs] = useState("");
  const [divergenceConfirmed, setDivergenceConfirmed] = useState(false);

  const [showAuxBox, setShowAuxBox] = useState(false);
  const [auxInput, setAuxInput] = useState("");
  const [auxFeedback, setAuxFeedback] = useState<string | null>(null);

  const [pendingBarcodePrompt, setPendingBarcodePrompt] = useState<{
    code: string;
    targetNfId: string;
  } | null>(null);

  const [reopening, setReopening] = useState(false);
  const [itemPendingRemoval, setItemPendingRemoval] =
    useState<ConferenciaCargaItem | null>(null);

  const simulatedOptions: SimulatedBarcodeOption[] = useMemo(() => {
    const pendingItems = sessionNfItens.filter(
      (it) => it.qConferida < it.qCom && it.cEan !== "SEM GTIN"
    );
    const pendingVols = sessionVolumes.filter((v) => !v.conferidoEntrada);
    const scannedVols = sessionVolumes.filter((v) => v.conferidoEntrada);

    const opts: SimulatedBarcodeOption[] = pendingItems
      .slice(0, 4)
      .map((it) => {
        const nf = sessionNfs.find((n) => n.id === it.nfId);
        return {
          label: `Bipar Produto ${it.xProd.slice(0, 26)} (NF ${nf?.numeroNf})`,
          code: it.cEan,
          badge: `${it.qConferida}/${it.qCom}`,
        };
      });

    for (const v of pendingVols.slice(0, 5)) {
      const nf = sessionNfs.find((n) => n.id === v.notaFiscalId);
      opts.push({
        label: `Bipar NF ${nf?.numeroNf} (${v.numeroSequencial}/${nf?.quantidadeVolumesEsperada})`,
        code: v.codigoBarras,
        badge: v.codigoBarras,
      });
    }

    if (scannedVols[0]) {
      opts.push({
        label: "Testar Duplicidade (já bipado)",
        code: scannedVols[0].codigoBarras,
        badge: "Antifraude",
        tone: "danger",
      });
    }
    opts.push({
      label: "Etiqueta / EAN fora desta NF",
      code: "7899999999999",
      badge: "Inválido",
      tone: "warning",
    });
    return opts;
  }, [sessionNfItens, sessionVolumes, sessionNfs]);

  const handleScan = async (code: string, method: MetodoLeitura) => {
    if (!sessao) return;
    const res = await scanBarcode(sessao.id, code, method);
    if (!res.ok) {
      playErrorBuzz();
      setLastBanner((prev) => ({
        tone: "danger",
        title:
          res.code === "DUPLICATE_SCAN"
            ? "BLOQUEIO ANTIFRAUDE — DUPLICIDADE"
            : "LEITURA RECUSADA",
        detail: res.message,
        key: (prev?.key ?? 0) + 1,
      }));

      const isReopened = (sessao.reabertaCount ?? 0) > 0;
      const candidateNf =
        sessionNfs.find(
          (n) =>
            n.origemDados === "PENDENTE_CONSULTA" ||
            n.origemDados === "PENDENTE_XML" ||
            n.statusConsulta === "PENDENTE_XML"
        ) || (isReopened ? sessionNfs[0] : undefined);
      if (res.code === "VOLUME_NOT_IN_SESSION" && candidateNf) {
        setPendingBarcodePrompt({ code, targetNfId: candidateNf.id });
      }
      return;
    }

    if (res.nfCompleta) {
      playNfCompleteChime();
      setLastBanner((prev) => ({
        tone: "complete",
        title: `NF ${res.notaFiscal?.numeroNf} 100% CONFERIDA!`,
        detail: res.message,
        key: (prev?.key ?? 0) + 1,
      }));
    } else {
      playSuccessBeep();
      setLastBanner((prev) => ({
        tone: "success",
        title: `Bipagem Confirmada • ${res.bipagem?.conferenteCodigo}`,
        detail: res.message,
        key: (prev?.key ?? 0) + 1,
      }));
    }
  };

  const handleManualItemConfirm = async (itemId: string) => {
    if (!sessao || isFinished) return;
    const res = await confirmNfItemManually(sessao.id, itemId);
    if (!res.ok) {
      playErrorBuzz();
      setLastBanner((prev) => ({
        tone: "danger",
        title: "Falha na Confirmação Manual",
        detail: res.message,
        key: (prev?.key ?? 0) + 1,
      }));
      return;
    }
    if (res.nfCompleta) {
      playNfCompleteChime();
      setLastBanner((prev) => ({
        tone: "complete",
        title: `NF ${res.notaFiscal?.numeroNf} 100% CONFERIDA!`,
        detail: res.message,
        key: (prev?.key ?? 0) + 1,
      }));
    } else {
      playSuccessBeep();
      setLastBanner((prev) => ({
        tone: "success",
        title: `Confirmação Manual • ${res.bipagem?.conferenteCodigo}`,
        detail: res.message,
        key: (prev?.key ?? 0) + 1,
      }));
    }
  };

  const simulateConcurrentRace = async () => {
    if (!sessao) return;
    const nextVol = sessionVolumes.find((v) => !v.conferidoEntrada);
    if (!nextVol) {
      playErrorBuzz();
      setLastBanner((prev) => ({
        tone: "danger",
        title: "Sem volume pendente",
        detail: "Todos os volumes desta sessão já foram bipados.",
        key: (prev?.key ?? 0) + 1,
      }));
      return;
    }
    const [first, second] = await Promise.all([
      scanBarcode(sessao.id, nextVol.codigoBarras, "TESTE_SIMULADO"),
      scanBarcode(sessao.id, nextVol.codigoBarras, "TESTE_SIMULADO"),
    ]);
    const winner = first.ok ? first : second.ok ? second : null;
    const blocked = !first.ok ? first : !second.ok ? second : null;
    if (winner && blocked) {
      playErrorBuzz();
      setLastBanner((prev) => ({
        tone: "danger",
        title: "Concorrência Atômica Validada (1º aceito, 2º bloqueado)",
        detail: `1º registro: ${winner.message} | 2º simultâneo: ${blocked.message}`,
        key: (prev?.key ?? 0) + 1,
      }));
    }
  };

  const handleFinish = async () => {
    if (!sessao) return;
    setClosingProgress(true);
    try {
      await runLaborIllusionSequence(CLOSE_STEPS.length, setCloseStepIdx, 140);
      const res = await finishEntrySession({
        sessaoId: sessao.id,
        confirmarDivergencia: false,
      });
      if (res.ok) {
        playNfCompleteChime();
        router.push("/conferente");
        return;
      }
      if (res.requiresDivergenceConfirm && res.missingNfs) {
        playErrorBuzz();
        setDivergenceConfirmed(false);
        setDivergenceModal({ missingNfs: res.missingNfs });
      }
    } finally {
      setClosingProgress(false);
    }
  };

  const confirmDivergenceClose = async () => {
    if (!sessao || !divergenceConfirmed) return;
    const res = await finishEntrySession({
      sessaoId: sessao.id,
      confirmarDivergencia: true,
      observacao: divergenceObs,
    });
    if (res.ok) {
      setDivergenceModal(null);
      router.push("/conferente");
    }
  };

  const handleReopenSession = async () => {
    if (!sessao) return;
    setReopening(true);
    try {
      const res = await reopenEntrySession(sessao.id);
      if (!res.ok) {
        playErrorBuzz();
        setLastBanner((prev) => ({
          tone: "danger",
          title: "Não foi possível reabrir",
          detail: res.message || "Falha ao reabrir conferência.",
          key: (prev?.key ?? 0) + 1,
        }));
        return;
      }
      playSuccessBeep();
      setLastBanner((prev) => ({
        tone: "success",
        title: "Conferência Reaberta (Append-Only)",
        detail:
          "Inclusão liberada para bipar produtos faltantes. Exclusões seguem bloqueadas sem autorização ADM.",
        key: (prev?.key ?? 0) + 1,
      }));
    } finally {
      setReopening(false);
    }
  };

  if (!sessao) {
    return (
      <AppShell requiredArea="CONFERENTE" title="Sessão não encontrada">
        <div className="rounded-xl bg-white p-6 text-center text-sm text-[#64748B]">
          Sessão não localizada. Volte à Home do Conferente.
        </div>
      </AppShell>
    );
  }

  const totalExpected = sessionNfs.reduce(
    (a, n) => a + n.quantidadeVolumesEsperada,
    0
  );
  const totalScanned = sessionNfs.reduce(
    (a, n) => a + n.quantidadeVolumesConferidaEntrada,
    0
  );
  const isFinished =
    sessao.status === "FINALIZADA" ||
    sessao.status === "FINALIZADA_COM_DIVERGENCIA";

  return (
    <AppShell
      requiredArea="CONFERENTE"
      requiredPermission="conferenciaEntrada"
      title={`Bipagem Simultânea • ${sessao.codigoSessao}`}
      subtitle="Conferência de múltiplos volumes e NFs ao mesmo tempo"
    >
      <div className="space-y-4">
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Truck className="h-4 w-4 text-[#0095EB]" />
              <span className="font-mono text-sm font-bold text-[#0B1C26]">
                {formatPlate(sessao.placaVeiculo)}
              </span>
              <span className="text-xs text-[#64748B]">
                • {sessao.motoristaNome}
              </span>
            </div>
            <SessaoStatusBadge status={sessao.status} />
          </div>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" />
              Início: {formatDateTimeBR(sessao.dataHoraInicio)}
            </span>
            <span className="inline-flex items-center gap-1">
              <Users className="h-3.5 w-3.5" />
              {sessao.conferentePrincipalCodigo}
              {sessao.auxiliares.length > 0 &&
                ` + ${sessao.auxiliares.map((a) => a.codigoPessoal).join(", ")}`}
            </span>
            {!isFinished && (
              <button
                type="button"
                onClick={() => setShowAuxBox((v) => !v)}
                className="inline-flex items-center gap-1 font-bold text-[#0095EB] hover:text-[#007AC2]"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>+ Auxiliar</span>
              </button>
            )}
          </div>

          {showAuxBox && (
            <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
              <input
                type="text"
                value={auxInput}
                onChange={(e) => setAuxInput(e.target.value)}
                placeholder="Código (CONF-XXXX) ou e-mail"
                className="h-9 flex-1 rounded-lg border border-[#E2E8F0] px-3 text-xs"
              />
              <TactileButton
                type="button"
                onClick={async () => {
                  const r = await addAuxiliary(sessao.id, auxInput);
                  setAuxFeedback(r.ok ? "Auxiliar adicionado!" : r.message || "Erro");
                  if (r.ok) setAuxInput("");
                }}
                className="h-9 rounded-lg bg-[#0B1C26] px-3 text-xs font-semibold text-white"
              >
                Vincular
              </TactileButton>
              {auxFeedback && (
                <p className="w-full text-[11px] font-medium text-[#0B1C26]">
                  {auxFeedback}
                </p>
              )}
            </div>
          )}
        </div>

        {isFinished && (
          <div className="rounded-2xl border border-[#0095EB]/35 bg-[#E6F4FD] p-4 shadow-2xs flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5 text-xs">
              <p className="font-bold text-[#0B1C26]">
                Conferência fechada ({sessao.status === "FINALIZADA_COM_DIVERGENCIA" ? "Com divergência" : "100% conferida"})
                {sessao.fechadaEm ? ` em ${formatDateTimeBR(sessao.fechadaEm)}` : ""}
              </p>
              <p className="text-[#475569]">
                Ficou algum produto para trás? Reabra em modo append-only apenas para incluir novos itens.
              </p>
            </div>
            <TactileButton
              type="button"
              disabled={reopening}
              onClick={() => void handleReopenSession()}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#0095EB] px-4 text-xs font-bold text-white shadow hover:bg-[#007AC2] disabled:opacity-50"
            >
              <PlusCircle className="h-4 w-4" />
              <span>
                {reopening ? "Reabrindo..." : "Reabrir para Adicionar Produtos"}
              </span>
            </TactileButton>
          </div>
        )}

        {!isFinished && (sessao.reabertaCount ?? 0) > 0 && (
          <div className="rounded-xl border border-[#F59E0B]/40 bg-[#FEF3C7]/75 px-4 py-2.5 text-xs font-semibold text-[#92400E]">
            Sessão reaberta ({sessao.reabertaCount}x) exclusivamente para
            adicionar produtos faltantes. Novos itens serão marcados na
            auditoria e na planilha.
          </div>
        )}

        {!isFinished && (
          <BarcodeCameraScanner
            title="Câmera de Bipagem de Volumes"
            subtitle="O sistema identifica automaticamente a NF correspondente ao volume"
            mode="VOLUME"
            onDetected={(code, method) => void handleScan(code, method)}
            simulatedOptions={simulatedOptions}
          />
        )}

        {lastBanner && (
          <ShakeFeedback
            shakeKey={lastBanner.tone === "danger" ? lastBanner.key : "stable"}
          >
            <div
              className={`rounded-2xl border-2 p-4 shadow-sm ${
                lastBanner.tone === "danger"
                  ? "border-[#EF4444] bg-[#FEE2E2] text-[#991B1B]"
                  : lastBanner.tone === "complete"
                  ? "border-[#10B981] bg-[#D1FAE5] text-[#065F46]"
                  : "border-[#0095EB] bg-[#E6F4FD] text-[#0B1C26]"
              }`}
            >
              <div className="flex items-start gap-2.5">
                {lastBanner.tone === "danger" ? (
                  <ShieldAlert className="h-5 w-5 text-[#EF4444] shrink-0 mt-0.5" />
                ) : lastBanner.tone === "complete" ? (
                  <AnimatedCheckSvg className="h-5 w-5 text-[#10B981] shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="h-5 w-5 text-[#0095EB] shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="text-sm font-extrabold">{lastBanner.title}</p>
                  <p className="text-xs mt-0.5">{lastBanner.detail}</p>
                </div>
              </div>
            </div>
          </ShakeFeedback>
        )}

        {pendingBarcodePrompt && (
          <div className="rounded-xl border border-[#F59E0B]/40 bg-[#FEF3C7] p-4 text-xs space-y-2">
            <p className="font-bold text-[#92400E]">
              Etiqueta <code className="font-mono">{pendingBarcodePrompt.code}</code>{" "}
              não pré-cadastrada. Vincular e incluir na NF da sessão?
            </p>
            <div className="flex flex-wrap gap-2">
              <select
                value={pendingBarcodePrompt.targetNfId}
                onChange={(e) =>
                  setPendingBarcodePrompt((p) =>
                    p ? { ...p, targetNfId: e.target.value } : null
                  )
                }
                className="h-9 rounded-lg border border-[#F59E0B]/40 bg-white px-2.5 text-xs"
              >
                {sessionNfs
                  .filter(
                    (n) =>
                      (sessao.reabertaCount ?? 0) > 0 ||
                      n.origemDados === "PENDENTE_CONSULTA" ||
                      n.origemDados === "PENDENTE_XML" ||
                      n.statusConsulta === "PENDENTE_XML"
                  )
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      NF {n.numeroNf} ({n.quantidadeVolumesConferidaEntrada}/
                      {n.quantidadeVolumesEsperada})
                    </option>
                  ))}
              </select>
              <TactileButton
                type="button"
                onClick={async () => {
                  const r = await attachUnknownBarcodeToPendingNf(
                    sessao.id,
                    pendingBarcodePrompt.targetNfId,
                    pendingBarcodePrompt.code
                  );
                  if (r.ok) {
                    playSuccessBeep();
                    setPendingBarcodePrompt(null);
                  }
                }}
                className="h-9 rounded-lg bg-[#0095EB] px-3 font-bold text-white"
              >
                Confirmar Vínculo e Bipar
              </TactileButton>
              <button
                type="button"
                onClick={() => setPendingBarcodePrompt(null)}
                className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-slate-700"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#0B1C26]">
              Progresso Simultâneo das NFs ({totalScanned}/{totalExpected} volumes)
            </h2>
            {!isFinished && (
              <TactileButton
                type="button"
                onClick={() => void simulateConcurrentRace()}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 py-1 text-[11px] font-semibold text-[#0B1C26] hover:bg-[#E6F4FD]"
              >
                <Zap className="h-3.5 w-3.5 text-[#0095EB]" />
                <span>Testar Concorrência Simultânea</span>
              </TactileButton>
            )}
          </div>

          <div className="space-y-3">
            {sessionNfs.map((nf) => {
              const nfVols = sessionVolumes.filter(
                (v) => v.notaFiscalId === nf.id
              );
              const nfItems = sessionNfItens.filter((it) => it.nfId === nf.id);
              const totalItemsQtd = nfItems.reduce((a, b) => a + b.qCom, 0);
              const doneItemsQtd = nfItems.reduce(
                (a, b) => a + Math.min(b.qCom, b.qConferida),
                0
              );

              const pct =
                nfItems.length > 0 && totalItemsQtd > 0
                  ? Math.min(100, Math.round((doneItemsQtd / totalItemsQtd) * 100))
                  : nf.quantidadeVolumesEsperada > 0
                  ? Math.min(
                      100,
                      Math.round(
                        (nf.quantidadeVolumesConferidaEntrada /
                          nf.quantidadeVolumesEsperada) *
                          100
                      )
                    )
                  : 0;

              return (
                <div
                  key={nf.id}
                  className="rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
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
                        {(nf.origemDados === "PENDENTE_XML" ||
                          nf.origemDados === "PENDENTE_CONSULTA" ||
                          nf.statusConsulta === "PENDENTE_XML") && (
                          <span className="rounded bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#92400E]">
                            PENDENTE_XML
                          </span>
                        )}
                        {pct >= 100 && (
                          <AnimatedCheckSvg className="h-4 w-4 text-[#10B981]" />
                        )}
                      </div>
                      <p className="text-xs text-[#64748B] mt-0.5">
                        {nf.destinatarioNome} —{" "}
                        <strong className="text-[#0B1C26]">
                          {nf.destinatarioCidade}/{nf.destinatarioUf}
                        </strong>
                      </p>
                    </div>
                    <div className="text-right font-mono text-sm font-extrabold text-[#0B1C26]">
                      {nf.quantidadeVolumesConferidaEntrada}/
                      {nf.quantidadeVolumesEsperada} vols
                      {nfItems.length > 0 && (
                        <p className="text-[11px] font-bold text-[#007AC2]">
                          {nfItems.filter((i) => i.status === "CONFERIDO").length}/
                          {nfItems.length} produtos
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className={`h-full transition-all duration-300 ${
                        pct >= 100 ? "bg-[#10B981]" : "bg-[#0095EB]"
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  {nfItems.length > 0 && (
                    <div className="mt-3 rounded-xl border border-[#0095EB]/25 bg-white p-3 space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#007AC2]">
                        <span>
                          Produtos da NF (c_ean / Manual para SEM GTIN)
                        </span>
                        <span>
                          {doneItemsQtd}/{totalItemsQtd} un.
                        </span>
                      </div>

                      <div className="divide-y divide-slate-100">
                        {nfItems.map((it) => {
                          const isSemGtin =
                            !it.cEan || it.cEan.toUpperCase() === "SEM GTIN";
                          const isDone = it.status === "CONFERIDO";
                          return (
                            <div
                              key={it.id}
                              className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                            >
                              <div className="space-y-0.5 min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`font-semibold ${
                                      isDone
                                        ? "text-[#065F46]"
                                        : it.status === "DIVERGENTE"
                                        ? "text-[#991B1B]"
                                        : "text-[#0B1C26]"
                                    }`}
                                  >
                                    {it.xProd}
                                  </span>
                                  <span
                                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                      isDone
                                        ? "bg-[#D1FAE5] text-[#065F46]"
                                        : it.status === "DIVERGENTE"
                                        ? "bg-[#FEE2E2] text-[#991B1B]"
                                        : "bg-slate-100 text-[#64748B]"
                                    }`}
                                  >
                                    {it.status}
                                  </span>
                                  {it.confirmadoManual && (
                                    <span className="rounded bg-[#E6F4FD] px-1.5 py-0.5 text-[10px] font-semibold text-[#007AC2]">
                                      Confirmação manual
                                    </span>
                                  )}
                                </div>
                                <p className="font-mono text-[11px] text-[#64748B]">
                                  Cód: {it.cProd} • EAN:{" "}
                                  <strong
                                    className={
                                      isSemGtin
                                        ? "text-[#F59E0B]"
                                        : "text-[#0B1C26]"
                                    }
                                  >
                                    {it.cEan}
                                  </strong>{" "}
                                  • Progresso:{" "}
                                  <strong className="text-[#007AC2]">
                                    {it.qConferida}/{it.qCom} {it.uCom}
                                  </strong>
                                  {it.conferidoPor
                                    ? ` • ${it.conferidoPor}`
                                    : ""}
                                </p>
                              </div>

                              {!isFinished && !isDone && (
                                <TactileButton
                                  type="button"
                                  onClick={() =>
                                    void handleManualItemConfirm(it.id)
                                  }
                                  className={`shrink-0 rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition ${
                                    isSemGtin
                                      ? "bg-[#FEF3C7] text-[#92400E] border border-[#F59E0B]/40 hover:bg-[#FDE68A]"
                                      : "border border-[#E2E8F0] bg-[#F4F7F9] text-[#0B1C26] hover:bg-[#E6F4FD]"
                                  }`}
                                >
                                  {isSemGtin
                                    ? "Confirmar SEM GTIN"
                                    : "Conf. Manual (Etq. Rasgada)"}
                                </TactileButton>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {nfVols.map((v) => (
                      <span
                        key={v.id}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] ${
                          v.conferidoEntrada
                            ? "border-[#10B981]/40 bg-[#D1FAE5] text-[#065F46] font-semibold"
                            : "border-[#E2E8F0] bg-white text-[#64748B]"
                        }`}
                      >
                        <span>
                          {v.codigoBarras}
                          {v.conferidoEntrada
                            ? ` • ${v.conferidoEntradaCodigo}`
                            : ""}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <ConferenciaCargaSheet
          sessao={sessao}
          items={sessionCargaItems}
          currentUser={currentUser}
          reopening={reopening}
          onReopen={isFinished ? handleReopenSession : undefined}
          onRequestRemove={(item) => setItemPendingRemoval(item)}
        />

        {closingProgress && (
          <LaborIllusionProgress
            title="Fechando Conferência de Descarga"
            steps={CLOSE_STEPS}
            currentStepIndex={closeStepIdx}
          />
        )}

        {!isFinished && (
          <TactileButton
            type="button"
            disabled={closingProgress}
            onClick={() => void handleFinish()}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#0B1C26] text-sm font-bold text-white shadow hover:bg-[#132A38] disabled:opacity-60"
          >
            <Flag className="h-4 w-4 text-[#00B4D8]" />
            <span>Fechar Conferência da Carga</span>
          </TactileButton>
        )}
      </div>

      {divergenceModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1C26]/75 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-2xl border border-[#EF4444]/30 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FEE2E2] text-[#EF4444]">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[#0B1C26]">
                  Confirmar Falta / Divergência de Volumes
                </h3>
                <p className="text-xs text-[#64748B] mt-0.5">
                  As notas fiscais abaixo ainda possuem volumes pendentes. Ao
                  encerrar com falta, um alerta imediato será enviado ao painel
                  do ADM.
                </p>
              </div>
            </div>

            <div className="space-y-2 rounded-xl bg-[#FEE2E2] p-3 text-xs border border-[#EF4444]/30">
              {divergenceModal.missingNfs.map((nf) => (
                <div key={nf.id} className="flex items-center justify-between">
                  <span className="font-mono font-bold text-[#991B1B]">
                    NF {nf.numeroNf} —{" "}
                    {nf.emitenteNomeFantasia || nf.emitenteRazaoSocial}
                  </span>
                  <span className="font-bold text-[#EF4444]">
                    {nf.quantidadeVolumesConferidaEntrada}/
                    {nf.quantidadeVolumesEsperada} vols
                  </span>
                </div>
              ))}
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0B1C26] mb-1">
                Observação da Divergência (opcional)
              </label>
              <textarea
                rows={2}
                value={divergenceObs}
                onChange={(e) => setDivergenceObs(e.target.value)}
                placeholder="Ex.: Faltou 1 volume na doca, motorista assinou ressalva..."
                className="w-full rounded-xl border border-[#E2E8F0] p-2.5 text-xs outline-none focus:border-[#EF4444]"
              />
            </div>

            <label className="flex items-start gap-2.5 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] p-3 text-xs font-medium text-[#0B1C26] cursor-pointer">
              <input
                type="checkbox"
                checked={divergenceConfirmed}
                onChange={(e) => setDivergenceConfirmed(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#EF4444]"
              />
              <span>
                Confirmo explicitamente a falta dos volumes listados acima e
                autorizo o registro de status <strong>DIVERGENTE</strong>.
              </span>
            </label>

            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => setDivergenceModal(null)}
                className="rounded-xl border border-[#E2E8F0] px-4 py-2 text-xs font-semibold text-[#0B1C26] hover:bg-[#F4F7F9]"
              >
                Voltar e Continuar Bipando
              </button>
              <TactileButton
                type="button"
                disabled={!divergenceConfirmed}
                onClick={() => void confirmDivergenceClose()}
                className="rounded-xl bg-[#EF4444] px-4 py-2 text-xs font-bold text-white hover:bg-rose-600 disabled:opacity-50"
              >
                Confirmar Divergência e Fechar
              </TactileButton>
            </div>
          </div>
        </div>
      )}

      <AdminRemovalAuthModal
        item={itemPendingRemoval}
        currentUser={currentUser}
        onClose={() => setItemPendingRemoval(null)}
        onConfirm={async (removeParams) => {
          const r = await removeCargaItemWithAdm(removeParams);
          if (r.ok) {
            playSuccessBeep();
            setLastBanner((prev) => ({
              tone: "success",
              title: "Remoção Autorizada pelo ADM",
              detail: r.message || "Item removido da planilha com log.",
              key: (prev?.key ?? 0) + 1,
            }));
          } else {
            playErrorBuzz();
          }
          return r;
        }}
      />
    </AppShell>
  );
}
