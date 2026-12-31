"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  Barcode,
  Box,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  MapPin,
  Package,
  Pencil,
  Send,
  Truck,
  UserCheck,
  X,
} from "lucide-react";
import { NfStatusBadge, PrazoBadge } from "@/components/ui/StatusBadge";
import { TactileButton, triggerHapticTap } from "@/components/ux/TactileButton";
import {
  formatShortDocNumber,
  PdfFallbackBadge,
} from "@/components/wms/FiscalTreeBadges";
import {
  computePrazoInfo,
  formatDateBR,
  formatDateTimeBR,
  formatPlate,
  getDocumentoFiscalInfo,
} from "@/lib/nfe-parser";
import { matchesPostelSearch } from "@/lib/postel";
import type {
  Bipagem,
  CteDocumento,
  MdfeDocumento,
  NfItem,
  NotaFiscal,
  RegistroEnviado,
  SessaoConferencia,
  Usuario,
  VolumeNF,
} from "@/types/wms";

export function buildVolumeSearchText(
  volume: VolumeNF,
  totalVolumesExpected: number
): string {
  const seq2 = String(volume.numeroSequencial).padStart(2, "0");
  const tot2 = String(totalVolumesExpected).padStart(2, "0");
  return [
    volume.codigoBarras,
    volume.descricaoEtiqueta || "",
    `Volume ${seq2}/${tot2}`,
    `${volume.numeroSequencial}/${totalVolumesExpected}`,
    String(volume.numeroSequencial),
  ].join(" ");
}

interface NfDetailsDrawerProps {
  nf: NotaFiscal | null;
  volumes: VolumeNF[];
  nfItens?: NfItem[];
  cteDoc?: CteDocumento | null;
  mdfeDoc?: MdfeDocumento | null;
  entradaSessao?: SessaoConferencia | null;
  saidaSessao?: SessaoConferencia | null;
  bipagens?: Bipagem[];
  registroEnviado?: RegistroEnviado | null;
  usuarios?: Usuario[];
  searchQuery?: string;
  canEditDeadlineOrBox: boolean;
  onClose: () => void;
  onEditDeadlineOrBox: (nf: NotaFiscal) => void;
}

