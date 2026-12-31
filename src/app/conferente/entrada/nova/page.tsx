"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  FileCode2,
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
import { playErrorBuzz, playSuccessBeep } from "@/lib/audio";
import { parseNFeXml } from "@/lib/nfe/nf-data-provider";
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
  const [mdfeAlert, setMdfeAlert] = useState<{
    chaveAcesso: string;
    numeroMdfe: string;
    serie: string;
    cnpj: string;
  } | null>(null);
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
          };
          if (draft.motoristaNome) setMotoristaNome(draft.motoristaNome);
          if (draft.placaVeiculo) setPlacaVeiculo(draft.placaVeiculo);
          if (Array.isArray(draft.auxiliares)) setAuxiliares(draft.auxiliares);
          if (Array.isArray(draft.scannedNfs)) setScannedNfs(draft.scannedNfs);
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
        })
      );
    } catch {
      // ignore
    }
  }, [motoristaNome, placaVeiculo, auxiliares, scannedNfs]);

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
      { label: "DANFE NF 519001 (MetalPaulista - 4 vols)", code: k1, badge: "44d" },
      { label: "DANFE NF 519002 (Vale Verde - 3 vols)", code: k2, badge: "44d" },
      { label: "DANFE NF 519003 (TechPack - 5 vols)", code: k3, badge: "44d" },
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
    setScannedNfs((prev) => [data, ...prev]);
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
      setScanFeedback((prev) => ({
        type: "error",
        text: extracted.error,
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
      let addedToSession = 0;

      for (const parsedNf of importRes.parsedNfs) {
        const existingInDb = state.notasFiscais.find(
          (n) => n.chaveAcesso === parsedNf.chaveAcesso && n.ativo
        );
        if (
          (!existingInDb || existingInDb.status === "AGUARDANDO_INICIO") &&
          !scannedNfs.some((s) => s.chaveAcesso === parsedNf.chaveAcesso)
        ) {
          setScannedNfs((prev) => [parsedNf, ...prev]);
          addedToSession++;
        }
      }

      if (importRes.parsedNfs.length === 0 && fileList[0]) {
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

      if (importRes.errors.length > 0 && importRes.parsedNfs.length === 0) {
        playErrorBuzz();
        setScanFeedback((prev) => ({
          type: "error",
          text: importRes.errors.join(" | "),
          key: (prev?.key ?? 0) + 1,
        }));
        return;
      }

      playSuccessBeep();
      setScanFeedback((prev) => ({
        type: "success",
        text: `${importRes.parsedNfs.length} XML(s) lido(s): ${addedToSession} adicionado(s) ao caminhão, ${importRes.updatedAndCrossedCount} nota(s) existente(s) atualizada(s) (${importRes.crossedItemsTotal} cruzamento(s)).${
          importRes.errors.length > 0
            ? ` Erros: ${importRes.errors.join("; ")}`
            : ""
        }`,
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

  return (
    <AppShell
      requiredArea="CONFERENTE"
      requiredPermission="conferenciaEntrada"
      title="Abertura de Conferência (Entrada)"
      subtitle="Digitação mínima: informe motorista e placa; leia as NFs pela câmera"
    >
      <div className="space-y-5">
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
                <span>Importar XML da NF-e (.xml)</span>
              </TactileButton>
              <input
                ref={xmlInputRef}
                type="file"
                accept=".xml,text/xml,application/xml"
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
                  onClick={() => {
                    motoristaInputRef.current?.scrollIntoView({
                      behavior: "smooth",
                      block: "center",
                    });
                    motoristaInputRef.current?.focus();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1C26] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#132A38]"
                >
                  <span>Cadastrar Carga / Motorista / Placa</span>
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
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wide text-[#0B1C26]">
              3. NFs Lidas para este Caminhão ({scannedNfs.length})
            </h2>
            <span className="font-mono text-xs font-bold text-[#007AC2]">
              Total:{" "}
              {scannedNfs.reduce(
                (acc, n) => acc + n.quantidadeVolumesEsperada,
                0
              )}{" "}
              volume(s)
            </span>
          </div>

          {scannedNfs.length === 0 ? (
            <p className="rounded-xl bg-[#F4F7F9] p-4 text-center text-xs text-[#64748B]">
              Nenhuma NF lida ainda. Aponte a câmera para a DANFE, importe um XML
              ou use o simulador acima.
            </p>
          ) : (
            <div className="space-y-2.5">
              {scannedNfs.map((nf) => (
                <div
                  key={nf.chaveAcesso}
                  className="rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] p-3.5 text-xs space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {getDocumentoFiscalInfo(nf.chaveAcesso).tipo === "CTE" ? (
                        <>
                          <span className="rounded-md bg-[#7C3AED] px-2 py-0.5 font-mono text-[10px] font-extrabold text-white">
                            CT-e
                          </span>
                          <span className="rounded-md bg-[#0B1C26] px-2 py-0.5 font-mono font-bold text-[#00B4D8]">
                            CT-e {nf.numeroNf}
                          </span>
                        </>
                      ) : (
                        <span className="rounded-md bg-[#0B1C26] px-2 py-0.5 font-mono font-bold text-[#00B4D8]">
                          NF {nf.numeroNf}
                        </span>
                      )}
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                          nf.origemDados === "PENDENTE_XML" ||
                          nf.origemDados === "PENDENTE_CONSULTA" ||
                          nf.statusConsulta === "PENDENTE_XML"
                            ? "bg-[#FEF3C7] text-[#92400E]"
                            : "bg-[#D1FAE5] text-[#065F46]"
                        }`}
                      >
                        {nf.origemDados === "PENDENTE_XML" ||
                        nf.origemDados === "PENDENTE_CONSULTA" ||
                        nf.statusConsulta === "PENDENTE_XML"
                          ? "PENDENTE_XML"
                          : nf.origemDados === "XML_UPLOAD"
                          ? `XML (${nf.itens?.length ?? 0} itens)`
                          : nf.origemDados === "EXTERNAL_API"
                          ? `API SEFAZ (${nf.itens?.length ?? 0} itens)`
                          : "Dados destrinchados"}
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

                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 font-bold text-[#0B1C26]">
                        <Package className="h-3.5 w-3.5 text-[#0095EB]" />
                        {nf.quantidadeVolumesEsperada} vol(s)
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setScannedNfs((prev) =>
                            prev.filter((x) => x.chaveAcesso !== nf.chaveAcesso)
                          )
                        }
                        className="text-[#64748B] hover:text-[#EF4444]"
                        aria-label="Remover NF"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="font-mono text-[11px] text-[#64748B] break-all">
                    Chave: {nf.chaveAcesso}
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2 pt-1">
                    <div className="rounded-lg bg-white p-2.5 border border-[#E2E8F0]">
                      <div className="flex items-center gap-1 text-[10px] font-bold uppercase text-[#64748B]">
                        <Building2 className="h-3 w-3 text-[#0095EB]" />
                        <span>Emitente</span>
                      </div>
                      <p className="mt-0.5 font-semibold text-[#0B1C26]">
                        {nf.emitenteNomeFantasia || nf.emitenteRazaoSocial}
                      </p>
                      {nf.emitenteNomeFantasia && (
                        <p className="text-[11px] text-[#64748B]">
                          {nf.emitenteRazaoSocial}
                        </p>
                      )}
                      <p className="font-mono text-[11px] text-[#64748B] mt-0.5">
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
                      <p className="font-mono text-[11px] text-[#64748B]">
                        Doc: {nf.destinatarioDocumento}
                      </p>
                      <p className="font-bold text-[#007AC2] mt-0.5">
                        {nf.destinatarioCidade}/{nf.destinatarioUf}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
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
                ? "Abrindo conferência no banco..."
                : "Iniciar Conferência Oficial (Registrar Data/Hora Início)"}
            </span>
          </TactileButton>
        </section>
      </div>
    </AppShell>
  );
}
