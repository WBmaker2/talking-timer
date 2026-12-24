import type { ChimePattern, FocusSound } from "../domain/types";

export type NoiseType = Exclude<FocusSound, "none">;

export const FOCUS_FADE_SECONDS = 0.3;
export const FOCUS_BUFFER_SECONDS = 2;
export const PREVIEW_FOCUS_DURATION_MS = 4000;
/** Focus bed gain multiplier while an announcement is being spoken. */
export const FOCUS_DUCK_FACTOR = 0.3;
export const DEFAULT_CHIME_VOLUME = 70;

type AudioContextConstructor = typeof AudioContext;

interface FocusLayer {
  type: NoiseType;
  source: AudioBufferSourceNode;
  gain: GainNode;
  filter: BiquadFilterNode | null;
  lfo: OscillatorNode | null;
  lfoGain: GainNode | null;
}

function getAudioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as typeof window & { webkitAudioContext?: AudioContextConstructor };
  return window.AudioContext ?? w.webkitAudioContext ?? null;
}

export function clampVolume(volumePercent: number): number {
  if (!Number.isFinite(volumePercent)) return 0;
  return Math.min(100, Math.max(0, volumePercent));
}

/** Peak-normalised so different noise colours start at a comparable level. */
function shapeLoop(
  raw: Float32Array,
  total: number,
  fade: number,
): Float32Array {
  const out = new Float32Array(total);
  let peak = 0;
  for (let i = 0; i < total; i += 1) {
    const value =
      i < fade && fade > 0
        ? (raw[total + i] as number) * (1 - i / fade) +
          (raw[i] as number) * (i / fade)
        : (raw[i] as number);
    out[i] = value;
    const magnitude = Math.abs(value);
    if (magnitude > peak) peak = magnitude;
  }
  if (peak > 0) {
    const scale = 0.85 / peak;
    for (let i = 0; i < total; i += 1) {
      out[i] = (out[i] as number) * scale;
    }
  }
  return out;
}

function fillPink(raw: Float32Array, random: () => number): void {
  // Paul Kellet's refined 1/f filter.
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const white = random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    raw[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    b6 = white * 0.115926;
  }
}

function fillBrown(raw: Float32Array, random: () => number): void {
  let last = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const white = random() * 2 - 1;
    last = (last + 0.02 * white) / 1.02;
    raw[i] = last * 3.5;
  }
}

/**
 * Synthesises a seamless noise loop as mono float samples. Pink and rain are
 * intentionally built from the same spectrum here; the rain colour comes from
 * the band-pass filter and slow LFO applied to the live Web Audio graph.
 */
export function generateNoiseSamples(
  type: NoiseType,
  length: number,
  random: () => number = Math.random,
  sampleRate = 44_100,
): Float32Array {
  const total = Math.max(1, Math.floor(length));
  const fade = Math.min(Math.floor(sampleRate * 0.05), Math.floor(total / 4));
  const raw = new Float32Array(total + fade);

  if (type === "white") {
    for (let i = 0; i < raw.length; i += 1) raw[i] = random() * 2 - 1;
  } else if (type === "brown") {
    fillBrown(raw, random);
  } else {
    // pink and rain share the pink source spectrum
    fillPink(raw, random);
  }

  return shapeLoop(raw, total, fade);
}

/**
 * Focus level curve. Volume is squared-ish so the 0–100 slider feels even,
 * and each noise colour has its own ceiling so rain (filtered, quieter) stays
 * audible without white noise becoming harsh.
 */
export function focusGainFor(type: NoiseType, volumePercent: number): number {
  const volume = clampVolume(volumePercent) / 100;
  const curve = Math.pow(volume, 1.4);
  const ceilings: Record<NoiseType, number> = {
    white: 0.28,
    pink: 0.4,
    brown: 0.55,
    rain: 0.75,
  };
  return curve * ceilings[type];
}

/**
 * Chime master gain for a 0–100 volume. 70% maps to 0.322 (the v1/v2 fixed
 * chime gain was 0.32), so default loudness stays the same.
 */
export function chimeGainFor(volumePercent: number): number {
  return 0.46 * (clampVolume(volumePercent) / 100);
}