export function NfDetailsDrawer({
  nf,
  volumes,
  nfItens = [],
  cteDoc,
  mdfeDoc,
  entradaSessao,
  saidaSessao,
  bipagens = [],
  registroEnviado,
  usuarios = [],
  searchQuery = "",
  canEditDeadlineOrBox,
  onClose,
  onEditDeadlineOrBox,
}: NfDetailsDrawerProps) {
  const [copiedKeyId, setCopiedKeyId] = useState<string | null>(null);
  const firstMatchRef = useRef<HTMLDivElement | null>(null);
  const copiedKey = Boolean(nf && copiedKeyId === nf.id);

  useEffect(() => {
    if (!nf) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [nf, onClose]);

  useEffect(() => {
    if (!nf || !searchQuery.trim()) return;
    const t = window.setTimeout(() => {
      firstMatchRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }, 220);
    return () => window.clearTimeout(t);
  }, [nf, searchQuery]);

  const sortedVolumes = useMemo(() => {
    return [...volumes].sort((a, b) => a.numeroSequencial - b.numeroSequencial);
  }, [volumes]);

  const divergenceAuthorLabel = useMemo(() => {
    if (!nf) return "Conferente no galpão";
    const divUserId = entradaSessao?.divergenciaConfirmadaPor;
    if (divUserId) {
      const found = usuarios.find((u) => u.id === divUserId);
      if (found) return `${found.nome} (${found.codigoPessoal})`;
    }
    if (entradaSessao?.conferentePrincipalNome) {
      return `${entradaSessao.conferentePrincipalNome} (${entradaSessao.conferentePrincipalCodigo})`;
    }
    return nf.conferenteEntradaResumo || "Conferente no galpão";
  }, [nf, entradaSessao, usuarios]);

  const prazo = useMemo(
    () => (nf ? computePrazoInfo(nf.dataLimiteEntrega) : null),
    [nf]
  );

  const summary = useMemo(() => {
    if (!nf) {
      return {
        inWarehouse: 0,
        shipped: 0,
        missing: 0,
        expected: 0,
      };
    }
    const expected = nf.quantidadeVolumesEsperada;
    const shipped = sortedVolumes.filter((v) => v.conferidoSaida).length;
    const inWarehouse = sortedVolumes.filter(
      (v) => v.conferidoEntrada && !v.conferidoSaida
    ).length;
    const missingFromVolumes = sortedVolumes.filter(
      (v) => !v.conferidoEntrada && !v.conferidoSaida
    ).length;
    const missing =
      nf.status === "DIVERGENTE"
        ? Math.max(missingFromVolumes, expected - nf.quantidadeVolumesConferidaEntrada)
        : 0;
    return {
      inWarehouse,
      shipped,
      missing,
      expected,
    };
  }, [nf, sortedVolumes]);

  const handleCopyKey = async () => {
    if (!nf) return;
    const currentId = nf.id;
    triggerHapticTap(12);
    try {
      await navigator.clipboard.writeText(nf.chaveAcesso);
      setCopiedKeyId(currentId);
      window.setTimeout(() => {
        setCopiedKeyId((prev) => (prev === currentId ? null : prev));
      }, 2000);
    } catch {
      // Fallback silencioso se clipboard API não estiver disponível
    }
  };

  const firstMatchedVolumeId = useMemo(() => {
    if (!nf || !searchQuery.trim()) return null;
    const match = sortedVolumes.find((vol) =>
      matchesPostelSearch(
        buildVolumeSearchText(vol, nf.quantidadeVolumesEsperada),
        searchQuery
      )
    );
    return match?.id ?? null;
  }, [nf, sortedVolumes, searchQuery]);

  return (
    <AnimatePresence>
      {nf && prazo && (
        <motion.div
          key="nf-details-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex justify-end bg-[#0B1C26]/70 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="nf-details-title"
        >
          <motion.div
            key={nf.id}
            initial={{ x: "100%", opacity: 0.9 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: "100%", opacity: 0.9 }}
            transition={{ type: "spring", stiffness: 360, damping: 34 }}
            drag="x"
            dragDirectionLock
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={{ left: 0, right: 0.35 }}
            onDragEnd={(_, info) => {
              if (info.offset.x > 110 || info.velocity.x > 500) {
                onClose();
              }
            }}
            onClick={(e) => e.stopPropagation()}
            className="relative flex h-full w-full max-w-2xl flex-col bg-[#F4F7F9] shadow-2xl border-l border-[#E2E8F0]"
          >
            {/* Cabeçalho fixo do Drawer */}
            <header className="border-b border-[#E2E8F0] bg-[#0B1C26] px-5 py-4 text-white">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {getDocumentoFiscalInfo(nf.chaveAcesso).tipo === "CTE" && (
                      <span className="rounded bg-[#7C3AED] px-2 py-0.5 font-mono text-[11px] font-extrabold text-white">
                        CT-e
                      </span>
                    )}
                    <span
                      id="nf-details-title"
                      className="font-mono text-lg font-black text-white"
                    >
                      {getDocumentoFiscalInfo(nf.chaveAcesso).tipo === "CTE"
                        ? `CT-e ${nf.numeroNf}`
                        : `NF ${nf.numeroNf}`}
                    </span>
                    <span className="rounded bg-[#132A38] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#00B4D8]">
                      Série {nf.serie}
                    </span>
                    <NfStatusBadge status={nf.status} />
                    <PrazoBadge cor={prazo.cor} label={prazo.label} />
                    {nf.origemDados === "PDF_FALLBACK" && (
                      <PdfFallbackBadge compact />
                    )}
                    {cteDoc && (
                      <span className="rounded bg-[#7C3AED] px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                        CT-e {formatShortDocNumber(cteDoc.numero)}
                      </span>
                    )}
                    {mdfeDoc && (
                      <span className="rounded bg-[#0095EB] px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                        MDF-e {formatShortDocNumber(mdfeDoc.numero)}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <code className="break-all rounded-lg bg-[#132A38] px-2.5 py-1 font-mono text-[11px] text-[#E6F4FD] border border-white/10">
                      {nf.chaveAcesso}
                    </code>
                    <TactileButton
                      type="button"
                      onClick={() => void handleCopyKey()}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#0095EB]/40 bg-[#132A38] px-2.5 py-1 text-[11px] font-semibold text-[#00B4D8] hover:bg-[#0095EB] hover:text-white transition"
                    >
                      {copiedKey ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#10B981]" />
                          <span>Copiada!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copiar chave</span>
                        </>
                      )}
                    </TactileButton>
                  </div>
                </div>

                <TactileButton
                  type="button"
                  onClick={onClose}
                  aria-label="Fechar painel"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-[#132A38] text-slate-200 hover:bg-white/15"
                >
                  <X className="h-4 w-4" />
                </TactileButton>
              </div>
            </header>

            {/* Conteúdo rolável */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {/* Resumo Numérico + Divergência */}
              <div
                className={`rounded-2xl border p-4 shadow-2xs ${
                  nf.status === "DIVERGENTE" || summary.missing > 0
                    ? "border-[#EF4444]/50 bg-[#FEE2E2]/70"
                    : "border-[#E2E8F0] bg-white"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Package
                      className={`h-5 w-5 ${
                        nf.status === "DIVERGENTE" || summary.missing > 0
                          ? "text-[#EF4444]"
                          : "text-[#0095EB]"
                      }`}
                    />
                    <span className="text-sm font-extrabold text-[#0B1C26]">
                      {summary.inWarehouse}/{summary.expected} volume(s) no
                      galpão
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                    {summary.inWarehouse > 0 && (
                      <span className="rounded-full bg-[#D1FAE5] px-2.5 py-0.5 text-[#065F46]">
                        {summary.inWarehouse} armazenado(s)
                      </span>
                    )}
                    {summary.shipped > 0 && (
                      <span className="rounded-full bg-[#E6F4FD] px-2.5 py-0.5 text-[#007AC2] border border-[#0095EB]/30">
                        {summary.shipped} já saiu/saíram
                      </span>
                    )}
                    {summary.missing > 0 && (
                      <span className="rounded-full bg-[#EF4444] px-2.5 py-0.5 text-white">
                        {summary.missing} faltante(s)
                      </span>
                    )}
                  </div>
                </div>

                {(nf.status === "DIVERGENTE" || summary.missing > 0) && (
                  <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-[#EF4444]/35 bg-white/90 p-3 text-xs text-[#991B1B]">
                    <AlertTriangle className="h-4 w-4 text-[#EF4444] shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <p className="font-bold">
                        Divergência confirmada na entrada ({summary.missing}{" "}
                        volume(s) faltante(s))
                      </p>
                      <p>
                        Confirmado por <strong>{divergenceAuthorLabel}</strong>
                        {(entradaSessao?.divergenciaConfirmadaEm ||
                          nf.atualizadoEm) &&
                          ` em ${formatDateTimeBR(
                            entradaSessao?.divergenciaConfirmadaEm ||
                              nf.atualizadoEm
                          )}`}
                        .
                      </p>
                      {(nf.divergenciaObservacao ||
                        entradaSessao?.observacoesDivergencia) && (
                        <p className="italic text-[#7F1D1D]">
                          &quot;
                          {nf.divergenciaObservacao ||
                            entradaSessao?.observacoesDivergencia}
                          &quot;
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Cards de Emitente, Destinatário e Localização/Entrada */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#007AC2]">
                    <Building2 className="h-3.5 w-3.5" />
                    <span>Emitente</span>
                  </div>
                  <p className="text-xs font-bold text-[#0B1C26]">
                    {nf.emitenteRazaoSocial}
                  </p>
                  {nf.emitenteNomeFantasia && (
                    <p className="text-xs text-[#64748B]">
                      Fantasia: <strong>{nf.emitenteNomeFantasia}</strong>
                    </p>
                  )}
                  <p className="font-mono text-xs text-[#64748B]">
                    CNPJ: {nf.emitenteCnpj}
                  </p>
                </div>

                <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#007AC2]">
                    <MapPin className="h-3.5 w-3.5" />
                    <span>Destinatário</span>
                  </div>
                  <p className="text-xs font-bold text-[#0B1C26]">
                    {nf.destinatarioNome}
                  </p>
                  <p className="font-mono text-xs text-[#64748B]">
                    Doc.: {nf.destinatarioDocumento}
                  </p>
                  <p className="text-xs font-bold text-[#007AC2]">
                    {nf.destinatarioCidade}/{nf.destinatarioUf}
                  </p>
                </div>
              </div>

              {/* Localização e Dados da Entrada / Saída */}
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs grid gap-3 sm:grid-cols-2 text-xs">
                <div className="space-y-1">
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                    <Box className="h-3.5 w-3.5 text-[#0095EB]" />
                    Localização & Prazo no Galpão
                  </span>
                  <p className="text-[#0B1C26]">
                    Box / Rua:{" "}
                    <strong>
                      {nf.localizacaoArmazem || "Sem alocação definida"}
                    </strong>
                  </p>
                  <p className="text-[#0B1C26]">
                    Prazo limite:{" "}
                    <strong>{formatDateBR(nf.dataLimiteEntrega)}</strong>
                  </p>
                  {nf.recebidoAdmPor && (
                    <p className="text-[11px] text-[#64748B]">
                      Receb. ADM: {nf.recebidoAdmPor} •{" "}
                      {formatDateTimeBR(nf.recebidoAdmEm)}
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                    <Truck className="h-3.5 w-3.5 text-[#00B4D8]" />
                    Chegada / Conferência de Entrada
                  </span>
                  <p className="text-[#0B1C26]">
                    Motorista:{" "}
                    <strong>
                      {entradaSessao?.motoristaNome ||
                        nf.motoristaEntrada ||
                        "—"}
                    </strong>{" "}
                    • Placa:{" "}
                    <strong className="font-mono">
                      {formatPlate(
                        entradaSessao?.placaVeiculo || nf.placaEntrada || ""
                      ) || "—"}
                    </strong>
                  </p>
                  <p className="text-[#0B1C26]">
                    Conferente:{" "}
                    <strong>
                      {entradaSessao
                        ? `${entradaSessao.conferentePrincipalNome} (${entradaSessao.conferentePrincipalCodigo})`
                        : nf.conferenteEntradaResumo || "—"}
                    </strong>
                  </p>
                  <p className="text-[11px] text-[#64748B]">
                    Início descarga:{" "}
                    {formatDateTimeBR(
                      entradaSessao?.dataHoraInicio || nf.criadoEm
                    )}
                  </p>
                </div>
              </div>

              {/* Lista Detalhada de Volumes / Produtos */}
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#0B1C26]">
                    Volumes / Produtos Registrados ({sortedVolumes.length})
                  </h3>
                  {searchQuery.trim() && (
                    <span className="text-[11px] text-[#007AC2] font-semibold">
                      Filtro ativo: &quot;{searchQuery}&quot;
                    </span>
                  )}
                </div>

                {sortedVolumes.length === 0 ? (
                  <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 text-center text-xs text-[#64748B]">
                    Nenhum volume individual registrado para esta NF até o
                    momento.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {sortedVolumes.map((vol) => {
                      const seqStr = `Volume ${String(
                        vol.numeroSequencial
                      ).padStart(2, "0")}/${String(
                        nf.quantidadeVolumesEsperada
                      ).padStart(2, "0")}`;

                      const isSearchMatch =
                        Boolean(searchQuery.trim()) &&
                        matchesPostelSearch(
                          buildVolumeSearchText(
                            vol,
                            nf.quantidadeVolumesEsperada
                          ),
                          searchQuery
                        );

                      const attachMatchRef = vol.id === firstMatchedVolumeId;

                      const bipEntrada = bipagens.find(
                        (b) =>
                          b.volumeId === vol.id &&
                          b.tipoOperacao === "ENTRADA" &&
                          !b.estornado
                      );
                      const bipSaida = bipagens.find(
                        (b) =>
                          b.volumeId === vol.id &&
                          b.tipoOperacao === "SAIDA" &&
                          !b.estornado
                      );

                      const isShipped = vol.conferidoSaida;
                      const isMissingDivergent =
                        !isShipped &&
                        !vol.conferidoEntrada &&
                        (nf.status === "DIVERGENTE" ||
                          entradaSessao?.status ===
                            "FINALIZADA_COM_DIVERGENCIA");
                      const isInWarehouse =
                        !isShipped && vol.conferidoEntrada;

                      const outDriver =
                        saidaSessao?.motoristaNome ||
                        registroEnviado?.motoristaSaida ||
                        "Não informado";
                      const outPlate = formatPlate(
                        saidaSessao?.placaVeiculo ||
                          registroEnviado?.placaSaida ||
                          ""
                      );
                      const outTime =
                        vol.conferidoSaidaEm ||
                        bipSaida?.bipadoEm ||
                        registroEnviado?.dataSaida;
                      const outConferente =
                        vol.conferidoSaidaPorNome && vol.conferidoSaidaCodigo
                          ? `${vol.conferidoSaidaPorNome} (${vol.conferidoSaidaCodigo})`
                          : bipSaida
                          ? `${bipSaida.conferenteNome} (${bipSaida.conferenteCodigo})`
                          : registroEnviado?.conferenteSaidaSnapshot ||
                            (vol.conferidoSaidaPorNome ||
                              vol.conferidoSaidaCodigo ||
                              "—");

                      const inTime =
                        vol.conferidoEntradaEm || bipEntrada?.bipadoEm;
                      const inConferente =
                        vol.conferidoEntradaPorNome &&
                        vol.conferidoEntradaCodigo
                          ? `${vol.conferidoEntradaPorNome} (${vol.conferidoEntradaCodigo})`
                          : bipEntrada
                          ? `${bipEntrada.conferenteNome} (${bipEntrada.conferenteCodigo})`
                          : nf.conferenteEntradaResumo ||
                            vol.conferidoEntradaPorNome ||
                            vol.conferidoEntradaCodigo ||
                            "—";

                      return (
                        <div
                          key={vol.id}
                          ref={attachMatchRef ? firstMatchRef : undefined}
                          className={`rounded-2xl border p-3.5 shadow-2xs transition ${
                            isSearchMatch
                              ? "border-[#0095EB] bg-[#E6F4FD]/60 ring-2 ring-[#0095EB]/30"
                              : isMissingDivergent
                              ? "border-[#EF4444]/45 bg-[#FEE2E2]/55"
                              : isShipped
                              ? "border-[#0095EB]/35 bg-[#E6F4FD]/30"
                              : "border-[#E2E8F0] bg-white"
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-xs font-extrabold text-[#0B1C26]">
                                  {seqStr}
                                </span>
                                {isSearchMatch && (
                                  <span className="rounded-full bg-[#0095EB] px-2 py-0.5 text-[10px] font-bold text-white">
                                    Encontrado na busca
                                  </span>
                                )}
                              </div>

                              <p className="text-xs font-semibold text-[#0B1C26]">
                                {vol.descricaoEtiqueta ||
                                  `Volume ${seqStr} — NF ${nf.numeroNf}`}
                              </p>

                              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#64748B]">
                                <span className="inline-flex items-center gap-1 rounded bg-[#F4F7F9] px-2 py-0.5 font-mono font-semibold text-[#0B1C26] border border-[#E2E8F0]">
                                  <Barcode className="h-3 w-3 text-[#0095EB]" />
                                  {vol.codigoBarras}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Box className="h-3 w-3 text-[#64748B]" />
                                  {isShipped
                                    ? `Saiu do galpão${
                                        nf.localizacaoArmazem
                                          ? ` (Box origem: ${nf.localizacaoArmazem})`
                                          : ""
                                      }`
                                    : isMissingDivergent
                                    ? "Não localizado na entrada"
                                    : nf.localizacaoArmazem
                                    ? `Box/Rua: ${nf.localizacaoArmazem}`
                                    : nf.status === "CONFERIDA"
                                    ? "Conferido (aguardando alocação ADM)"
                                    : "Em conferência"}
                                </span>
                              </div>
                            </div>

                            {/* Badge de Status Individual do Volume */}
                            {isShipped ? (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#0095EB]/35 bg-[#E6F4FD] px-2.5 py-1 text-[11px] font-bold text-[#007AC2]">
                                <Send className="h-3 w-3" />
                                Saiu do galpão
                              </span>
                            ) : isMissingDivergent ? (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#EF4444]/40 bg-[#FEE2E2] px-2.5 py-1 text-[11px] font-bold text-[#991B1B]">
                                <AlertTriangle className="h-3 w-3 text-[#EF4444]" />
                                Faltante / Divergente
                              </span>
                            ) : isInWarehouse ? (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#10B981]/35 bg-[#D1FAE5] px-2.5 py-1 text-[11px] font-bold text-[#065F46]">
                                <CheckCircle2 className="h-3 w-3 text-[#10B981]" />
                                No Galpão
                              </span>
                            ) : (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-300 bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-[#64748B]">
                                <Clock className="h-3 w-3" />
                                Pendente de bipagem
                              </span>
                            )}
                          </div>

                          {/* Detalhes de Rastreabilidade por Estado */}
                          <div className="mt-2.5 border-t border-slate-200/70 pt-2.5 text-[11px]">
                            {isShipped && (
                              <div className="space-y-1 rounded-xl bg-white/90 p-2.5 border border-[#0095EB]/25">
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#0B1C26]">
                                  <span className="inline-flex items-center gap-1 font-semibold text-[#007AC2]">
                                    <CalendarClock className="h-3.5 w-3.5" />
                                    Saída em: {formatDateTimeBR(outTime)}
                                  </span>
                                  <span className="inline-flex items-center gap-1">
                                    <Truck className="h-3.5 w-3.5 text-[#0095EB]" />
                                    Motorista: <strong>{outDriver}</strong>
                                    {outPlate && (
                                      <span className="font-mono font-bold">
                                        ({outPlate})
                                      </span>
                                    )}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[#64748B]">
                                  <span className="inline-flex items-center gap-1">
                                    <UserCheck className="h-3.5 w-3.5 text-[#0095EB]" />
                                    Conferente de saída:{" "}
                                    <strong className="text-[#0B1C26]">
                                      {outConferente}
                                    </strong>
                                  </span>
                                  {inTime && (
                                    <span>
                                      Entrada: {formatDateTimeBR(inTime)} (
                                      {inConferente})
                                    </span>
                                  )}
                                </div>
                              </div>
                            )}

                            {isInWarehouse && (
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[#065F46]">
                                <span className="inline-flex items-center gap-1">
                                  <UserCheck className="h-3.5 w-3.5 text-[#10B981]" />
                                  Bipado na entrada por{" "}
                                  <strong>{inConferente}</strong>
                                </span>
                                <span className="inline-flex items-center gap-1 font-mono text-[#64748B]">
                                  <Clock className="h-3 w-3" />
                                  {formatDateTimeBR(inTime)}
                                </span>
                              </div>
                            )}

                            {isMissingDivergent && (
                              <div className="space-y-0.5 text-[#991B1B]">
                                <p className="font-semibold">
                                  Volume confirmado como faltante na conferência
                                  de entrada (não localizado na descarga).
                                </p>
                                <p>
                                  Autor da confirmação:{" "}
                                  <strong>{divergenceAuthorLabel}</strong> •{" "}
                                  {formatDateTimeBR(
                                    entradaSessao?.divergenciaConfirmadaEm ||
                                      nf.atualizadoEm
                                  )}
                                </p>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {nfItens.length > 0 && (
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[#0B1C26]">
                      Produtos da NF — XML / API ({nfItens.length} item(ns))
                    </h4>
                  </div>
                  <div className="rounded-xl border border-[#E2E8F0] bg-white divide-y divide-slate-100">
                    {nfItens.map((it) => (
                      <div
                        key={it.id}
                        className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="space-y-0.5">
                          <p className="font-bold text-[#0B1C26]">{it.xProd}</p>
                          <p className="font-mono text-[11px] text-[#64748B]">
                            Cód: {it.cProd} • EAN: {it.cEan} •{" "}
                            {it.qConferida}/{it.qCom} {it.uCom}
                            {it.confirmadoManual ? " • Confirmação manual" : ""}
                          </p>
                        </div>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                            it.status === "CONFERIDO"
                              ? "bg-[#D1FAE5] text-[#065F46]"
                              : it.status === "DIVERGENTE"
                              ? "bg-[#FEE2E2] text-[#991B1B]"
                              : "bg-slate-100 text-[#64748B]"
                          }`}
                        >
                          {it.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>

            {/* Rodapé fixo de ações rápidas */}
            <footer className="border-t border-[#E2E8F0] bg-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-[#64748B] hidden sm:inline">
                Pressione <kbd className="rounded border px-1.5 py-0.5 font-mono text-[10px]">Esc</kbd> ou deslize para a direita para fechar
              </span>
              <div className="flex flex-wrap items-center gap-2 ml-auto">
                {canEditDeadlineOrBox && nf.status !== "ENVIADA" && (
                  <TactileButton
                    type="button"
                    onClick={() => onEditDeadlineOrBox(nf)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#0095EB]/40 bg-[#E6F4FD] px-3.5 py-2 text-xs font-bold text-[#007AC2] hover:bg-[#0095EB] hover:text-white transition"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Alterar Prazo / Box</span>
                  </TactileButton>
                )}
                <TactileButton
                  type="button"
                  onClick={onClose}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B1C26] px-4 py-2 text-xs font-bold text-white hover:bg-[#132A38]"
                >
                  <span>Fechar</span>
                </TactileButton>
              </div>
            </footer>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
