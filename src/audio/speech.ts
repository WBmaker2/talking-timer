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

/**
 * Priority: a locally installed Korean voice, then any Korean voice.
 * Returning null means TTS is disabled and the app falls back to chime + screen.
 */
export function selectKoreanVoice(
  voices: readonly SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
  const korean = voices.filter(isKoreanVoice);
  if (korean.length === 0) return null;
  return korean.find((voice) => voice.localService === true) ?? korean[0] ?? null;
}

export class SpeechService {
  private synth: SpeechSynthesis | null;
  private status: VoiceStatus = "checking";
  private listeners = new Set<(status: VoiceStatus) => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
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
          this.setStatus(this.getSelectedVoice() ? "ready" : "unavailable");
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

  private getSelectedVoice(): SpeechSynthesisVoice | null {
    return selectKoreanVoice(this.getVoices());
  }

  private clearTimer(): void {
    if (this.timer != null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private refreshVoices(): void {
    if (!this.synth) return;
    const voice = this.getSelectedVoice();
    if (voice) {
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
  speak(text: string, rate: VoiceRate): boolean {
    if (!this.synth || !text) return false;
    if (this.status === "checking") this.refreshVoices();
    if (this.status !== "ready") return false;

    const voice = this.getSelectedVoice();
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
