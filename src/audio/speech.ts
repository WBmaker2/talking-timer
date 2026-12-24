import type { VoiceRate } from "../domain/types";

export type VoiceStatus = "checking" | "ready" | "unavailable";

export const KOREAN_VOICE_WAIT_MS = 700;

function getSpeechSynthesis(): SpeechSynthesis | null {
  if (typeof window === "undefined") return null;
  try {
    return window.speechSynthesis ?? null;
  } catch {
    return null;
  }
}

function isKoreanVoice(voice: SpeechSynthesisVoice): boolean {
  return typeof voice.lang === "string" && voice.lang.toLowerCase().startsWith("ko");
}

export function sortKoreanVoices(
  voices: readonly SpeechSynthesisVoice[],
): SpeechSynthesisVoice[] {
  return voices
    .filter(isKoreanVoice)
    .slice()
    .sort((a, b) => {
      const localDelta = Number(b.localService === true) - Number(a.localService === true);
      if (localDelta !== 0) return localDelta;
      const nameDelta = String(a.name ?? "").localeCompare(String(b.name ?? ""), "ko");
      if (nameDelta !== 0) return nameDelta;
      return String(a.voiceURI ?? "").localeCompare(String(b.voiceURI ?? ""));
    });
}

/**
 * Priority:
 * 1. the teacher's preferred Korean voice (when it is still installed)
 * 2. a locally installed Korean voice
 * 3. any Korean voice
 * 4. null → TTS disabled, fall back to chime + captions
 */
export function selectKoreanVoice(
  voices: readonly SpeechSynthesisVoice[],
  preferredVoiceURI: string | null = null,
): SpeechSynthesisVoice | null {
  const korean = voices.filter(isKoreanVoice);
  if (korean.length === 0) return null;
  if (preferredVoiceURI) {
    const preferred = korean.find(
      (voice) => voice.voiceURI === preferredVoiceURI,
    );
    if (preferred) return preferred;
  }
  return korean.find((voice) => voice.localService === true) ?? korean[0] ?? null;
}

export class SpeechService {
  private synth: SpeechSynthesis | null;
  private status: VoiceStatus = "checking";
  private readonly listeners = new Set<(status: VoiceStatus) => void>();
  private readonly voiceListeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private voiceSignature = "";
  private readonly onVoicesChanged = (): void => this.refreshVoices();

  constructor(private readonly waitMs: number = KOREAN_VOICE_WAIT_MS) {
    this.synth = getSpeechSynthesis();
    const UtteranceCtor =
      typeof window !== "undefined" ? window.SpeechSynthesisUtterance : undefined;

    if (!this.synth || typeof UtteranceCtor !== "function") {
      this.status = "unavailable";
      return;
    }

    try {
      this.synth.addEventListener("voiceschanged", this.onVoicesChanged);
    } catch {
      try {
        this.synth.onvoiceschanged = this.onVoicesChanged;
      } catch {
        // The voice list is still polled whenever we speak or wait.
      }
    }

    this.refreshVoices();

    if (this.status === "checking") {
      this.timer = setTimeout(() => {
        this.timer = null;
        if (this.status === "checking") {
          this.refreshVoices();
          if (this.status === "checking") this.setStatus("unavailable");
        }
      }, this.waitMs);
    }
  }

  getStatus(): VoiceStatus {
    return this.status;
  }

  subscribe(listener: (status: VoiceStatus) => void): () => void {
    this.listeners.add(listener);
    listener(this.status);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Notifies when the Korean voice list changes (including the first load). */
  subscribeVoices(listener: () => void): () => void {
    this.voiceListeners.add(listener);
    listener();
    return () => {
      this.voiceListeners.delete(listener);
    };
  }

  private setStatus(status: VoiceStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.listeners.forEach((listener) => listener(status));
  }

  private getVoices(): SpeechSynthesisVoice[] {
    if (!this.synth) return [];
    try {
      const voices = this.synth.getVoices();
      return Array.isArray(voices) ? voices : [];
    } catch {
      return [];
    }
  }

  /** Korean voices only, locally installed voices first, then by name. */
  getKoreanVoices(): SpeechSynthesisVoice[] {
    return sortKoreanVoices(this.getVoices());
  }

  getSelectedVoice(
    preferredVoiceURI: string | null = null,
  ): SpeechSynthesisVoice | null {
    return selectKoreanVoice(this.getVoices(), preferredVoiceURI);
  }

  private clearTimer(): void {
    if (this.timer != null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private voiceListSignature(voices: readonly SpeechSynthesisVoice[]): string {
    return voices
      .map(
        (voice) =>
          `${voice.voiceURI}|${voice.name}|${voice.lang}|${voice.localService === true ? "local" : "online"}`,
      )
      .join(";");
  }

  private refreshVoices(): void {
    if (!this.synth) return;
    const korean = this.getKoreanVoices();
    const signature = this.voiceListSignature(korean);
    if (signature !== this.voiceSignature) {
      this.voiceSignature = signature;
      this.voiceListeners.forEach((listener) => listener());
    }

    if (korean.length > 0) {
      this.clearTimer();
      this.setStatus("ready");
    } else if (this.status === "ready") {
      this.setStatus("unavailable");
    }
  }

  /**
   * Speaks exactly one sentence. The previous sentence is cancelled first so
   * announcements never queue up or overlap.
   */
  speak(
    text: string,
    rate: VoiceRate,
    preferredVoiceURI: string | null = null,
  ): boolean {
    if (!this.synth || !text) return false;
    this.refreshVoices();
    if (this.status !== "ready") return false;

    const voice = this.getSelectedVoice(preferredVoiceURI);
    if (!voice) {
      this.clearTimer();
      this.setStatus("unavailable");
      return false;
    }

    const UtteranceCtor = window.SpeechSynthesisUtterance;
    if (typeof UtteranceCtor !== "function") {
      this.setStatus("unavailable");
      return false;
    }

    try {
      this.synth.cancel();
      const utterance = new UtteranceCtor(text);
      utterance.lang = "ko-KR";
      utterance.rate = rate;
      utterance.pitch = 1.0;
      utterance.volume = 1.0;
      utterance.voice = voice;
      this.synth.speak(utterance);
      return true;
    } catch {
      return false;
    }
  }

  cancel(): void {
    if (!this.synth) return;
    try {
      this.synth.cancel();
    } catch {
      // Ignore cancellation failure.
    }
  }
}
