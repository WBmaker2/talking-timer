import { test as base, expect, type Page } from "@playwright/test";

/** 2026-12-24 14:00 local time: a predictable anchor for fake-clock tests. */
export const START_TIME = new Date(2026, 11, 24, 14, 0, 0).getTime();

export type SpeechMode = "ko" | "multi" | "empty" | "unsupported";

export interface SpeechState {
  spoken: string[];
  cancels: number[];
  last: {
    text: string;
    lang: string;
    rate: number;
    pitch: number;
    volume: number;
    voice: string | null;
    voiceURI: string | null;
  } | null;
}

export interface AudioSpyState {
  oscillatorsCreated: number;
  oscillatorsStarted: number;
  bufferSourcesCreated: number;
  bufferStarts: number;
  bufferStops: number;
  suspends: number;
  resumes: number;
}

/**
 * Test fixture that fails a test on uncaught page errors or Content Security
 * Policy violations. This keeps the strict production CSP honest in E2E.
 */
export const test = base.extend({
  page: async ({ page }, use) => {
    const problems: string[] = [];
    page.on("pageerror", (error) => {
      problems.push(`pageerror: ${error.message}`);
    });
    page.on("console", (message) => {
      const text = message.text();
      if (
        message.type() === "error" &&
        /Content Security Policy|Refused to/i.test(text)
      ) {
        problems.push(`console: ${text}`);
      }
    });

    await use(page);

    expect(problems, `Browser errors:\n${problems.join("\n")}`).toEqual([]);
  },
});

export { expect };

/**
 * Stubs Web Speech API so tests can assert exactly what would be spoken.
 * By default each utterance fires `onend` synchronously (like an instant
 * speech engine) so chimes deferred until after speech still fire at the
 * expected moment. Pass `autoEnd = false` and call `endLastSpeech(page)` to
 * control when the sentence finishes.
 */
export async function installSpeechStub(
  page: Page,
  mode: SpeechMode = "ko",
  localService = true,
  autoEnd = true,
): Promise<void> {
  await page.addInitScript(
    ({ speechMode, isLocal, autoEndSpeech }) => {
      const w = window as any;
      const state: {
        spoken: string[];
        cancels: number[];
        last: {
          text: string;
          lang: string;
          rate: number;
          pitch: number;
          volume: number;
          voice: string | null;
          voiceURI: string | null;
        } | null;
      } = { spoken: [], cancels: [], last: null };
      w.__speech = state;
      const runtime: { lastUtterance: { onend?: ((event: unknown) => void) | null } | null } = {
        lastUtterance: null,
      };
      w.__speechRuntime = runtime;
      w.__endLastSpeech = () => {
        const utterance = runtime.lastUtterance;
        runtime.lastUtterance = null;
        if (utterance && typeof utterance.onend === "function") {
          utterance.onend({ type: "end" });
        }
      };

      const define = (key: string, value: unknown): void => {
        try {
          Object.defineProperty(w, key, {
            value,
            configurable: true,
            writable: true,
          });
        } catch {
          w[key] = value;
        }
      };

      if (speechMode === "unsupported") {
        define("speechSynthesis", undefined);
        define("SpeechSynthesisUtterance", undefined);
        return;
      }

      const voices =
        speechMode === "ko"
          ? [
              {
                lang: "ko-KR",
                name: "테스트 한국어 음성",
                localService: isLocal,
                default: true,
                voiceURI: "test-ko",
              },
            ]
          : speechMode === "multi"
            ? [
                {
                  lang: "ko-KR",
                  name: "온라인 한국어 음성",
                  localService: false,
                  default: false,
                  voiceURI: "ko-online",
                },
                {
                  lang: "ko-KR",
                  name: "기기에 저장된 한국어 음성",
                  localService: true,
                  default: true,
                  voiceURI: "ko-local",
                },
              ]
            : [];

      const listeners: Record<string, Array<() => void>> = {};
      const synth = {
        getVoices: () => voices,
        speak: (utterance: any) => {
          state.spoken.push(utterance.text);
          state.last = {
            text: utterance.text,
            lang: utterance.lang,
            rate: utterance.rate,
            pitch: utterance.pitch,
            volume: utterance.volume,
            voice: utterance.voice?.name ?? null,
            voiceURI: utterance.voice?.voiceURI ?? null,
          };
          runtime.lastUtterance = utterance;
          if (autoEndSpeech && typeof utterance.onend === "function") {
            runtime.lastUtterance = null;
            utterance.onend({ type: "end" });
          }
        },
        cancel: () => {
          state.cancels.push(Date.now());
        },
        addEventListener: (type: string, callback: () => void) => {
          (listeners[type] ??= []).push(callback);
        },
        removeEventListener: (type: string, callback: () => void) => {
          listeners[type] = (listeners[type] ?? []).filter((fn) => fn !== callback);
        },
        _emitVoicesChanged: () => {
          for (const callback of listeners.voiceschanged ?? []) callback();
        },
      };

      class FakeUtterance {
        text: string;
        lang = "";
        rate = 1;
        pitch = 1;
        volume = 1;
        voice: unknown = null;
        onstart: ((event: unknown) => void) | null = null;
        onend: ((event: unknown) => void) | null = null;
        onerror: ((event: unknown) => void) | null = null;
        constructor(text = "") {
          this.text = text;
        }
      }

      define("speechSynthesis", synth);
      define("SpeechSynthesisUtterance", FakeUtterance);
    },
    { speechMode: mode, isLocal: localService, autoEndSpeech: autoEnd },
  );
}

