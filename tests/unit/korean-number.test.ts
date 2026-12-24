import { describe, expect, it } from "vitest";
import { numberToKorean } from "../../src/domain/korean-number";

describe("numberToKorean", () => {
  it.each([
    [1, "일"],
    [2, "이"],
    [5, "오"],
    [9, "구"],
    [10, "십"],
    [11, "십일"],
    [19, "십구"],
    [20, "이십"],
    [25, "이십오"],
    [30, "삼십"],
    [99, "구십구"],
    [100, "백"],
    [101, "백일"],
    [110, "백십"],
    [120, "백이십"],
    [125, "백이십오"],
    [180, "백팔십"],
  ])("%i → %s", (input, expected) => {
    expect(numberToKorean(input)).toBe(expected);
  });

  it("never prefixes 일 before 십 or 백 across 1~180", () => {
    for (let n = 1; n <= 180; n += 1) {
      const text = numberToKorean(n);
      expect(text.length).toBeGreaterThan(0);
      expect(text.startsWith("일십")).toBe(false);
      expect(text.startsWith("일백")).toBe(false);
    }
  });

  it.each([0, 181, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid input %s",
    (input) => {
      expect(() => numberToKorean(input)).toThrow(RangeError);
    },
  );
});
