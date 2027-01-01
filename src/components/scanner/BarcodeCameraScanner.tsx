"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  Camera,
  CameraOff,
  Flashlight,
  FlashlightOff,
  ImageUp,
  Keyboard,
  Loader2,
  ScanBarcode,
  Sparkles,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  LaborIllusionProgress,
  runLaborIllusionSequence,
} from "@/components/ux/LaborIllusionProgress";
import { TactileButton, triggerHapticTap } from "@/components/ux/TactileButton";
import { isScannerMuted, playErrorBuzz, setScannerMuted } from "@/lib/audio";
import { extractClean44KeyPostel } from "@/lib/nfe-parser";
import { sanitizeBarcodeOrKeyPostel } from "@/lib/postel";
import type { MetodoLeitura } from "@/types/wms";

export interface SimulatedBarcodeOption {
  label: string;
  code: string;
  badge?: string;
  tone?: "default" | "warning" | "danger";
}

interface BarcodeCameraScannerProps {
  title: string;
  subtitle?: string;
  mode: "NFE_44" | "VOLUME";
  onDetected: (code: string, method: MetodoLeitura) => void;
  simulatedOptions?: SimulatedBarcodeOption[];
  autoStart?: boolean;
  disabled?: boolean;
  debounceMs?: number;
  feedbackTone?: "ok" | "exception" | null;
}

const OCR_STEPS = [
  "Capturando imagem da etiqueta avariada...",
  "Aplicando limpeza de caracteres (Lei de Postel)...",
  "Executando reconhecimento óptico (OCR / Código)...",
  "Concluído!",
];