/** Finishes the most recent utterance (only useful with autoEnd disabled). */
export async function endLastSpeech(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as any).__endLastSpeech?.();
  });
}

/** Counts Web Audio source/oscillator starts without changing real audio. */
export async function installAudioSpy(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as any;
    const spy = {
      oscillatorsCreated: 0,
      oscillatorsStarted: 0,
      bufferSourcesCreated: 0,
      bufferStarts: 0,
      bufferStops: 0,
      suspends: 0,
      resumes: 0,
    };
    w.__audioSpy = spy;

    const AC = w.AudioContext || w.webkitAudioContext;
    if (!AC) return;

    const patch = (
      target: any,
      key: string,
      after: (result: any) => void,
    ): void => {
      const original = target?.[key];
      if (typeof original !== "function") return;
      target[key] = function (this: unknown, ...args: unknown[]) {
        const result = original.apply(this, args);
        after(result);
        return result;
      };
    };

    patch(AC.prototype, "createOscillator", () => {
      spy.oscillatorsCreated += 1;
    });
    patch(AC.prototype, "createBufferSource", () => {
      spy.bufferSourcesCreated += 1;
    });
    patch(AC.prototype, "suspend", () => {
      spy.suspends += 1;
    });
    patch(AC.prototype, "resume", () => {
      spy.resumes += 1;
    });
    patch(w.OscillatorNode?.prototype, "start", () => {
      spy.oscillatorsStarted += 1;
    });
    patch(w.AudioBufferSourceNode?.prototype, "start", () => {
      spy.bufferStarts += 1;
    });
    patch(w.AudioBufferSourceNode?.prototype, "stop", () => {
      spy.bufferStops += 1;
    });
  });
}

export interface PrepareOptions {
  speech?: SpeechMode | null;
  localService?: boolean;
  /** Whether the speech stub fires onend synchronously (default true). */
  speechAutoEnd?: boolean;
  audio?: boolean;
  clock?: boolean;
}

/** Registers stubs (and optionally the fake clock) before the page loads. */
export async function preparePage(
  page: Page,
  options: PrepareOptions = {},
): Promise<void> {
  if (options.speech !== null) {
    await installSpeechStub(
      page,
      options.speech ?? "ko",
      options.localService ?? true,
      options.speechAutoEnd ?? true,
    );
  }
  if (options.audio ?? true) {
    await installAudioSpy(page);
  }
  if (options.clock) {
    await page.clock.install({ time: START_TIME });
  }
}

export async function readSpeech(page: Page): Promise<SpeechState> {
  return page.evaluate(() => (window as any).__speech);
}

export async function readAudio(page: Page): Promise<AudioSpyState> {
  return page.evaluate(() => (window as any).__audioSpy);
}

/** Synthesises a tab visibility change without needing a second tab. */
export async function setDocumentVisibility(
  page: Page,
  state: "hidden" | "visible",
): Promise<void> {
  await page.evaluate((nextState) => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => nextState,
    });
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => nextState === "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

export function countOccurrences(items: readonly string[], text: string): number {
  return items.filter((item) => item === text).length;
}

/** Writes a partial settings object into localStorage before the app boots. */
export async function seedSettings(
  page: Page,
  patch: Record<string, unknown>,
): Promise<void> {
  await page.addInitScript((settingsPatch) => {
    if (!localStorage.getItem("talking-timer:v2:settings")) {
      localStorage.setItem(
        "talking-timer:v2:settings",
        JSON.stringify(settingsPatch),
      );
    }
  }, patch);
}

export interface WakeLockSpyState {
  requests: string[];
  released: boolean[];
}

/**
 * Replaces navigator.wakeLock with an observable sentinel implementation.
 * Each acquire() creates a new fake WakeLockSentinel.
 */
export async function installWakeLockSpy(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as any;
    const state = {
      requests: [] as string[],
      sentinels: [] as Array<{
        released: boolean;
        release(): Promise<void>;
        addEventListener(type: string, cb: () => void): void;
      }>,
    };

    class FakeSentinel extends EventTarget {
      released = false;
      async release(): Promise<void> {
        if (this.released) return;
        this.released = true;
        this.dispatchEvent(new Event("release"));
      }
    }

    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: {
        request: async (type: string) => {
          state.requests.push(type);
          const sentinel = new FakeSentinel();
          state.sentinels.push(sentinel);
          return sentinel;
        },
      },
    });
    w.__wakeSpy = state;
  });
}

export async function readWakeLockSpy(page: Page): Promise<WakeLockSpyState> {
  return page.evaluate(() => {
    const state = (window as any).__wakeSpy as {
      requests: string[];
      sentinels: Array<{ released: boolean }>;
    };
    return {
      requests: [...state.requests],
      released: state.sentinels.map((sentinel) => sentinel.released),
    };
  });
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }));
  expect(
    overflow.scrollWidth,
    `document scrollWidth ${overflow.scrollWidth} > clientWidth ${overflow.clientWidth}`,
  ).toBeLessThanOrEqual(overflow.clientWidth + 1);
  expect(overflow.bodyScrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1);
}

