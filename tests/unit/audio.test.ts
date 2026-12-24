import { describe, expect, it } from "vitest";
import {
  focusGainFor,
  generateNoiseSamples,
  type NoiseType,
} from "../../src/audio/engine";
import { selectKoreanVoice } from "../../src/audio/speech";

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function rms(samples: Float32Array): number {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}

function meanAbsDiff(samples: Float32Array): number {
  let sum = 0;
  for (let i = 1; i < samples.length; i += 1) {
    sum += Math.abs((samples[i] as number) - (samples[i - 1] as number));
  }
  return sum / (samples.length - 1);
}

function voice(overrides: Partial<SpeechSynthesisVoice>): SpeechSynthesisVoice {
  return {
    lang: "ko-KR",
    localService: false,
    name: "voice",
    default: false,
    voiceURI: "voice",
    ...overrides,
  } as SpeechSynthesisVoice;
}

describe("noise synthesis", () => {
  const types: NoiseType[] = ["white", "pink", "brown", "rain"];

  it("produces a non-silent, peak-normalised loop for every colour", () => {
    for (const type of types) {
      const samples = generateNoiseSamples(type, 8_000, seeded(7), 4_000);
      expect(samples).toBeInstanceOf(Float32Array);
      expect(samples).toHaveLength(8_000);
      let peak = 0;
      for (const sample of samples) {
        expect(Number.isFinite(sample)).toBe(true);
        peak = Math.max(peak, Math.abs(sample));
      }
      expect(peak).toBeGreaterThan(0.7);
      expect(peak).toBeLessThanOrEqual(0.851);
      expect(rms(samples)).toBeGreaterThan(0.04);
    }
  });

  it("is deterministic for a given random source", () => {
    const a = generateNoiseSamples("pink", 2_000, seeded(42), 4_000);
    const b = generateNoiseSamples("pink", 2_000, seeded(42), 4_000);
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it("gives white, pink, and brown distinguishable spectra", () => {
    const white = generateNoiseSamples("white", 16_000, seeded(1), 8_000);
    const pink = generateNoiseSamples("pink", 16_000, seeded(1), 8_000);
    const brown = generateNoiseSamples("brown", 16_000, seeded(1), 8_000);

    // Brown noise is integrated, so neighbouring samples move much less than
    // white noise. Pink sits between them. This is a robust, deterministic
    // proxy for "different colours" without an FFT dependency.
    expect(meanAbsDiff(brown)).toBeLessThan(meanAbsDiff(pink));
    expect(meanAbsDiff(pink)).toBeLessThan(meanAbsDiff(white));
  });

  it("uses the pink source for rain and lets the graph filter shape it", () => {
    const pink = generateNoiseSamples("rain", 4_000, seeded(9), 4_000);
    const reference = generateNoiseSamples("pink", 4_000, seeded(9), 4_000);
    expect(Array.from(pink)).toEqual(Array.from(reference));
  });

  it("handles tiny buffers without throwing", () => {
    for (const type of types) {
      expect(() => generateNoiseSamples(type, 1, seeded(2), 44_100)).not.toThrow();
      expect(generateNoiseSamples(type, 1, seeded(2), 44_100)).toHaveLength(1);
    }
  });
});

describe("focus sound gain curve", () => {
  it("is silent at 0% and louder at 100%", () => {
    for (const type of ["white", "pink", "brown", "rain"] as const) {
      expect(focusGainFor(type, 0)).toBe(0);
      expect(focusGainFor(type, -20)).toBe(0);
      expect(focusGainFor(type, 100)).toBeGreaterThan(focusGainFor(type, 40));
      expect(focusGainFor(type, 40)).toBeGreaterThan(0);
      expect(focusGainFor(type, 150)).toBe(focusGainFor(type, 100));
    }
  });

  it("keeps filtered rain quieter-source compensated above brown/pink/white", () => {
    expect(focusGainFor("rain", 40)).toBeGreaterThan(focusGainFor("brown", 40));
    expect(focusGainFor("brown", 40)).toBeGreaterThan(focusGainFor("pink", 40));
    expect(focusGainFor("pink", 40)).toBeGreaterThan(focusGainFor("white", 40));
  });
});

describe("Korean voice selection", () => {
  it("prefers a local Korean voice over other Korean and non-Korean voices", () => {
    const chosen = selectKoreanVoice([
      voice({ name: "English", lang: "en-US", localService: true }),
      voice({ name: "Online Korean", lang: "ko-KR", localService: false }),
      voice({ name: "Local Korean", lang: "ko-KR", localService: true }),
    ]);
    expect(chosen?.name).toBe("Local Korean");
  });

  it("falls back to any Korean voice when none is local", () => {
    const chosen = selectKoreanVoice([
      voice({ name: "English", lang: "en-US", localService: true }),
      voice({ name: "Online Korean", lang: "ko-KR", localService: false }),
    ]);
    expect(chosen?.name).toBe("Online Korean");
  });

  it("accepts language tags that start with ko", () => {
    const chosen = selectKoreanVoice([
      voice({ name: "Korean variant", lang: "ko_KR", localService: true }),
    ]);
    expect(chosen?.name).toBe("Korean variant");
  });

  it("returns null when there is no Korean voice", () => {
    expect(
      selectKoreanVoice([
        voice({ name: "English", lang: "en-US" }),
        voice({ name: "Japanese", lang: "ja-JP" }),
      ]),
    ).toBeNull();
    expect(selectKoreanVoice([])).toBeNull();
  });

  it("honours a preferred Korean voice URL, even over a local default", () => {
    const local = voice({
      name: "Local Korean",
      lang: "ko-KR",
      localService: true,
      voiceURI: "ko-local",
    });
    const online = voice({
      name: "Online Korean",
      lang: "ko-KR",
      localService: false,
      voiceURI: "ko-online",
    });
    expect(selectKoreanVoice([local, online], "ko-online")?.name).toBe(
      "Online Korean",
    );
    expect(selectKoreanVoice([local, online], "ko-local")?.name).toBe(
      "Local Korean",
    );
  });

  it("falls back to automatic priority when the preferred voice is missing or not Korean", () => {
    const local = voice({ name: "Local Korean", lang: "ko-KR", localService: true, voiceURI: "ko-local" });
    const online = voice({ name: "Online Korean", lang: "ko-KR", localService: false, voiceURI: "ko-online" });
    const english = voice({ name: "English", lang: "en-US", localService: true, voiceURI: "en-local" });
    expect(selectKoreanVoice([online, local, english], "ko-removed")?.name).toBe(
      "Local Korean",
    );
    expect(selectKoreanVoice([online, local, english], "en-local")?.name).toBe(
      "Local Korean",
    );
    expect(selectKoreanVoice([online, local], null)?.name).toBe("Local Korean");
  });
});
