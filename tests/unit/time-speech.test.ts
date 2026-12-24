import { describe, expect, it } from "vitest";
import { formatRemainingForSpeech } from "../../src/domain/time-speech";

describe("formatRemainingForSpeech", () => {
  it.each([
    [0, "0초"],
    [-5000, "0초"],
    [1, "1초"],
    [45_000, "45초"],
    [59_100, "1분"],
    [60_000, "1분"],
    [60_001, "1분 1초"],
    [180_000, "3분"],
    [222_000, "3분 42초"],
    [3_599_000, "59분 59초"],
    [3_600_000, "1시간"],
    [3_900_000, "1시간 5분"],
    [3_905_000, "1시간 5분 5초"],
    [36_000_000, "10시간"],
    [Number.NaN, "0초"],
  ])("%s ms → %s", (ms, expected) => {
    expect(formatRemainingForSpeech(ms)).toBe(expected);
  });

  it("rounds partial seconds up like the visual timer", () => {
    expect(formatRemainingForSpeech(59_200)).toBe("1분");
    expect(formatRemainingForSpeech(222_100)).toBe("3분 43초");
  });
});
