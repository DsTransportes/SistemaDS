"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArchiveRestore,
  CheckCircle2,
  FileCode2,
  MapPin,
  Package,
  RefreshCw,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useWms } from "@/components/providers/WmsProvider";
import { NfStatusBadge } from "@/components/ui/StatusBadge";
import {
  LaborIllusionProgress,
  runLaborIllusionSequence,
} from "@/components/ux/LaborIllusionProgress";
import { TactileButton } from "@/components/ux/TactileButton";
import {
  AwaitingXmlChips,
  CteGroupHeader,
  MdfeGroupHeader,
  PdfFallbackBadge,
} from "@/components/wms/FiscalTreeBadges";
import { buildDocumentTreeGroups } from "@/lib/nfe/tree-linking";
import { formatDateTimeBR, formatPlate } from "@/lib/nfe-parser";

const XML_IMPORT_STEPS = [
  "Lendo arquivos XML (NF-e / CT-e / MDF-e) e PDFs...",
  "Validando chaves 44 dígitos (Módulo 11)...",
  "Vinculando árvore MDF-e ↔ CT-e ↔ NF-e & bipagens...",
  "Documentos e vínculos salvos no banco!",
];

export default function RecebimentoAdminPage() {
  const {
    state,
    saveAdminReceivingAndDeadline,
    retryPendingNfLookup,
    importXmlFiles,
  } = useWms();
  const xmlInputRef = useRef<HTMLInputElement | null>(null);
  const [importingXml, setImportingXml] = useState(false);
  const [importStepIdx, setImportStepIdx] = useState(0);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [collapsedTreeIds, setCollapsedTreeIds] = useState<
    Record<string, boolean>
  >({});

  const preRegisteredXmlNfs = useMemo(
    () =>
      state.notasFiscais.filter(
        (n) => n.ativo && n.status === "AGUARDANDO_INICIO"
      ),
    [state.notasFiscais]
  );

  const preRegisteredTree = useMemo(
    () =>
      buildDocumentTreeGroups({
        notasFiscais: preRegisteredXmlNfs,
        mdfeDocumentos: state.mdfeDocumentos,
        cteDocumentos: state.cteDocumentos,
        documentosVinculados: state.documentosVinculados,
      }),
    [
      preRegisteredXmlNfs,
      state.mdfeDocumentos,
      state.cteDocumentos,
      state.documentosVinculados,
    ]
  );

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

  const handleXmlUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (fileList.length === 0) return;

    setImportingXml(true);
    setImportErrors([]);
    setFeedback(null);
    try {
      await runLaborIllusionSequence(
        XML_IMPORT_STEPS.length,
        setImportStepIdx,
        110
      );
      const res = await importXmlFiles(fileList);
      setImportErrors(res.errors);
      if (res.ok) {
        const treeInfo =
          res.treeLinkedCount > 0
            ? `, ${res.treeLinkedCount} manifesto/CT-e(s) vinculado(s) em árvore`
            : "";
        const pdfInfo =
          res.pdfFallbackCount > 0
            ? ` (${res.pdfFallbackCount} via fallback PDF digital)`
            : "";
        setFeedback(
          `Importação concluída: ${res.createdCount} NF(s) pré-cadastrada(s), ${res.updatedAndCrossedCount} atualizada(s) (${res.crossedItemsTotal} cruzamento(s))${treeInfo}${pdfInfo}.`
        );
      } else if (res.errors.length === 0) {
        setImportErrors([
          "Nenhum arquivo XML ou PDF fiscal válido foi processado.",
        ]);
      }
    } finally {
      setImportingXml(false);
    }
  };

  return (
    <AppShell
      requiredArea="ADMIN"
      requiredPermission="recebimentoPrazos"
      title="Recebimento Administrativo & Armazenagem"
      subtitle="Importação unificada (.xml e .pdf digital) de MDF-e, CT-e e NF-e, Rua/Box e Prazo"
    >
      <div className="space-y-4">
        {importingXml && (
          <LaborIllusionProgress
            title="Processando Documentos Fiscais (XML / PDF)"
            steps={XML_IMPORT_STEPS}
            currentStepIndex={importStepIdx}
          />
        )}

        {feedback && (
          <div className="flex items-center gap-2 rounded-xl border border-[#10B981]/40 bg-[#D1FAE5] px-4 py-3 text-xs font-semibold text-[#065F46]">
            <CheckCircle2 className="h-4 w-4 text-[#10B981]" />
            <span>{feedback}</span>
          </div>
        )}

        {importErrors.length > 0 && (
          <div className="rounded-xl border border-[#EF4444]/40 bg-[#FEE2E2] px-4 py-3 text-xs text-[#991B1B] space-y-1">
            {importErrors.map((err, i) => (
              <p key={i} className="font-semibold">
                • {err}
              </p>
            ))}
          </div>
        )}

        {/* Bloco Importador XML + Fallback PDF Unificado */}
        <div className="rounded-2xl border border-[#0095EB]/30 bg-white p-5 shadow-2xs flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <FileCode2 className="h-5 w-5 text-[#0095EB]" />
              <h2 className="text-sm font-bold text-[#0B1C26]">
                Importação Unificada (XML Prioritário + PDF Digital Fallback)
              </h2>
            </div>
            <p className="text-xs text-[#64748B]">
              Envie múltiplos arquivos{" "}
              <code className="font-mono">.xml</code> (NF-e 55, CT-e 57, MDF-e 58)
              ou <code className="font-mono">.pdf</code> (DANFE / DACTE digital)
              de uma só vez. O sistema vincula automaticamente a árvore da viagem.
            </p>
          </div>

          <div>
            <input
              ref={xmlInputRef}
              type="file"
              accept=".xml,.pdf,text/xml,application/xml,application/pdf"
              multiple
              className="hidden"
              onChange={(e) => void handleXmlUpload(e)}
            />
            <TactileButton
              type="button"
              disabled={importingXml}
              onClick={() => xmlInputRef.current?.click()}
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#0095EB] px-4 text-xs font-bold text-white shadow hover:bg-[#007AC2] disabled:opacity-50"
            >
              <FileCode2 className="h-4 w-4" />
              <span>Importar XML / PDF Fiscal (.xml / .pdf)</span>
            </TactileButton>
          </div>
        </div>

        {(preRegisteredXmlNfs.length > 0 ||
          preRegisteredTree.mdfeGroups.length > 0 ||
          preRegisteredTree.standaloneCtes.length > 0) && (
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs space-y-3">
            <div className="flex items-center gap-2">
              <Package className="h-4 w-4 text-[#0095EB]" />
              <h3 className="text-sm font-bold text-[#0B1C26]">
                Documentos Pré-Cadastrados & Árvore de Viagem — Aguardando Galpão (
                {preRegisteredXmlNfs.length} NF(s))
              </h3>
            </div>

            {preRegisteredTree.mdfeGroups.map((group) => {
              const isExp = collapsedTreeIds[`mdfe-${group.mdfe.id}`] !== true;
              return (
                <div
                  key={group.mdfe.id}
                  className="rounded-xl border border-[#0B1C26]/20 bg-[#F4F7F9]/60 p-3 space-y-2.5"
                >
                  <MdfeGroupHeader
                    group={group}
                    isExpanded={isExp}
                    onToggle={() =>
                      setCollapsedTreeIds((prev) => ({
                        ...prev,
                        [`mdfe-${group.mdfe.id}`]: isExp,
                      }))
                    }
                  />
                  {isExp && (
                    <div className="pl-2 sm:pl-4 space-y-2.5">
                      {group.ctes.map((branch) => {
                        const cteExp =
                          collapsedTreeIds[`cte-${branch.cte.id}`] !== true;
                        return (
                          <div key={branch.cte.id} className="space-y-2">
                            <CteGroupHeader
                              branch={branch}
                              isExpanded={cteExp}
                              onToggle={() =>
                                setCollapsedTreeIds((prev) => ({
                                  ...prev,
                                  [`cte-${branch.cte.id}`]: cteExp,
                                }))
                              }
                            />
                            {cteExp && (
                              <div className="pl-2 sm:pl-4 space-y-2">
                                <div className="grid gap-2 sm:grid-cols-2">
                                  {branch.notasFiscais.map((nf) => {
                                    const itemsCount = state.nfItens.filter(
                                      (i) => i.nfId === nf.id && i.ativo
                                    ).length;
                                    return (
                                      <div
                                        key={nf.id}
                                        className="rounded-xl border border-[#E2E8F0] bg-white p-3 text-xs space-y-1"
                                      >
                                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                                          <span className="font-mono font-bold text-[#0B1C26]">
                                            NF {nf.numeroNf}
                                          </span>
                                          <div className="flex flex-wrap items-center gap-1">
                                            {nf.origemDados === "PDF_FALLBACK" ? (
                                              <PdfFallbackBadge compact />
                                            ) : (
                                              <span className="rounded bg-[#D1FAE5] px-2 py-0.5 text-[10px] font-bold text-[#065F46]">
                                                XML • {itemsCount} item(ns)
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                        <p className="text-[#0B1C26] font-medium">
                                          {nf.emitenteNomeFantasia ||
                                            nf.emitenteRazaoSocial}{" "}
                                          → {nf.destinatarioCidade}/
                                          {nf.destinatarioUf}
                                        </p>
                                      </div>
                                    );
                                  })}
                                </div>
                                <AwaitingXmlChips
                                  chaves={branch.aguardandoXmlChaves}
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                      <AwaitingXmlChips chaves={group.aguardandoXmlChaves} />
                    </div>
                  )}
                </div>
              );
            })}

            {preRegisteredTree.standaloneCtes.map((branch) => {
              const cteExp = collapsedTreeIds[`cte-${branch.cte.id}`] !== true;
              return (
                <div
                  key={branch.cte.id}
                  className="rounded-xl border border-[#7C3AED]/25 bg-[#F4F7F9]/50 p-3 space-y-2"
                >
                  <CteGroupHeader
                    branch={branch}
                    isExpanded={cteExp}
                    onToggle={() =>
                      setCollapsedTreeIds((prev) => ({
                        ...prev,
                        [`cte-${branch.cte.id}`]: cteExp,
                      }))
                    }
                  />
                  {cteExp && (
                    <div className="pl-2 sm:pl-4 space-y-2">
                      <div className="grid gap-2 sm:grid-cols-2">
                        {branch.notasFiscais.map((nf) => {
                          const itemsCount = state.nfItens.filter(
                            (i) => i.nfId === nf.id && i.ativo
                          ).length;
                          return (
                            <div
                              key={nf.id}
                              className="rounded-xl border border-[#E2E8F0] bg-white p-3 text-xs space-y-1"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <span className="font-mono font-bold text-[#0B1C26]">
                                  NF {nf.numeroNf}
                                </span>
                                {nf.origemDados === "PDF_FALLBACK" ? (
                                  <PdfFallbackBadge compact />
                                ) : (
                                  <span className="rounded bg-[#D1FAE5] px-2 py-0.5 text-[10px] font-bold text-[#065F46]">
                                    XML • {itemsCount} item(ns)
                                  </span>
                                )}
                              </div>
                              <p className="text-[#0B1C26] font-medium">
                                {nf.emitenteNomeFantasia ||
                                  nf.emitenteRazaoSocial}{" "}
                                → {nf.destinatarioCidade}/{nf.destinatarioUf}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                      <AwaitingXmlChips chaves={branch.aguardandoXmlChaves} />
                    </div>
                  )}
                </div>
              );
            })}

            {preRegisteredTree.standaloneNfs.length > 0 && (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {preRegisteredTree.standaloneNfs.map((nf) => {
                  const itemsCount = state.nfItens.filter(
                    (i) => i.nfId === nf.id && i.ativo
                  ).length;
                  return (
                    <div
                      key={nf.id}
                      className="rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] p-3 text-xs space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-bold text-[#0B1C26]">
                          NF {nf.numeroNf}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {nf.origemDados === "PDF_FALLBACK" ? (
                            <PdfFallbackBadge />
                          ) : (
                            <span className="rounded bg-[#D1FAE5] px-2 py-0.5 text-[10px] font-bold text-[#065F46]">
                              XML • {itemsCount} item(ns)
                            </span>
                          )}
                          {nf.dsTransportesConstaNaNota !== null &&
                            nf.dsTransportesConstaNaNota !== undefined && (
                              <span
                                className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                                  nf.dsTransportesConstaNaNota
                                    ? "bg-[#E6F4FD] text-[#007AC2]"
                                    : "bg-[#FEF3C7] text-[#92400E]"
                                }`}
                              >
                                {nf.dsTransportesConstaNaNota
                                  ? "Transp. DS OK"
                                  : "Outra Transp."}
                              </span>
                            )}
                        </div>
                      </div>
                      <p className="text-[#0B1C26] font-medium">
                        {nf.emitenteNomeFantasia || nf.emitenteRazaoSocial} →{" "}
                        {nf.destinatarioCidade}/{nf.destinatarioUf}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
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
                          {nf.origemDados === "PDF_FALLBACK" && (
                            <PdfFallbackBadge />
                          )}
                          {(nf.origemDados === "PENDENTE_CONSULTA" ||
                            nf.origemDados === "PENDENTE_XML" ||
                            nf.statusConsulta === "PENDENTE_XML") && (
                            <>
                              <span className="rounded-md bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-bold text-[#92400E]">
                                PENDENTE_XML
                              </span>
                              <TactileButton
                                type="button"
                                onClick={async () => {
                                  const r = await retryPendingNfLookup(nf.id);
                                  if (r.ok) {
                                    setFeedback(
                                      `NF ${nf.numeroNf} atualizada pela reconsulta.`
                                    );
                                  }
                                }}
                                className="inline-flex items-center gap-1 rounded-md bg-[#E6F4FD] px-2 py-0.5 text-[11px] font-semibold text-[#007AC2]"
                              >
                                <RefreshCw className="h-3 w-3" />
                                <span>Reconsultar Dados NF-e</span>
                              </TactileButton>
                            </>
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
