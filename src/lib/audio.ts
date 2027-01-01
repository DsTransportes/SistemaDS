// Feedback sonoro imediato via Web Audio API (sem dependência de arquivos externos)

let sharedAudioCtx: AudioContext | null = null;
let audioMuted = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (audioMuted) return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === "suspended") {
    void sharedAudioCtx.resume();
  }
  return sharedAudioCtx;
}

export function setScannerMuted(muted: boolean): void {
  audioMuted = muted;
}

export function isScannerMuted(): boolean {
  return audioMuted;
}

function playTone(
  freq: number,
  durationMs: number,
  type: OscillatorType = "sine",
  delayMs = 0,
  volume = 0.22
): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const start = ctx.currentTime + delayMs / 1000;
  const end = start + durationMs / 1000;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);

  gain.gain.setValueAtTime(0.001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.001, end);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(end + 0.02);
}

/** Bipagem confirmada (sucesso simples) */
export function playSuccessBeep(): void {
  playTone(1320, 95, "triangle", 0, 0.25);
  playTone(1760, 110, "triangle", 90, 0.22);
}

/** NF 100% completa (fanfarra curta ascendente) */
export function playNfCompleteChime(): void {
  playTone(880, 110, "triangle", 0, 0.25);
  playTone(1174.66, 110, "triangle", 110, 0.25);
  playTone(1567.98, 220, "triangle", 220, 0.28);
}

/** Erro, etiqueta inválida ou duplicidade antifraude */
export function playErrorBuzz(): void {
  playTone(210, 160, "sawtooth", 0, 0.25);
  playTone(165, 240, "sawtooth", 180, 0.28);
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    navigator.vibrate([120, 60, 180]);
  }
}

/** Bip agudo e ultra-rápido para leitura contínua Etapa E6 (OK) */
export function playE6SuccessBeep(): void {
  playTone(1975.53, 65, "triangle", 0, 0.26);
  playTone(2489.02, 75, "triangle", 60, 0.22);
}

/** Som grave de alerta rápido para exceção na Etapa E6 (sem entrada / saldo zerado) */
export function playE6ExceptionBuzz(): void {
  playTone(155, 130, "sawtooth", 0, 0.26);
  playTone(115, 160, "sawtooth", 110, 0.28);
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    navigator.vibrate([90, 40, 120]);
  }
}

/** Confirmação suave de estorno auditável (Desfazer último bip) */
export function playE6UndoTone(): void {
  playTone(659.25, 70, "sine", 0, 0.2);
  playTone(493.88, 95, "sine", 70, 0.18);
}