/** Focus bed gain at a given volume, lowered while an announcement plays. */
export function focusGainWithDuck(
  type: NoiseType,
  volumePercent: number,
  ducked: boolean,
): number {
  return focusGainFor(type, volumePercent) * (ducked ? FOCUS_DUCK_FACTOR : 1);
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private chimeGain: GainNode | null = null;
  private layer: FocusLayer | null = null;
  private previewLayer: FocusLayer | null = null;
  private previewTimer: ReturnType<typeof setTimeout> | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private volume = 40;
  private chimeVolume = DEFAULT_CHIME_VOLUME;
  private ducked = false;

  isSupported(): boolean {
    return getAudioContextConstructor() !== null;
  }

  getFocusType(): NoiseType | null {
    return this.layer?.type ?? null;
  }

  isFocusActive(): boolean {
    return this.layer !== null;
  }

  getChimeVolume(): number {
    return this.chimeVolume;
  }

  /** Sets the chime master volume (0–100). Takes effect immediately. */
  setChimeVolume(volumePercent: number): void {
    this.chimeVolume = clampVolume(volumePercent);
    if (this.chimeGain) {
      try {
        this.chimeGain.gain.value = chimeGainFor(this.chimeVolume);
      } catch {
        // Ignore gain automation failures.
      }
    }
  }

  /**
   * Lowers (or restores) the live focus bed while an announcement speaks so
   * the voice stays intelligible over the noise.
   */
  duckFocus(ducked: boolean): void {
    if (this.ducked === ducked) return;
    this.ducked = ducked;
    const layer = this.layer;
    const ctx = this.ctx;
    if (!layer || !ctx) return;
    this.rampFocusGain(layer, ducked ? 0.15 : FOCUS_FADE_SECONDS);
  }

  private rampFocusGain(layer: FocusLayer, seconds: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const target = focusGainWithDuck(layer.type, this.volume, this.ducked);
    const now = ctx.currentTime;
    try {
      const param = layer.gain.gain;
      if (typeof param.cancelAndHoldAtTime === "function") {
        param.cancelAndHoldAtTime(now);
      } else {
        param.cancelScheduledValues(now);
      }
      param.linearRampToValueAtTime(target, now + seconds);
    } catch {
      // Ignore automation errors.
    }
  }

  getContextState(): AudioContextState | "uninitialized" | "unsupported" {
    if (!this.ctx) return this.isSupported() ? "uninitialized" : "unsupported";
    return this.ctx.state;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = getAudioContextConstructor();
    if (!Ctor) return null;
    try {
      const ctx = new Ctor();
      this.ctx = ctx;
      const chimeGain = ctx.createGain();
      chimeGain.gain.value = chimeGainFor(this.chimeVolume);
      chimeGain.connect(ctx.destination);
      this.chimeGain = chimeGain;
      return ctx;
    } catch {
      this.ctx = null;
      this.chimeGain = null;
      return null;
    }
  }

  /** Call from a user gesture so autoplay policies allow sound later. */
  async unlock(): Promise<boolean> {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    try {
      // Safari can report "interrupted" instead of "suspended"; try to resume
      // whenever the context is not yet running.
      if (ctx.state !== "running") await ctx.resume();
      return ctx.state === "running";
    } catch {
      return false;
    }
  }

  private ensureBuffer(type: NoiseType, ctx: AudioContext): AudioBuffer | null {
    const length = Math.floor(ctx.sampleRate * FOCUS_BUFFER_SECONDS);
    const key = `${type}:${ctx.sampleRate}:${length}`;
    const cached = this.buffers.get(key);
    if (cached) return cached;

    try {
      const samples = generateNoiseSamples(type, length, Math.random, ctx.sampleRate);
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
      this.buffers.set(key, buffer);
      return buffer;
    } catch {
      return null;
    }
  }

  private createFocusLayer(
    type: NoiseType,
    volumePercent: number,
  ): FocusLayer | null {
    const ctx = this.ensureContext();
    if (!ctx) return null;
    const buffer = this.ensureBuffer(type, ctx);
    if (!buffer) return null;

    try {
      const now = ctx.currentTime;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;

      const gain = ctx.createGain();
      const target = focusGainWithDuck(type, volumePercent, this.ducked);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(target, now + FOCUS_FADE_SECONDS);

      let filter: BiquadFilterNode | null = null;
      let lfo: OscillatorNode | null = null;
      let lfoGain: GainNode | null = null;

      if (type === "rain") {
        filter = ctx.createBiquadFilter();
        filter.type = "bandpass";
        filter.frequency.value = 1700;
        filter.Q.value = 0.55;

        // Slow 0.16 Hz sweep gives the filtered noise a soft, breathing
        // rainfall quality without needing a single audio asset.
        lfo = ctx.createOscillator();
        lfo.type = "sine";
        lfo.frequency.value = 0.16;
        lfoGain = ctx.createGain();
        lfoGain.gain.value = 420;
        lfo.connect(lfoGain);
        lfoGain.connect(filter.frequency);

        source.connect(filter);
        filter.connect(gain);
      } else {
        source.connect(gain);
      }

      gain.connect(ctx.destination);
      source.start(now);
      lfo?.start(now);

      const layer: FocusLayer = { type, source, gain, filter, lfo, lfoGain };
      source.onended = () => this.disconnectLayer(layer);
      return layer;
    } catch {
      // Audio failure must never stop the timer.
      return null;
    }
  }

  startFocus(type: NoiseType, volumePercent: number): void {
    this.volume = clampVolume(volumePercent);
    const ctx = this.ensureContext();
    if (!ctx) return;
    void this.unlock();

    if (this.layer?.type === type) {
      this.setFocusVolume(this.volume);
      return;
    }

    // Switching colours fades the old bed out while the new one fades in.
    this.stopFocus(true);
    this.ducked = false;

    const layer = this.createFocusLayer(type, this.volume);
    if (layer) this.layer = layer;
  }

  /**
   * Plays a short, independent focus-sound sample for the Settings preview.
   * It never touches the live timer focus layer and stops automatically.
   */
  previewFocus(
    type: NoiseType,
    volumePercent: number,
    durationMs: number = PREVIEW_FOCUS_DURATION_MS,
  ): void {
    this.stopPreview(true);
    const ctx = this.ensureContext();
    if (!ctx) return;
    void this.unlock();
    const layer = this.createFocusLayer(type, volumePercent);
    if (!layer) return;
    this.previewLayer = layer;
    this.previewTimer = setTimeout(() => {
      this.previewTimer = null;
      if (this.previewLayer === layer) {
        this.previewLayer = null;
        this.scheduleStop(layer, true);
      }
    }, Math.max(50, durationMs));
  }

  stopPreview(fade = true): void {
    if (this.previewTimer != null) {
      clearTimeout(this.previewTimer);
      this.previewTimer = null;
    }
    const layer = this.previewLayer;
    this.previewLayer = null;
    if (layer) this.scheduleStop(layer, fade);
  }

  stopFocus(fade = true): void {
    this.ducked = false;
    const layer = this.layer;
    if (!layer) return;
    this.layer = null;
    this.scheduleStop(layer, fade);
  }

  private scheduleStop(layer: FocusLayer, fade: boolean): void {
    const ctx = this.ctx;
    if (!ctx) {
      this.disconnectLayer(layer);
      return;
    }
    const now = ctx.currentTime;
    const canFade = fade && ctx.state === "running";
    const stopAt = canFade ? now + FOCUS_FADE_SECONDS : now;
    try {
      const param = layer.gain.gain;
      if (canFade) {
        if (typeof param.cancelAndHoldAtTime === "function") {
          param.cancelAndHoldAtTime(now);
        } else {
          param.cancelScheduledValues(now);
          param.setValueAtTime(Math.max(param.value, 0.0001), now);
        }
        param.linearRampToValueAtTime(0.0001, stopAt);
      } else {
        param.cancelScheduledValues(now);
        param.setValueAtTime(0, now);
      }
      layer.source.stop(stopAt);
      layer.lfo?.stop(stopAt);
    } catch {
      this.disconnectLayer(layer);
      return;
    }
    if (!canFade) this.disconnectLayer(layer);
  }

  private disconnectLayer(layer: FocusLayer): void {
    try {
      layer.source.disconnect();
      layer.gain.disconnect();
      layer.filter?.disconnect();
      layer.lfo?.disconnect();
      layer.lfoGain?.disconnect();
    } catch {
      // Already disconnected.
    }
  }

  setFocusVolume(volumePercent: number): void {
    this.volume = clampVolume(volumePercent);
    const layer = this.layer;
    if (!layer || !this.ctx) return;
    this.rampFocusGain(layer, 0.08);
  }

  /**
   * Starts the end chime. "double" plays two rising pairs, "triple" plays
   * three pairs. Each note is a sine tone (880 Hz → 1320 Hz, 0.18 s each).
   * Returns false when Web Audio is unavailable.
   */
  playChime(pattern: ChimePattern = "double"): boolean {
    const ctx = this.ensureContext();
    if (!ctx || !this.chimeGain) return false;
    void this.unlock();

    const base = ctx.currentTime + 0.02;
    const pairs = pattern === "triple" ? 3 : 2;
    const notes: number[] = [];
    for (let pair = 0; pair < pairs; pair += 1) notes.push(880, 1320);
    const step = 0.22;
    try {
      notes.forEach((frequency, index) => {
        const start = base + index * step;
        const oscillator = ctx.createOscillator();
        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(frequency, start);

        const envelope = ctx.createGain();
        envelope.gain.setValueAtTime(0.0001, start);
        envelope.gain.linearRampToValueAtTime(0.9, start + 0.02);
        envelope.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);

        oscillator.connect(envelope);
        envelope.connect(this.chimeGain as GainNode);
        oscillator.start(start);
        oscillator.stop(start + 0.2);
      });
      return true;
    } catch {
      return false;
    }
  }

  /** Tab hidden: stop sound previews/focus immediately and suspend the context. */
  pageHidden(): void {
    this.stopFocus(false);
    this.stopPreview(false);
    const ctx = this.ctx;
    if (ctx && ctx.state === "running") {
      void ctx.suspend().catch(() => undefined);
    }
  }
}
