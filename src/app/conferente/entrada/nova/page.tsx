"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileCode2,
  Lock,
  MapPin,
  Package,
  Play,
  Trash2,
  UserPlus,
  WifiOff,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import {
  useWms,
  type AuxiliaryCandidate,
} from "@/components/providers/WmsProvider";
import {
  BarcodeCameraScanner,
  type SimulatedBarcodeOption,
} from "@/components/scanner/BarcodeCameraScanner";
import {
  LaborIllusionProgress,
  runLaborIllusionSequence,
} from "@/components/ux/LaborIllusionProgress";
import { ShakeFeedback, TactileButton } from "@/components/ux/TactileButton";
import {
  AwaitingXmlChips,
  CteGroupHeader,
  MdfeGroupHeader,
  PdfFallbackBadge,
} from "@/components/wms/FiscalTreeBadges";
import { playErrorBuzz, playSuccessBeep } from "@/lib/audio";
import { parseNFeXml } from "@/lib/nfe/nf-data-provider";
import { buildDocumentTreeGroups } from "@/lib/nfe/tree-linking";
import {
  buildValidNfeKey,
  extractClean44KeyPostel,
  getDocumentoFiscalInfo,
} from "@/lib/nfe-parser";
import {
  normalizeDriverNamePostel,
  normalizePlatePostel,
} from "@/lib/postel";
import { aberturaSessaoSchema } from "@/lib/security/validation";
import { formatQtyCount } from "@/lib/wms-progress";
import type { MetodoLeitura, NFeParsedData } from "@/types/wms";

const DRAFT_KEY = "ds-transportes-wms:entry-draft:v1";

const NFE_READ_STEPS = [
  "Lendo chave de 44 dígitos...",
  "Validando dígito verificador (Módulo 11)...",
  "Extraindo emitente, destinatário e volumes...",
  "Pronto!",
];

