const DIGITS = ["", "일", "이", "삼", "사", "오", "육", "칠", "팔", "구"] as const;
const TENS = ["", "십", "이십", "삼십", "사십", "오십", "육십", "칠십", "팔십", "구십"] as const;

/**
 * Converts an integer from 1 to 180 to its Korean cardinal form.
 * Leading "일" is omitted: 10 → 십, 11 → 십일, 100 → 백, 180 → 백팔십.
 */
export function numberToKorean(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 180) {
    throw new RangeError("numberToKorean supports integers from 1 to 180.");
  }
  if (n >= 100) {
    const rest = n - 100;
    return rest === 0 ? "백" : `백${numberToKorean(rest)}`;
  }
  if (n >= 10) {
    const tens = Math.floor(n / 10);
    const ones = n % 10;
    return `${TENS[tens]}${DIGITS[ones]}`;
  }
  return DIGITS[n] as string;
}