export function BarcodeCameraScanner({
  title,
  subtitle,
  mode,
  onDetected,
  simulatedOptions = [],
  autoStart = false,
  disabled = false,
  debounceMs = 1400,
  feedbackTone = null,
}: BarcodeCameraScannerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const controlsRef = useRef<{ stop: () => void } | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const onDetectedRef = useRef(onDetected);

  useEffect(() => {
    onDetectedRef.current = onDetected;
  }, [onDetected]);

  const [cameraActive, setCameraActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [muted, setMuted] = useState(() => isScannerMuted());
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrStepIdx, setOcrStepIdx] = useState(0);
  const [ocrMessage, setOcrMessage] = useState<string | null>(null);
  const [showSimulator, setShowSimulator] = useState(simulatedOptions.length > 0);
  const [showManualFallback, setShowManualFallback] = useState(false);
  const [manualCode, setManualCode] = useState("");

  const releaseMediaTracks = useCallback(() => {
    try {
      controlsRef.current?.stop();
    } catch {
      // ignore
    }
    controlsRef.current = null;
    if (trackRef.current) {
      try {
        trackRef.current.stop();
      } catch {
        // ignore
      }
      trackRef.current = null;
    }
    if (videoRef.current && videoRef.current.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach((t) => t.stop());
      videoRef.current.srcObject = null;
    }
  }, []);

  const stopCamera = useCallback(() => {
    releaseMediaTracks();
    setTorchOn(false);
    setTorchSupported(false);
    setCameraActive(false);
  }, [releaseMediaTracks]);

  const [keyWarning, setKeyWarning] = useState<string | null>(null);
  const lastErrorRef = useRef<{ msg: string; at: number }>({ msg: "", at: 0 });

  const emitCode = useCallback(
    (raw: string, method: MetodoLeitura) => {
      const clean = sanitizeBarcodeOrKeyPostel(raw);
      if (!clean) return;
      const now = Date.now();

      if (mode === "NFE_44") {
        const extracted = extractClean44KeyPostel(raw);
        if (!extracted.ok) {
          const phaseError =
            !extracted.hasExcessDigits && extracted.rawDigitsCount < 44
              ? `Etapa 1 ativa (Somente NFs): código com ${extracted.rawDigitsCount} dígito(s) ignorado. Conclua as NFs para bipar itens na Etapa 2.`
              : extracted.error;
          const isSameCameraError =
            method === "CAMERA" &&
            lastErrorRef.current.msg === phaseError &&
            now - lastErrorRef.current.at < 2200;
          if (!isSameCameraError) {
            lastErrorRef.current = { msg: phaseError, at: now };
            setKeyWarning(phaseError);
            if (!isScannerMuted()) {
              playErrorBuzz();
            }
          }
          // Se vier de digitação manual, OCR ou botão simulado, envia para a tela exibir também no banner principal
          if (method !== "CAMERA") {
            triggerHapticTap(15);
            onDetectedRef.current(clean, method);
          }
          return;
        }

        const cleanKey = extracted.chaveLimpa;
        setKeyWarning(null);
        if (
          method === "CAMERA" &&
          lastScanRef.current.code === cleanKey &&
          now - lastScanRef.current.at < 1400
        ) {
          return;
        }
        if (extracted.extractedFromNoise) {
          setOcrMessage(
            `Lei de Postel: ${extracted.rawDigitsCount} dígitos recebidos → chave ${extracted.docInfo.badge} de 44 dígitos extraída automaticamente.`
          );
        }
        lastScanRef.current = { code: cleanKey, at: now };
        triggerHapticTap(15);
        onDetectedRef.current(cleanKey, method);
        return;
      }

      setKeyWarning(null);
      if (
        method === "CAMERA" &&
        lastScanRef.current.code === clean.toUpperCase() &&
        now - lastScanRef.current.at < debounceMs
      ) {
        return;
      }
      lastScanRef.current = { code: clean.toUpperCase(), at: now };
      triggerHapticTap(15);
      onDetectedRef.current(clean, method);
    },
    [mode, debounceMs]
  );

  const startCamera = useCallback(async () => {
    if (disabled || starting) return;
    setCameraError(null);
    setStarting(true);

    if (
      typeof window !== "undefined" &&
      !window.isSecureContext &&
      window.location.hostname !== "localhost"
    ) {
      setCameraError(
        "Câmera bloqueada: navegador exige HTTPS em produção para liberar a câmera."
      );
      setStarting(false);
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        "Este dispositivo/navegador não disponibiliza acesso à câmera via MediaDevices."
      );
      setStarting(false);
      return;
    }

    try {
      const [{ BrowserMultiFormatReader }, { DecodeHintType, BarcodeFormat }] =
        await Promise.all([import("@zxing/browser"), import("@zxing/library")]);

      const hints = new Map();
      hints.set(DecodeHintType.TRY_HARDER, true);
      hints.set(DecodeHintType.POSSIBLE_FORMATS, [
        BarcodeFormat.CODE_128,
        BarcodeFormat.ITF,
        BarcodeFormat.EAN_13,
        BarcodeFormat.CODE_39,
        BarcodeFormat.QR_CODE,
        BarcodeFormat.DATA_MATRIX,
      ]);

      const reader = new BrowserMultiFormatReader(hints, {
        delayBetweenScanAttempts: 180,
      });

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      const videoTrack = stream.getVideoTracks()[0];
      trackRef.current = videoTrack;

      if (videoTrack && typeof videoTrack.getCapabilities === "function") {
        const caps = videoTrack.getCapabilities() as MediaTrackCapabilities & {
          torch?: boolean;
          focusMode?: string[];
        };
        if (caps.torch) setTorchSupported(true);
        if (caps.focusMode && caps.focusMode.includes("continuous")) {
          try {
            await videoTrack.applyConstraints({
              advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet],
            });
          } catch {
            // ignore
          }
        }
      }

      if (!videoRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        setStarting(false);
        return;
      }

      const controls = await reader.decodeFromStream(
        stream,
        videoRef.current,
        (result) => {
          if (result) emitCode(result.getText(), "CAMERA");
        }
      );

      controlsRef.current = controls;
      setCameraActive(true);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Erro ao abrir câmera traseira.";
      setCameraError(
        `Não foi possível iniciar a câmera (${msg}). Use o fallback de foto/OCR ou digitação discreta abaixo.`
      );
      stopCamera();
    } finally {
      setStarting(false);
    }
  }, [disabled, emitCode, starting, stopCamera]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (autoStart && !disabled) {
      timer = setTimeout(() => {
        void startCamera();
      }, 0);
    }
    return () => {
      if (timer) clearTimeout(timer);
      releaseMediaTracks();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleTorch = async () => {
    const track = trackRef.current;
    if (!track || !torchSupported) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
      triggerHapticTap(15);
    } catch {
      setCameraError("Lanterna não suportada por este sensor de câmera.");
    }
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    setScannerMuted(next);
    triggerHapticTap(10);
  };

  const handleImageFallback = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setOcrLoading(true);
    setOcrMessage(null);
    setOcrStepIdx(0);
    const objectUrl = URL.createObjectURL(file);

    try {
      const progressPromise = runLaborIllusionSequence(
        OCR_STEPS.length - 1,
        setOcrStepIdx,
        160
      );

      // 1. Tenta decodificar código de barras na foto com ZXing
      const { BrowserMultiFormatReader } = await import("@zxing/browser");
      const reader = new BrowserMultiFormatReader();
      try {
        const decoded = await reader.decodeFromImageUrl(objectUrl);
        if (decoded?.getText()) {
          await progressPromise;
          setOcrStepIdx(OCR_STEPS.length - 1);
          setOcrMessage(`Código lido pela foto: ${decoded.getText()}`);
          emitCode(decoded.getText(), "OCR_IMAGEM");
          return;
        }
      } catch {
        // segue para OCR
      }

      // 2. Fallback OCR (Tesseract local / endpoint desacoplado)
      const Tesseract = await import("tesseract.js");
      const {
        data: { text },
      } = await Tesseract.recognize(file, "por+eng");

      await progressPromise;
      setOcrStepIdx(OCR_STEPS.length - 1);

      const normalized = sanitizeBarcodeOrKeyPostel(text);
      if (mode === "NFE_44") {
        const extracted = extractClean44KeyPostel(text);
        if (extracted.ok) {
          setOcrMessage(
            extracted.extractedFromNoise
              ? `OCR + Postel: chave ${extracted.docInfo.badge} de 44 dígitos extraída de ${extracted.rawDigitsCount} dígitos.`
              : `OCR extraiu chave ${extracted.docInfo.badge} de 44 dígitos: ${extracted.chaveLimpa}`
          );
          emitCode(extracted.chaveLimpa, "OCR_IMAGEM");
          return;
        }
        if (extracted.hasExcessDigits) {
          setKeyWarning(extracted.error);
          setOcrMessage(extracted.error);
          emitCode(normalized, "OCR_IMAGEM");
          return;
        }
      } else {
        const volMatch =
          normalized.toUpperCase().match(/(?:DS|VOL)-[A-Z0-9-]+/) ||
          normalized.toUpperCase().match(/\b\d{1,3}\/\d{1,3}\b/) ||
          normalized.toUpperCase().match(/\b\d{8,14}\b/) ||
          normalized.toUpperCase().match(/\b[A-Z0-9][A-Z0-9.\-_]{2,20}\b/);
        if (volMatch) {
          setOcrMessage(`OCR extraiu código: ${volMatch[0]}`);
          emitCode(volMatch[0], "OCR_IMAGEM");
          return;
        }
      }

      setOcrMessage(
        `OCR concluído, mas nenhum código padrão foi identificado no texto: "${normalized.slice(0, 70) || "ilegível"}".`
      );
    } catch {
      setOcrMessage(
        "Falha ao processar imagem no fallback OCR. Utilize o fallback discreto manual se a etiqueta estiver rasgada."
      );
    } finally {
      URL.revokeObjectURL(objectUrl);
      setOcrLoading(false);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = sanitizeBarcodeOrKeyPostel(manualCode);
    if (!cleaned) return;
    emitCode(cleaned, "OCR_IMAGEM");
    setManualCode("");
    setShowManualFallback(false);
  };

  const containerBorderClass =
    feedbackTone === "ok"
      ? "border-[#10B981] ring-4 ring-[#10B981]/50 shadow-[0_0_24px_rgba(16,185,129,0.32)]"
      : feedbackTone === "exception"
      ? "border-[#EF4444] ring-4 ring-[#EF4444]/50 shadow-[0_0_20px_rgba(239,68,68,0.28)]"
      : "border-[#E2E8F0] shadow-sm";

  return (
    <div
      className={`rounded-2xl border-2 bg-white overflow-hidden transition-all duration-150 ${containerBorderClass}`}
    >
      {/* Cabeçalho #0B1C26 */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0B1C26] px-4 py-3 text-white">
        <div className="flex items-center gap-2.5">
          <motion.div
            animate={
              cameraActive
                ? { scale: [1, 1.08, 1], opacity: [0.9, 1, 0.9] }
                : undefined
            }
            transition={{ repeat: Infinity, duration: 1.8 }}
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0095EB]/20 text-[#00B4D8]"
          >
            <ScanBarcode className="h-5 w-5" />
          </motion.div>
          <div>
            <h3 className="text-sm font-semibold leading-tight">{title}</h3>
            {subtitle && (
              <p className="text-xs text-slate-300 leading-tight mt-0.5">
                {subtitle}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <TactileButton
            type="button"
            onClick={toggleMute}
            title={muted ? "Ativar som" : "Silenciar som"}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/15 bg-[#132A38] px-2.5 text-xs font-medium text-slate-200 hover:bg-[#132A38]/80"
          >
            {muted ? (
              <VolumeX className="h-4 w-4 text-[#EF4444]" />
            ) : (
              <Volume2 className="h-4 w-4 text-[#10B981]" />
            )}
            <span className="hidden sm:inline">{muted ? "Mudo" : "Som ON"}</span>
          </TactileButton>

          {cameraActive && (
            <TactileButton
              type="button"
              onClick={() => void toggleTorch()}
              disabled={!torchSupported}
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition ${
                torchOn
                  ? "border-[#0095EB] bg-[#0095EB] text-white shadow-[0_0_12px_rgba(0,149,235,0.6)]"
                  : "border-white/15 bg-[#132A38] text-slate-200 disabled:opacity-45"
              }`}
            >
              <motion.span
                animate={torchOn ? { scale: [1, 1.15, 1] } : undefined}
                transition={{ repeat: Infinity, duration: 1.4 }}
              >
                {torchOn ? (
                  <Flashlight className="h-4 w-4" />
                ) : (
                  <FlashlightOff className="h-4 w-4" />
                )}
              </motion.span>
              <span>Lanterna</span>
            </TactileButton>
          )}
        </div>
      </div>

      {keyWarning && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 border-b border-[#EF4444]/40 bg-[#FEE2E2] px-4 py-2.5 text-xs font-bold text-[#991B1B]"
        >
          <span>{keyWarning}</span>
          <button
            type="button"
            onClick={() => setKeyWarning(null)}
            className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-extrabold text-[#991B1B] hover:bg-[#EF4444]/15"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Área da Câmera / Visor */}
      <div className="relative bg-[#0B1C26]">
        <video
          ref={videoRef}
          muted
          playsInline
          className={`w-full object-cover transition-all ${
            cameraActive ? "h-56 sm:h-64 opacity-100" : "h-0 opacity-0"
          }`}
        />

        {cameraActive && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="relative h-28 w-4/5 max-w-sm rounded-xl border-2 border-[#0095EB] shadow-[0_0_0_9999px_rgba(11,28,38,0.52)]">
              <motion.div
                animate={{ y: [-24, 24, -24] }}
                transition={{ repeat: Infinity, duration: 1.8, ease: "easeInOut" }}
                className="absolute inset-x-3 top-1/2 h-0.5 bg-[#00B4D8] shadow-[0_0_10px_#0095EB]"
              />
              <span className="absolute -bottom-6 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-[#0B1C26]/95 px-2.5 py-0.5 text-[11px] font-medium text-[#E6F4FD]">
                {mode === "NFE_44"
                  ? "Aponte apenas para o código de barras da chave (44 dígitos, sem QR Code)"
                  : "Aponte para a etiqueta do volume (foco contínuo ativo)"}
              </span>
            </div>
          </div>
        )}

        {!cameraActive && (
          <div className="flex flex-col items-center justify-center gap-3 px-4 py-6 text-center text-slate-200 bg-[#132A38]/80">
            <motion.div
              animate={{ scale: [1, 1.05, 1] }}
              transition={{ repeat: Infinity, duration: 2.6 }}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-[#0095EB]/20 text-[#00B4D8] ring-1 ring-[#0095EB]/40"
            >
              <Camera className="h-6 w-6" />
            </motion.div>
            <div className="max-w-md space-y-1">
              <p className="text-sm font-semibold text-white">
                Leitor Óptico por Câmera Traseira (HTTPS)
              </p>
              <p className="text-xs text-slate-300">
                Foco automático contínuo, botão de lanterna, feedback sonoro e
                fallback por foto/OCR para etiquetas danificadas.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <TactileButton
                type="button"
                disabled={disabled || starting}
                onClick={() => void startCamera()}
                className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#0095EB] px-4 text-sm font-bold text-white shadow hover:bg-[#007AC2] disabled:opacity-50"
              >
                {starting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Camera className="h-4 w-4" />
                )}
                <span>{starting ? "Iniciando câmera..." : "Ativar Câmera"}</span>
              </TactileButton>

              <TactileButton
                type="button"
                disabled={disabled || ocrLoading}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/15 bg-[#0B1C26] px-3.5 text-xs font-semibold text-[#E6F4FD] hover:bg-[#0B1C26]/80 disabled:opacity-50"
              >
                {ocrLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[#00B4D8]" />
                ) : (
                  <ImageUp className="h-4 w-4 text-[#00B4D8]" />
                )}
                <span>Foto / OCR Etiqueta Danificada</span>
              </TactileButton>
            </div>

            {/* Fallback discreto solicitado para etiqueta danificada */}
            <button
              type="button"
              onClick={() => setShowManualFallback((v) => !v)}
              className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 underline-offset-2 hover:text-[#E6F4FD] hover:underline"
            >
              <Keyboard className="h-3 w-3" />
              <span>Digitar código manualmente (apenas etiqueta danificada)</span>
            </button>
          </div>
        )}

        {cameraActive && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-[#0B1C26] px-3 py-2">
            <TactileButton
              type="button"
              onClick={stopCamera}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#132A38] px-3 py-1.5 text-xs font-medium text-slate-200"
            >
              <CameraOff className="h-3.5 w-3.5" />
              <span>Pausar Câmera</span>
            </TactileButton>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowManualFallback((v) => !v)}
                className="text-[11px] text-slate-400 hover:text-white underline"
              >
                Digitar código
              </button>
              <TactileButton
                type="button"
                disabled={disabled || ocrLoading}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#132A38] px-3 py-1.5 text-xs font-medium text-[#E6F4FD]"
              >
                <ImageUp className="h-3.5 w-3.5 text-[#00B4D8]" />
                <span>Foto / OCR</span>
              </TactileButton>
            </div>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => void handleImageFallback(e)}
        />
      </div>

      {/* Fallback discreto de digitação manual (etiqueta danificada) */}
      {showManualFallback && (
        <form
          onSubmit={handleManualSubmit}
          className="flex flex-wrap items-center gap-2 border-t border-[#E2E8F0] bg-[#F4F7F9] px-4 py-3"
        >
          <input
            type="text"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            placeholder={
              mode === "NFE_44"
                ? "Digite ou cole os 44 dígitos (NF-e 55, CT-e 57 ou MDF-e 58)..."
                : "Código da etiqueta danificada (ex.: DS-512840-03)"
            }
            className="h-9 flex-1 min-w-[200px] rounded-xl border border-[#E2E8F0] bg-white px-3 font-mono text-xs text-[#0B1C26] outline-none focus:border-[#0095EB]"
          />
          <TactileButton
            type="submit"
            className="h-9 rounded-xl bg-[#0095EB] px-3.5 text-xs font-bold text-white hover:bg-[#007AC2]"
          >
            Validar Código
          </TactileButton>
        </form>
      )}

      {/* Labor Illusion durante OCR */}
      {ocrLoading && (
        <div className="border-t border-[#E2E8F0] p-3">
          <LaborIllusionProgress
            title="Leitura Óptica de Etiqueta (OCR)"
            steps={OCR_STEPS}
            currentStepIndex={ocrStepIdx}
          />
        </div>
      )}

      {/* Mensagens de câmera ou OCR */}
      {(cameraError || ocrMessage) && (
        <div className="border-t border-[#E2E8F0] bg-[#E6F4FD]/60 px-4 py-2.5 text-xs text-[#0B1C26]">
          {cameraError && (
            <p className="font-semibold text-[#EF4444]">{cameraError}</p>
          )}
          {ocrMessage && <p className="mt-0.5 text-[#0B1C26]">{ocrMessage}</p>}
        </div>
      )}

      {/* Gaveta de Simulação para Validação do Protótipo */}
      {simulatedOptions.length > 0 && (
        <div className="border-t border-[#E2E8F0] bg-[#F4F7F9] px-4 py-3">
          <button
            type="button"
            onClick={() => setShowSimulator((s) => !s)}
            className="flex w-full items-center justify-between text-left text-xs font-semibold text-[#0B1C26]"
          >
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-[#0095EB]" />
              Simulador de Leitura Óptica (Validação do Protótipo)
            </span>
            <span className="text-[11px] font-medium text-[#64748B]">
              {showSimulator ? "Ocultar" : "Mostrar"}
            </span>
          </button>

          {showSimulator && (
            <div className="mt-2.5 flex flex-wrap gap-2">
              {simulatedOptions.map((opt) => {
                const toneCls =
                  opt.tone === "danger"
                    ? "border-[#EF4444]/40 bg-[#FEE2E2] text-[#991B1B] hover:bg-[#FEE2E2]/80"
                    : opt.tone === "warning"
                    ? "border-[#F59E0B]/40 bg-[#FEF3C7] text-[#92400E] hover:bg-[#FEF3C7]/80"
                    : "border-[#E2E8F0] bg-white text-[#0B1C26] hover:border-[#0095EB]/50 hover:bg-[#E6F4FD]/50";
                return (
                  <TactileButton
                    key={`${opt.code}-${opt.label}`}
                    type="button"
                    disabled={disabled}
                    onClick={() => emitCode(opt.code, "TESTE_SIMULADO")}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium shadow-2xs transition disabled:opacity-50 ${toneCls}`}
                  >
                    <span>{opt.label}</span>
                    {opt.badge && (
                      <span className="rounded bg-[#0B1C26]/10 px-1.5 py-0.5 font-mono text-[10px]">
                        {opt.badge}
                      </span>
                    )}
                  </TactileButton>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