export default function NovaEntradaPage() {
  const router = useRouter();
  const xmlInputRef = useRef<HTMLInputElement | null>(null);
  const motoristaInputRef = useRef<HTMLInputElement | null>(null);
  const placaInputRef = useRef<HTMLInputElement | null>(null);
  const [mdfeAlert, setMdfeAlert] = useState<{
    chaveAcesso: string;
    numeroMdfe: string;
    serie: string;
    cnpj: string;
  } | null>(null);
  const [linkedMdfes, setLinkedMdfes] = useState<
    Array<{
      chaveAcesso: string;
      numeroMdfe: string;
      serie: string;
      cnpj: string;
    }>
  >([]);
  const [mdfeToast, setMdfeToast] = useState<string | null>(null);
  const {
    state,
    resolveAuxiliaryCandidate,
    openEntrySession,
    consultNfeKey,
    importXmlFiles,
  } = useWms();

  const [motoristaNome, setMotoristaNome] = useState("");
  const [placaVeiculo, setPlacaVeiculo] = useState("");
  const [auxInput, setAuxInput] = useState("");
  const [auxError, setAuxError] = useState<string | null>(null);
  const [auxiliares, setAuxiliares] = useState<AuxiliaryCandidate[]>([]);
  const [startingSession, setStartingSession] = useState(false);

  const [simulateLookupFailure, setSimulateLookupFailure] = useState(false);
  const [scannedNfs, setScannedNfs] = useState<NFeParsedData[]>([]);
  const [sessionCteIds, setSessionCteIds] = useState<string[]>([]);
  const [sessionMdfeIds, setSessionMdfeIds] = useState<string[]>([]);
  const [collapsedTreeIds, setCollapsedTreeIds] = useState<
    Record<string, boolean>
  >({});
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [processingNfe, setProcessingNfe] = useState(false);
  const [nfeStepIdx, setNfeStepIdx] = useState(0);
  const [scanFeedback, setScanFeedback] = useState<{
    type: "success" | "error";
    text: string;
    key: number;
  } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const draftRestoredRef = useRef(false);

  // Preservar rascunho em caso de Swipe-to-Back acidental
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const raw = sessionStorage.getItem(DRAFT_KEY);
        if (raw) {
          const draft = JSON.parse(raw) as {
            motoristaNome?: string;
            placaVeiculo?: string;
            auxiliares?: AuxiliaryCandidate[];
            scannedNfs?: NFeParsedData[];
            linkedMdfes?: Array<{
              chaveAcesso: string;
              numeroMdfe: string;
              serie: string;
              cnpj: string;
            }>;
          };
          if (draft.motoristaNome) setMotoristaNome(draft.motoristaNome);
          if (draft.placaVeiculo) setPlacaVeiculo(draft.placaVeiculo);
          if (Array.isArray(draft.auxiliares)) setAuxiliares(draft.auxiliares);
          if (Array.isArray(draft.scannedNfs)) setScannedNfs(draft.scannedNfs);
          if (Array.isArray(draft.linkedMdfes)) setLinkedMdfes(draft.linkedMdfes);
        }
      } catch {
        // ignore
      } finally {
        draftRestoredRef.current = true;
      }
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!draftRestoredRef.current) return;
    try {
      sessionStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({
          motoristaNome,
          placaVeiculo,
          auxiliares,
          scannedNfs,
          linkedMdfes,
        })
      );
    } catch {
      // ignore
    }
  }, [motoristaNome, placaVeiculo, auxiliares, scannedNfs, linkedMdfes]);

  useEffect(() => {
    if (!mdfeToast) return;
    const t = setTimeout(() => setMdfeToast(null), 4000);
    return () => clearTimeout(t);
  }, [mdfeToast]);

  const simulatedNfeOptions: SimulatedBarcodeOption[] = useMemo(() => {
    const k1 = buildValidNfeKey({
      ufCode: "35",
      aamm: "2612",
      cnpj: "12345678000190",
      serie: "001",
      numeroNf: "000519001",
      cNF: "12345678",
    });
    const k2 = buildValidNfeKey({
      ufCode: "35",
      aamm: "2612",
      cnpj: "45987123000115",
      serie: "001",
      numeroNf: "000519002",
      cNF: "87654321",
    });
    const k3 = buildValidNfeKey({
      ufCode: "31",
      aamm: "2612",
      cnpj: "78654321000109",
      serie: "002",
      numeroNf: "000519003",
      cNF: "45678912",
    });
    const kCte = buildValidNfeKey({
      ufCode: "35",
      aamm: "2612",
      cnpj: "12345678000190",
      modelo: "57",
      serie: "001",
      numeroNf: "000012450",
      cNF: "23456789",
    });
    const kMdfe = buildValidNfeKey({
      ufCode: "35",
      aamm: "2612",
      cnpj: "12345678000190",
      modelo: "58",
      serie: "001",
      numeroNf: "000003210",
      cNF: "34567891",
    });
    return [
      { label: "DANFE NF 519001 (MetalPaulista - 6 itens)", code: k1, badge: "44d" },
      { label: "DANFE NF 519002 (Vale Verde - 10 itens)", code: k2, badge: "44d" },
      { label: "DANFE NF 519003 (TechPack - 4 itens)", code: k3, badge: "44d" },
      { label: "CT-e 000012450 (DACTE Modelo 57)", code: kCte, badge: "CT-e" },
      { label: "MDF-e 000003210 (Manifesto Modelo 58)", code: kMdfe, badge: "MDF-e" },
      {
        label: "QR + NF 519001 (54 dígitos → Postel extrai 44d)",
        code: `99120https://qr?p=${k1}|2|1|98`,
        badge: "Postel",
      },
      {
        label: "QR Code sem chave válida (52 dígitos → Aviso)",
        code: "9182736450192837465019283746501928374650192837465012",
        badge: "QR Erro",
        tone: "danger",
      },
      {
        label: "Testar Chave Inválida (DV errado)",
        code: `${k1.slice(0, 43)}9`,
        badge: "Erro",
        tone: "danger",
      },
    ];
  }, []);

  const handleAddAuxiliar = async () => {
    setAuxError(null);
    const clean = auxInput.trim();
    if (!clean) return;

    const res = await resolveAuxiliaryCandidate(clean);
    if (!res.ok) {
      setAuxError(res.message);
      return;
    }
    if (auxiliares.some((a) => a.id === res.usuario.id)) {
      setAuxError(`${res.usuario.nome} já foi adicionado como auxiliar.`);
      return;
    }

    setAuxiliares((prev) => [...prev, res.usuario]);
    setAuxInput("");
  };

  const registerParsedNf = (data: NFeParsedData, fonteLabel?: string) => {
    if (scannedNfs.some((n) => n.chaveAcesso === data.chaveAcesso)) {
      playErrorBuzz();
      setScanFeedback((prev) => ({
        type: "error",
        text: `NF ${data.numeroNf} já foi lida nesta abertura.`,
        key: (prev?.key ?? 0) + 1,
      }));
      return;
    }
    const existingInDb = state.notasFiscais.find(
      (n) => n.chaveAcesso === data.chaveAcesso && n.ativo
    );
    if (existingInDb && existingInDb.status !== "AGUARDANDO_INICIO") {
      playErrorBuzz();
      setScanFeedback((prev) => ({
        type: "error",
        text: `NF ${data.numeroNf} já consta registrada no sistema (${existingInDb.status}).`,
        key: (prev?.key ?? 0) + 1,
      }));
      return;
    }
    playSuccessBeep();
    setScannedNfs((prev) => [...prev, data]);
    const docInfo = getDocumentoFiscalInfo(data.chaveAcesso);
    const docLabel = docInfo.tipo === "CTE" ? `CT-e ${data.numeroNf}` : `NF ${data.numeroNf}`;
    const isPendente =
      data.origemDados === "PENDENTE_XML" ||
      data.origemDados === "PENDENTE_CONSULTA" ||
      data.statusConsulta === "PENDENTE_XML";
    setScanFeedback((prev) => ({
      type: "success",
      text:
        docInfo.tipo === "CTE"
          ? `${docLabel} vinculado à carga (DACTE modelo 57${
              isPendente ? " — descarga liberada na doca" : ""
            }).`
          : isPendente
          ? `${docLabel} salva como PENDENTE_XML (sem XML/API ativa — descarga liberada na doca).`
          : fonteLabel === "BANCO_XML" || existingInDb?.status === "AGUARDANDO_INICIO"
          ? `${docLabel} carregada do XML no banco (${data.itens?.length ?? 0} item(ns), ${data.quantidadeVolumesEsperada} vols).`
          : `${docLabel} destrinchada com sucesso (${data.itens?.length ?? 0} item(ns), ${data.quantidadeVolumesEsperada} vols).`,
      key: (prev?.key ?? 0) + 1,
    }));
  };

  const handleNfeDetected = async (
    rawCode: string,
    method: MetodoLeitura = "CAMERA"
  ) => {
      const extracted = extractClean44KeyPostel(rawCode);
    if (!extracted.ok) {
      playErrorBuzz();
      const phaseMsg =
        !extracted.hasExcessDigits && extracted.rawDigitsCount < 44
          ? `Etapa 1 ativa (Somente NFs): item/etiqueta "${rawCode}" não permitido nesta etapa. Conclua as NFs para bipar itens na Etapa 2.`
          : extracted.error;
      setScanFeedback((prev) => ({
        type: "error",
        text: phaseMsg,
        key: (prev?.key ?? 0) + 1,
      }));
      return;
    }

    if (extracted.docInfo.modelo === "58") {
      playSuccessBeep();
      setScanFeedback(null);
      const k = extracted.chaveLimpa;
      const rawCnpj = k.slice(6, 20);
      setMdfeAlert({
        chaveAcesso: k,
        numeroMdfe: k.slice(25, 34),
        serie: k.slice(22, 25),
        cnpj: rawCnpj.replace(
          /^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,
          "$1.$2.$3/$4-$5"
        ),
      });
      return;
    }

    setMdfeAlert(null);
    setProcessingNfe(true);
    setScanFeedback(null);
    try {
      await runLaborIllusionSequence(NFE_READ_STEPS.length, setNfeStepIdx, 140);
      const res = await consultNfeKey({
        chaveAcesso: extracted.chaveLimpa,
        simulateFailure: simulateLookupFailure,
        allowMockPreset: method === "TESTE_SIMULADO",
      });

      if (!res.ok) {
        playErrorBuzz();
        setScanFeedback((prev) => ({
          type: "error",
          text: res.error,
          key: (prev?.key ?? 0) + 1,
        }));
        return;
      }
      registerParsedNf(res.data, res.fonte);
    } finally {
      setProcessingNfe(false);
    }
  };

  const handleXmlUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (fileList.length === 0) return;

    setProcessingNfe(true);
    setScanFeedback(null);
    try {
      await runLaborIllusionSequence(NFE_READ_STEPS.length, setNfeStepIdx, 120);

      const importRes = await importXmlFiles(fileList);
      const newlyAdded: NFeParsedData[] = [];

      for (const parsedNf of importRes.parsedNfs) {
        const existingInDb = state.notasFiscais.find(
          (n) => n.chaveAcesso === parsedNf.chaveAcesso && n.ativo
        );
        if (
          (!existingInDb || existingInDb.status === "AGUARDANDO_INICIO") &&
          !scannedNfs.some((s) => s.chaveAcesso === parsedNf.chaveAcesso) &&
          !newlyAdded.some((s) => s.chaveAcesso === parsedNf.chaveAcesso)
        ) {
          newlyAdded.push(parsedNf);
        }
      }

      // Se um CT-e/MDF-e foi importado e referenciar NFs já pré-cadastradas (AGUARDANDO_INICIO), incluí-las na carga atual
      const referencedKeys = new Set<string>();
      for (const c of importRes.parsedCtes) {
        for (const k of c.chavesNfeVinculadas) referencedKeys.add(k);
      }
      for (const m of importRes.parsedMdfes) {
        for (const k of m.chavesNfeVinculadas) referencedKeys.add(k);
        if (m.motoristaNome && !motoristaNome.trim()) {
          setMotoristaNome(normalizeDriverNamePostel(m.motoristaNome));
        }
        if (m.placa && !placaVeiculo.trim()) {
          setPlacaVeiculo(normalizePlatePostel(m.placa));
        }
        setLinkedMdfes((prev) =>
          prev.some((x) => x.chaveAcesso === m.chave)
            ? prev
            : [
                ...prev,
                {
                  chaveAcesso: m.chave,
                  numeroMdfe: m.numero,
                  serie: m.serie,
                  cnpj: m.cnpjEmitente,
                },
              ]
        );
      }

      for (const refKey of referencedKeys) {
        if (
          scannedNfs.some((s) => s.chaveAcesso === refKey) ||
          newlyAdded.some((s) => s.chaveAcesso === refKey)
        ) {
          continue;
        }
        const matchedNf = state.notasFiscais.find(
          (n) =>
            n.chaveAcesso === refKey &&
            n.ativo &&
            n.status === "AGUARDANDO_INICIO"
        );
        if (matchedNf) {
          const nfItems = state.nfItens.filter(
            (i) => i.nfId === matchedNf.id && i.ativo
          );
          newlyAdded.push({
            chaveAcesso: matchedNf.chaveAcesso,
            validaDigito: true,
            ufEmitente: matchedNf.ufEmitente,
            aammEmissao: matchedNf.aammEmissao,
            emitenteCnpj: matchedNf.emitenteCnpj,
            modelo: "55",
            serie: matchedNf.serie,
            numeroNf: matchedNf.numeroNf,
            emitenteRazaoSocial: matchedNf.emitenteRazaoSocial,
            emitenteNomeFantasia: matchedNf.emitenteNomeFantasia,
            destinatarioNome: matchedNf.destinatarioNome,
            destinatarioDocumento: matchedNf.destinatarioDocumento,
            destinatarioCidade: matchedNf.destinatarioCidade,
            destinatarioUf: matchedNf.destinatarioUf,
            quantidadeVolumesEsperada: matchedNf.quantidadeVolumesEsperada,
            codigosVolumes: state.volumes
              .filter((v) => v.notaFiscalId === matchedNf.id && v.ativo)
              .map((v) => v.codigoBarras),
            origemDados: matchedNf.origemDados,
            statusConsulta: matchedNf.statusConsulta,
            dataEmissao: matchedNf.dataEmissao,
            transportadoraCnpj: matchedNf.transportadoraCnpj,
            transportadoraNome: matchedNf.transportadoraNome,
            dsTransportesConstaNaNota: matchedNf.dsTransportesConstaNaNota,
            cteId: matchedNf.cteId,
            mdfeId: matchedNf.mdfeId,
            itens: nfItems.map((it) => ({
              cProd: it.cProd,
              cEan: it.cEan,
              cEanTrib: it.cEanTrib,
              xProd: it.xProd,
              uCom: it.uCom,
              qCom: it.qCom,
              lote: it.lote,
            })),
            nfExistenteId: matchedNf.id,
          });
        }
      }

      if (newlyAdded.length > 0) {
        setScannedNfs((prev) => [...prev, ...newlyAdded]);
      }

      if (importRes.parsedCtes.length > 0) {
        const cteKeys = new Set(importRes.parsedCtes.map((c) => c.chave));
        const resolvedIds = state.cteDocumentos
          .filter((c) => cteKeys.has(c.chave))
          .map((c) => c.id);
        if (resolvedIds.length > 0) {
          setSessionCteIds((prev) =>
            Array.from(new Set([...prev, ...resolvedIds]))
          );
        }
      }
      if (importRes.parsedMdfes.length > 0) {
        const mdfeKeys = new Set(importRes.parsedMdfes.map((m) => m.chave));
        const resolvedIds = state.mdfeDocumentos
          .filter((m) => mdfeKeys.has(m.chave))
          .map((m) => m.id);
        if (resolvedIds.length > 0) {
          setSessionMdfeIds((prev) =>
            Array.from(new Set([...prev, ...resolvedIds]))
          );
        }
      }

      const addedToSession = newlyAdded.length;
      const isOnlyXmlFile =
        fileList.length === 1 && fileList[0].name.toLowerCase().endsWith(".xml");

      if (!importRes.ok && isOnlyXmlFile && fileList[0]) {
        const fallbackLocal = parseNFeXml(await fileList[0].text(), {
          companyCnpj: state.empresaConfig.cnpj,
        });
        if (!fallbackLocal.ok) {
          playErrorBuzz();
          setScanFeedback((prev) => ({
            type: "error",
            text: importRes.errors[0] || fallbackLocal.error,
            key: (prev?.key ?? 0) + 1,
          }));
          return;
        }
      }

      if (importRes.errors.length > 0 && !importRes.ok) {
        playErrorBuzz();
        setScanFeedback((prev) => ({
          type: "error",
          text: importRes.errors.join(" | "),
          key: (prev?.key ?? 0) + 1,
        }));
        return;
      }

      playSuccessBeep();
      const treeSummary = [
        importRes.parsedMdfes.length > 0
          ? `${importRes.parsedMdfes.length} MDF-e`
          : null,
        importRes.parsedCtes.length > 0
          ? `${importRes.parsedCtes.length} CT-e`
          : null,
        importRes.parsedNfs.length > 0
          ? `${importRes.parsedNfs.length} NF-e`
          : null,
      ]
        .filter(Boolean)
        .join(", ");

      setScanFeedback((prev) => ({
        type: "success",
        text: `${treeSummary || "Documentos"} lido(s): ${addedToSession} NF(s) adicionada(s) ao caminhão, ${importRes.updatedAndCrossedCount} atualizada(s) (${importRes.crossedItemsTotal} cruzamento(s))${
          importRes.pdfFallbackCount > 0
            ? ` • ${importRes.pdfFallbackCount} via fallback PDF digital`
            : ""
        }.${importRes.errors.length > 0 ? ` Avisos: ${importRes.errors.join("; ")}` : ""}`,
        key: (prev?.key ?? 0) + 1,
      }));
    } finally {
      setProcessingNfe(false);
    }
  };

  const handleStartConference = async () => {
    setFormError(null);
    const validated = aberturaSessaoSchema.safeParse({
      motoristaNome,
      placaVeiculo,
    });
    if (!validated.success) {
      setFormError(validated.error.issues[0]?.message || "Dados inválidos.");
      return;
    }
    if (scannedNfs.length === 0) {
      setFormError(
        "Leia ao menos 1 NF-e (44 dígitos) pela câmera antes de iniciar."
      );
      return;
    }

    setStartingSession(true);
    try {
      const res = await openEntrySession({
        motoristaNome: validated.data.motoristaNome,
        placaVeiculo: validated.data.placaVeiculo,
        auxiliaresIds: auxiliares.map((a) => a.id),
        linkedMdfeKeys: linkedMdfes.map((m) => m.chaveAcesso),
        nfs: scannedNfs,
      });

      if (!res.ok) {
        setFormError(res.message);
        return;
      }

      sessionStorage.removeItem(DRAFT_KEY);
      router.push(`/conferente/entrada/${res.sessionId}`);
    } finally {
      setStartingSession(false);
    }
  };

  const handleMdfePrimaryAction = () => {
    if (!mdfeAlert) return;
    const driverFilled = motoristaNome.trim().length > 0;
    const plateFilled = placaVeiculo.trim().length > 0;
    if (driverFilled && plateFilled) {
      const current = mdfeAlert;
      setLinkedMdfes((prev) =>
        prev.some((m) => m.chaveAcesso === current.chaveAcesso)
          ? prev
          : [...prev, current]
      );
      setMdfeAlert(null);
      playSuccessBeep();
      const toastMsg = `MDF-e nº ${current.numeroMdfe} vinculado à carga`;
      setMdfeToast(toastMsg);
      setScanFeedback((prev) => ({
        type: "success",
        text: `${toastMsg}. Continue bipando as DANFEs individuais (NF-e 55).`,
        key: (prev?.key ?? 0) + 1,
      }));
      return;
    }

    const targetInput = !driverFilled
      ? motoristaInputRef.current
      : placaInputRef.current;
    targetInput?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
    targetInput?.focus();
  };

  const hasDriverAndPlateForMdfe =
    motoristaNome.trim().length > 0 && placaVeiculo.trim().length > 0;

  return (
    <AppShell
      requiredArea="CONFERENTE"
      requiredPermission="conferenciaEntrada"
      title="Abertura de Conferência (Entrada)"
      subtitle="Digitação mínima: informe motorista e placa; leia as NFs pela câmera"
    >
      <div className="space-y-5">
        {/* Indicador do Fluxo em 2 Fases */}
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="flex items-center gap-3 rounded-2xl border-2 border-[#0095EB] bg-[#E6F4FD] px-4 py-3 text-xs">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0095EB] font-mono font-black text-white">
              1
            </span>
            <div>
              <p className="font-bold text-[#0B1C26]">
                Fase 1 — Leitura das NFs (Ativa)
              </p>
              <p className="text-[11px] text-[#007AC2]">
                Bipe as DANFEs ou importe XMLs para montar os cards da carga.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white px-4 py-3 text-xs text-[#64748B]">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-200 font-mono font-black text-slate-600">
              <Lock className="h-3.5 w-3.5" />
            </span>
            <div>
              <p className="font-bold text-[#0B1C26]">
                Fase 2 — Bipagem dos Itens/Volumes
              </p>
              <p className="text-[11px]">
                Liberada após clicar em &quot;Concluir NFs e Iniciar Bipagem dos
                Itens&quot;.
              </p>
            </div>
          </div>
        </div>

        {formError && (
          <ShakeFeedback shakeKey={formError}>
            <div className="flex items-start gap-2 rounded-xl border border-[#EF4444]/40 bg-[#FEE2E2] p-3.5 text-xs font-semibold text-[#991B1B]">
              <AlertTriangle className="h-4 w-4 text-[#EF4444] shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          </ShakeFeedback>
        )}

        {/* Bloco 1: Motorista, Placa e Auxiliares (Lei de Postel aplicada ao sair do campo) */}
        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 sm:p-5 shadow-xs space-y-4">
          <h2 className="text-sm font-bold uppercase tracking-wide text-[#0B1C26]">
            1. Identificação do Caminhão e Equipe
          </h2>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-[#0B1C26] mb-1">
                Nome do Motorista *
              </label>
              <input
                ref={motoristaInputRef}
                type="text"
                value={motoristaNome}
                onChange={(e) => setMotoristaNome(e.target.value)}
                onBlur={() =>
                  setMotoristaNome((v) => normalizeDriverNamePostel(v))
                }
                placeholder="Ex.: joão da silva"
                className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 text-sm text-[#0B1C26] outline-none focus:border-[#0095EB] focus:bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0B1C26] mb-1">
                Placa do Veículo *
              </label>
              <input
                ref={placaInputRef}
                type="text"
                maxLength={10}
                value={placaVeiculo}
                onChange={(e) => setPlacaVeiculo(e.target.value)}
                onBlur={() => setPlacaVeiculo((v) => normalizePlatePostel(v))}
                placeholder="Ex.: abc-1d23 ou FGH4J82"
                className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 font-mono text-sm uppercase text-[#0B1C26] outline-none focus:border-[#0095EB] focus:bg-white"
              />
            </div>
          </div>

          <div className="border-t border-slate-100 pt-3">
            <label className="block text-xs font-semibold text-[#0B1C26] mb-1">
              Adicionar Auxiliar (Código pessoal CONF-XXXX ou e-mail)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={auxInput}
                onChange={(e) => setAuxInput(e.target.value)}
                placeholder="Ex.: CONF-4831"
                className="h-10 flex-1 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 text-xs sm:text-sm outline-none focus:border-[#0095EB] focus:bg-white"
              />
              <TactileButton
                type="button"
                onClick={() => void handleAddAuxiliar()}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#0B1C26] px-3.5 text-xs font-bold text-white hover:bg-[#132A38]"
              >
                <UserPlus className="h-4 w-4 text-[#00B4D8]" />
                <span>Adicionar</span>
              </TactileButton>
            </div>
            {auxError && (
              <p className="mt-1.5 text-xs font-semibold text-[#EF4444]">
                {auxError}
              </p>
            )}

            {auxiliares.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-2">
                {auxiliares.map((u) => (
                  <span
                    key={u.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#0095EB]/30 bg-[#E6F4FD] px-2.5 py-1 text-xs font-semibold text-[#0B1C26]"
                  >
                    <span>{u.nome}</span>
                    <span className="font-mono text-[11px] text-[#007AC2]">
                      ({u.codigoPessoal})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAuxiliares((prev) =>
                          prev.filter((x) => x.id !== u.id)
                        )
                      }
                      className="ml-1 text-[#007AC2] hover:text-[#EF4444]"
                      aria-label="Remover auxiliar"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Bloco 2: Scanner de DANFE + Importação XML + Fallback Pendente */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-white px-4 py-3">
            <div className="flex items-center gap-2 text-xs text-[#0B1C26]">
              <WifiOff className="h-4 w-4 text-[#64748B]" />
              <span>
                Testar fallback <strong>&quot;Pendente de consulta&quot;</strong>:
              </span>
              <input
                type="checkbox"
                checked={simulateLookupFailure}
                onChange={(e) => setSimulateLookupFailure(e.target.checked)}
                className="h-4 w-4 accent-[#0095EB]"
              />
            </div>

            <div>
              <TactileButton
                type="button"
                onClick={() => xmlInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#0095EB]/30 bg-[#E6F4FD] px-3 py-1.5 text-xs font-bold text-[#007AC2] hover:bg-[#0095EB] hover:text-white transition"
              >
                <FileCode2 className="h-3.5 w-3.5" />
                <span>Importar XML / PDF Fiscal (.xml / .pdf)</span>
              </TactileButton>
              <input
                ref={xmlInputRef}
                type="file"
                accept=".xml,.pdf,text/xml,application/xml,application/pdf"
                multiple
                className="hidden"
                onChange={(e) => void handleXmlUpload(e)}
              />
            </div>
          </div>

          <BarcodeCameraScanner
            title="2. Ler Chaves das NFs (44 dígitos)"
            subtitle="Captura automática via câmera traseira sem digitação manual"
            mode="NFE_44"
            disabled={processingNfe}
            onDetected={(code, method) => void handleNfeDetected(code, method)}
            simulatedOptions={simulatedNfeOptions}
          />

          {processingNfe && (
            <LaborIllusionProgress
              title="Extraindo e Validando NF-e"
              steps={NFE_READ_STEPS}
              currentStepIndex={nfeStepIdx}
            />
          )}

          {mdfeAlert && !processingNfe && (
            <div
              role="status"
              className="rounded-xl border border-[#F59E0B]/60 bg-[#FEF3C7] p-4 text-xs text-[#92400E] shadow-xs space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-[#0B1C26]">
                  <span className="rounded-md bg-[#F59E0B] px-2 py-0.5 font-mono text-[10px] font-black text-white">
                    MDF-e • 58
                  </span>
                  <span>
                    DAMDFE nº {mdfeAlert.numeroMdfe} (Série {mdfeAlert.serie}) • CNPJ{" "}
                    {mdfeAlert.cnpj}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setMdfeAlert(null)}
                  className="text-[11px] font-bold text-[#92400E] underline hover:text-[#0B1C26]"
                >
                  Dispensar
                </button>
              </div>
              <p className="font-semibold text-[#0B1C26]">
                Manifesto (MDF-e) detectado — ele agrupa várias notas. Deseja cadastrar
                os dados da carga/motorista/placa ou bipar as DANFEs individuais?
              </p>
              <div className="flex flex-wrap gap-2 pt-0.5">
                <TactileButton
                  type="button"
                  onClick={handleMdfePrimaryAction}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1C26] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#132A38]"
                >
                  <span>
                    {hasDriverAndPlateForMdfe
                      ? "Vincular MDF-e à Carga Atual"
                      : "Cadastrar Carga / Motorista / Placa"}
                  </span>
                </TactileButton>
                <TactileButton
                  type="button"
                  onClick={() => {
                    setMdfeAlert(null);
                    setScanFeedback((prev) => ({
                      type: "success",
                      text: "MDF-e reconhecido. Aponte a câmera para o código de barras de 44 dígitos das DANFEs individuais (modelo 55) ou CT-es (modelo 57).",
                      key: (prev?.key ?? 0) + 1,
                    }));
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#0095EB]/40 bg-white px-3 py-1.5 text-[11px] font-bold text-[#007AC2] hover:bg-[#E6F4FD]"
                >
                  <span>Bipar DANFEs Individuais (NF-e 55)</span>
                </TactileButton>
              </div>
            </div>
          )}

          {linkedMdfes.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#F59E0B]/40 bg-[#FEF3C7]/45 px-3.5 py-2 text-[11px] text-[#0B1C26]">
              <span className="font-bold text-[#92400E]">
                Manifesto(s) vinculado(s) à carga:
              </span>
              {linkedMdfes.map((m) => (
                <span
                  key={m.chaveAcesso}
                  className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 font-mono font-bold text-[#0B1C26] border border-[#F59E0B]/40"
                >
                  MDF-e nº {m.numeroMdfe}
                  <button
                    type="button"
                    onClick={() =>
                      setLinkedMdfes((prev) =>
                        prev.filter((x) => x.chaveAcesso !== m.chaveAcesso)
                      )
                    }
                    className="ml-1 text-[#92400E] hover:text-[#EF4444]"
                    aria-label="Desvincular MDF-e"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}

          {scanFeedback && !processingNfe && (
            <ShakeFeedback shakeKey={scanFeedback.type === "error" ? scanFeedback.key : "ok"}>
              <div
                className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
                  scanFeedback.type === "success"
                    ? "border-[#10B981]/40 bg-[#D1FAE5] text-[#065F46]"
                    : "border-[#EF4444]/40 bg-[#FEE2E2] text-[#991B1B]"
                }`}
              >
                {scanFeedback.type === "success" ? (
                  <CheckCircle2 className="h-4 w-4 text-[#10B981] shrink-0" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-[#EF4444] shrink-0" />
                )}
                <span>{scanFeedback.text}</span>
              </div>
            </ShakeFeedback>
          )}
        </section>

        {/* Bloco 3: NFs Destrinchadas */}
        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 sm:p-5 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-wide text-[#0B1C26]">
                3. NFs da Carga ({scannedNfs.length}) — Toque para Expandir Itens
              </h2>
              <p className="text-[11px] text-[#64748B]">
                Cada nota possui sua própria lista expansível (leve mesmo com muitas NFs).
              </p>
            </div>
            <span className="font-mono text-xs font-bold text-[#007AC2]">
              Total:{" "}
              {formatQtyCount(
                scannedNfs.reduce(
                  (acc, n) =>
                    acc +
                    (n.itens && n.itens.length > 0
                      ? n.itens.reduce((s, it) => s + it.qCom, 0)
                      : n.quantidadeVolumesEsperada),
                  0
                )
              )}{" "}
              item(ns)/vol(s)
            </span>
          </div>

          {scannedNfs.length === 0 &&
          sessionCteIds.length === 0 &&
          sessionMdfeIds.length === 0 ? (
            <p className="rounded-xl bg-[#F4F7F9] p-4 text-center text-xs text-[#64748B]">
              Nenhuma NF lida ainda. Aponte a câmera para a DANFE, importe um XML ou
              PDF digital ou use o simulador acima.
            </p>
          ) : (
            (() => {
              const scannedByKey = new Map(
                scannedNfs.map((s) => [s.chaveAcesso, s])
              );
              const asNotas = scannedNfs.map((nf) => {
                const dbNf = state.notasFiscais.find(
                  (n) => n.chaveAcesso === nf.chaveAcesso && n.ativo
                );
                return {
                  id: dbNf?.id ?? nf.chaveAcesso,
                  chaveAcesso: nf.chaveAcesso,
                  numeroNf: nf.numeroNf,
                  serie: nf.serie,
                  ufEmitente: nf.ufEmitente,
                  aammEmissao: nf.aammEmissao,
                  emitenteRazaoSocial: nf.emitenteRazaoSocial,
                  emitenteNomeFantasia: nf.emitenteNomeFantasia ?? null,
                  emitenteCnpj: nf.emitenteCnpj,
                  destinatarioNome: nf.destinatarioNome,
                  destinatarioDocumento: nf.destinatarioDocumento,
                  destinatarioCidade: nf.destinatarioCidade,
                  destinatarioUf: nf.destinatarioUf,
                  origemDados: nf.origemDados,
                  statusConsulta: nf.statusConsulta,
                  cteId: nf.cteId ?? dbNf?.cteId ?? null,
                  mdfeId: nf.mdfeId ?? dbNf?.mdfeId ?? null,
                  quantidadeVolumesEsperada: nf.quantidadeVolumesEsperada,
                  quantidadeVolumesConferidaEntrada: 0,
                  quantidadeVolumesConferidaSaida: 0,
                  status: "AGUARDANDO_INICIO" as const,
                  ativo: true,
                  criadoEm: dbNf?.criadoEm ?? "",
                  atualizadoEm: dbNf?.atualizadoEm ?? "",
                };
              });

              const relevantCteIds = new Set(sessionCteIds);
              const relevantMdfeIds = new Set(sessionMdfeIds);
              for (const n of asNotas) {
                if (n.cteId) relevantCteIds.add(n.cteId);
                if (n.mdfeId) relevantMdfeIds.add(n.mdfeId);
              }
              for (const c of state.cteDocumentos) {
                if (
                  relevantCteIds.has(c.id) ||
                  (c.mdfeId && relevantMdfeIds.has(c.mdfeId))
                ) {
                  relevantCteIds.add(c.id);
                  if (c.mdfeId) relevantMdfeIds.add(c.mdfeId);
                }
              }
              for (const v of state.documentosVinculados) {
                if (
                  v.ativo &&
                  asNotas.some((n) => n.chaveAcesso === v.chaveFilha)
                ) {
                  if (v.documentoPaiTipo === "CTE") {
                    relevantCteIds.add(v.documentoPaiId);
                  } else {
                    relevantMdfeIds.add(v.documentoPaiId);
                  }
                }
              }

              const tree = buildDocumentTreeGroups({
                notasFiscais: asNotas,
                mdfeDocumentos: state.mdfeDocumentos.filter((m) =>
                  relevantMdfeIds.has(m.id)
                ),
                cteDocumentos: state.cteDocumentos.filter((c) =>
                  relevantCteIds.has(c.id)
                ),
                documentosVinculados: state.documentosVinculados,
              });

              const renderScannedNfCard = (nf: NFeParsedData) => {
                const isCte =
                  getDocumentoFiscalInfo(nf.chaveAcesso).tipo === "CTE";
                const shortNfNum =
                  nf.numeroNf.replace(/^0+/, "") || nf.numeroNf;
                const totalItensUn =
                  nf.itens && nf.itens.length > 0
                    ? nf.itens.reduce((s, it) => s + it.qCom, 0)
                    : nf.quantidadeVolumesEsperada;
                const itemCountLabel = `${formatQtyCount(totalItensUn)} ${
                  totalItensUn === 1 ? "item" : "itens"
                }`;
                const isExpanded = Boolean(expandedKeys[nf.chaveAcesso]);
                const hasProductLines = Boolean(
                  nf.itens && nf.itens.length > 0
                );
                const listRowsCount = hasProductLines
                  ? nf.itens!.length
                  : nf.codigosVolumes.length;

                return (
                  <div
                    key={nf.chaveAcesso}
                    className={`rounded-xl border transition ${
                      isExpanded
                        ? "border-[#0095EB] bg-white shadow-2xs"
                        : "border-[#E2E8F0] bg-[#F4F7F9] hover:border-[#0095EB]/50"
                    } text-xs`}
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        setExpandedKeys((prev) => ({
                          ...prev,
                          [nf.chaveAcesso]: !prev[nf.chaveAcesso],
                        }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setExpandedKeys((prev) => ({
                            ...prev,
                            [nf.chaveAcesso]: !prev[nf.chaveAcesso],
                          }));
                        }
                      }}
                      className="flex flex-wrap items-center justify-between gap-2 p-3.5 cursor-pointer select-none"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isCte && (
                            <span className="rounded-md bg-[#7C3AED] px-2 py-0.5 font-mono text-[10px] font-extrabold text-white">
                              CT-e
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#D1FAE5] px-3 py-0.5 font-bold text-[#065F46]">
                            <CheckCircle2 className="h-3.5 w-3.5 text-[#10B981]" />
                            <span>
                              {isCte
                                ? `CT-e ${shortNfNum} confirmado`
                                : `NF ${shortNfNum} confirmada`}{" "}
                              — {itemCountLabel}
                            </span>
                          </span>
                          {nf.origemDados === "PDF_FALLBACK" ? (
                            <PdfFallbackBadge />
                          ) : (
                            <span
                              className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                                nf.origemDados === "PENDENTE_XML" ||
                                nf.origemDados === "PENDENTE_CONSULTA" ||
                                nf.statusConsulta === "PENDENTE_XML"
                                  ? "bg-[#FEF3C7] text-[#92400E]"
                                  : "bg-[#E6F4FD] text-[#007AC2]"
                              }`}
                            >
                              {nf.origemDados === "PENDENTE_XML" ||
                              nf.origemDados === "PENDENTE_CONSULTA" ||
                              nf.statusConsulta === "PENDENTE_XML"
                                ? "PENDENTE_XML"
                                : nf.origemDados === "XML_UPLOAD"
                                ? `XML (${nf.itens?.length ?? 0} linhas)`
                                : nf.origemDados === "EXTERNAL_API"
                                ? `API SEFAZ (${nf.itens?.length ?? 0} linhas)`
                                : `${nf.quantidadeVolumesEsperada} vol(s)`}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#64748B] truncate">
                          <strong className="text-[#0B1C26]">
                            {nf.emitenteNomeFantasia || nf.emitenteRazaoSocial}
                          </strong>{" "}
                          → {nf.destinatarioNome} ({nf.destinatarioCidade}/
                          {nf.destinatarioUf})
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11px] font-bold text-[#007AC2]">
                          {isExpanded ? (
                            <>
                              <ChevronUp className="h-3.5 w-3.5" />
                              <span>Recolher</span>
                            </>
                          ) : (
                            <>
                              <ChevronDown className="h-3.5 w-3.5" />
                              <span>Ver {listRowsCount} linha(s)</span>
                            </>
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setScannedNfs((prev) =>
                              prev.filter((x) => x.chaveAcesso !== nf.chaveAcesso)
                            );
                          }}
                          className="rounded-lg p-1.5 text-[#64748B] hover:bg-[#FEE2E2] hover:text-[#EF4444]"
                          aria-label="Remover NF"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="border-t border-[#E2E8F0] bg-[#F4F7F9]/60 p-3.5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-[11px] text-[#64748B] break-all">
                            Chave: {nf.chaveAcesso}
                          </span>
                          {nf.dsTransportesConstaNaNota !== null &&
                            nf.dsTransportesConstaNaNota !== undefined && (
                              <span
                                className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                                  nf.dsTransportesConstaNaNota
                                    ? "bg-[#E6F4FD] text-[#007AC2]"
                                    : "bg-slate-200 text-slate-700"
                                }`}
                              >
                                {nf.dsTransportesConstaNaNota
                                  ? "Transp. DS OK"
                                  : `Transp: ${nf.transportadoraNome || "Outra"}`}
                              </span>
                            )}
                        </div>

                        <div className="grid gap-2 sm:grid-cols-2">
                          <div className="rounded-lg bg-white p-2.5 border border-[#E2E8F0]">
                            <div className="flex items-center gap-1 text-[10px] font-bold uppercase text-[#64748B]">
                              <Building2 className="h-3 w-3 text-[#0095EB]" />
                              <span>Emitente</span>
                            </div>
                            <p className="mt-0.5 font-semibold text-[#0B1C26]">
                              {nf.emitenteNomeFantasia || nf.emitenteRazaoSocial}
                            </p>
                            <p className="font-mono text-[11px] text-[#64748B]">
                              CNPJ: {nf.emitenteCnpj}
                            </p>
                          </div>

                          <div className="rounded-lg bg-white p-2.5 border border-[#E2E8F0]">
                            <div className="flex items-center gap-1 text-[10px] font-bold uppercase text-[#64748B]">
                              <MapPin className="h-3 w-3 text-[#0095EB]" />
                              <span>Destinatário</span>
                            </div>
                            <p className="mt-0.5 font-semibold text-[#0B1C26]">
                              {nf.destinatarioNome}
                            </p>
                            <p className="font-bold text-[#007AC2]">
                              {nf.destinatarioCidade}/{nf.destinatarioUf}
                            </p>
                          </div>
                        </div>

                        {/* Lista completa expansível de itens ou volumes esperados */}
                        <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
                          <div className="flex items-center justify-between border-b border-slate-100 bg-[#0B1C26] px-3 py-2 text-[11px] font-bold text-white">
                            <span>
                              {hasProductLines
                                ? `Lista Completa de Itens da NF (${nf.itens!.length} linha(s) / ${itemCountLabel})`
                                : `Volumes / Etiquetas Esperadas (${nf.codigosVolumes.length})`}
                            </span>
                            <span className="font-mono text-[#00B4D8]">
                              {nf.quantidadeVolumesEsperada} vol(s)
                            </span>
                          </div>

                          {hasProductLines ? (
                            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                              {nf.itens!.map((it, idx) => (
                                <div
                                  key={`${it.cProd}-${idx}`}
                                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[11px]"
                                >
                                  <div className="min-w-0 flex-1">
                                    <p className="font-semibold text-[#0B1C26]">
                                      {idx + 1}. {it.xProd}
                                    </p>
                                    <p className="font-mono text-[10px] text-[#64748B]">
                                      c_prod: <strong>{it.cProd}</strong> • EAN:{" "}
                                      <strong>{it.cEan}</strong>
                                      {it.lote ? ` • Lote: ${it.lote}` : ""}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="rounded bg-[#E6F4FD] px-2 py-0.5 font-mono font-bold text-[#007AC2]">
                                      {formatQtyCount(it.qCom)} {it.uCom}
                                    </span>
                                    <span className="rounded bg-slate-100 px-2 py-0.5 font-semibold text-[#64748B]">
                                      Pendente
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
                              {nf.codigosVolumes.map((cod, idx) => (
                                <div
                                  key={cod}
                                  className="flex items-center justify-between px-3 py-2 text-[11px]"
                                >
                                  <span className="font-mono font-semibold text-[#0B1C26] flex items-center gap-1.5">
                                    <Package className="h-3 w-3 text-[#0095EB]" />
                                    Volume {idx + 1}/{nf.quantidadeVolumesEsperada} —{" "}
                                    {cod}
                                  </span>
                                  <span className="rounded bg-slate-100 px-2 py-0.5 font-semibold text-[#64748B]">
                                    Pendente
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              };

              return (
                <div className="space-y-3">
                  {tree.mdfeGroups.map((group) => {
                    const mExp =
                      collapsedTreeIds[`mdfe-${group.mdfe.id}`] !== true;
                    return (
                      <div
                        key={group.mdfe.id}
                        className="rounded-xl border border-[#0B1C26]/20 bg-[#F4F7F9]/50 p-3 space-y-2.5"
                      >
                        <MdfeGroupHeader
                          group={group}
                          isExpanded={mExp}
                          onToggle={() =>
                            setCollapsedTreeIds((prev) => ({
                              ...prev,
                              [`mdfe-${group.mdfe.id}`]: mExp,
                            }))
                          }
                        />
                        {mExp && (
                          <div className="pl-2 sm:pl-4 space-y-2.5">
                            {group.ctes.map((branch) => {
                              const cExp =
                                collapsedTreeIds[`cte-${branch.cte.id}`] !== true;
                              return (
                                <div key={branch.cte.id} className="space-y-2">
                                  <CteGroupHeader
                                    branch={branch}
                                    isExpanded={cExp}
                                    onToggle={() =>
                                      setCollapsedTreeIds((prev) => ({
                                        ...prev,
                                        [`cte-${branch.cte.id}`]: cExp,
                                      }))
                                    }
                                  />
                                  {cExp && (
                                    <div className="pl-2 sm:pl-4 space-y-2">
                                      {branch.notasFiscais.map((nf) => {
                                        const orig = scannedByKey.get(
                                          nf.chaveAcesso
                                        );
                                        return orig
                                          ? renderScannedNfCard(orig)
                                          : null;
                                      })}
                                      <AwaitingXmlChips
                                        chaves={branch.aguardandoXmlChaves}
                                      />
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                            {group.notasDiretas.map((nf) => {
                              const orig = scannedByKey.get(nf.chaveAcesso);
                              return orig ? renderScannedNfCard(orig) : null;
                            })}
                            <AwaitingXmlChips
                              chaves={group.aguardandoXmlChaves}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {tree.standaloneCtes.map((branch) => {
                    const cExp =
                      collapsedTreeIds[`cte-${branch.cte.id}`] !== true;
                    return (
                      <div
                        key={branch.cte.id}
                        className="rounded-xl border border-[#7C3AED]/25 bg-[#F4F7F9]/50 p-3 space-y-2"
                      >
                        <CteGroupHeader
                          branch={branch}
                          isExpanded={cExp}
                          onToggle={() =>
                            setCollapsedTreeIds((prev) => ({
                              ...prev,
                              [`cte-${branch.cte.id}`]: cExp,
                            }))
                          }
                        />
                        {cExp && (
                          <div className="pl-2 sm:pl-4 space-y-2">
                            {branch.notasFiscais.map((nf) => {
                              const orig = scannedByKey.get(nf.chaveAcesso);
                              return orig ? renderScannedNfCard(orig) : null;
                            })}
                            <AwaitingXmlChips
                              chaves={branch.aguardandoXmlChaves}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {tree.standaloneNfs.map((nf) => {
                    const orig = scannedByKey.get(nf.chaveAcesso);
                    return orig ? renderScannedNfCard(orig) : null;
                  })}
                </div>
              );
            })()
          )}

          <TactileButton
            type="button"
            onClick={() => void handleStartConference()}
            disabled={scannedNfs.length === 0 || startingSession}
            className="mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#0095EB] text-sm font-bold text-white shadow hover:bg-[#007AC2] disabled:opacity-50"
          >
            <Play className="h-4 w-4 fill-current" />
            <span>
              {startingSession
                ? "Liberando Fase 2 no banco..."
                : "Concluir NFs e Iniciar Bipagem dos Itens"}
            </span>
          </TactileButton>
        </section>
      </div>

      {mdfeToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[#10B981]/50 bg-[#0B1C26] px-4 py-2.5 text-xs font-bold text-white shadow-xl"
        >
          <CheckCircle2 className="h-4 w-4 text-[#10B981] shrink-0" />
          <span>{mdfeToast}</span>
        </div>
      )}
    </AppShell>
  );
}
