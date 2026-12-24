/**
 * Converts remaining milliseconds to a natural Korean phrase used by the
 * on-demand "남은 시간 듣기" feature.
 * Examples: 45s → "45초", 180s → "3분", 222s → "3분 42초", 3900s → "1시간 5분".
 */
export function formatRemainingForSpeech(ms: number): string {
  const totalSec =
    Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 1000) : 0;
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;

  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours}시간`);
  if (minutes > 0) parts.push(`${minutes}분`);
  if (seconds > 0) parts.push(`${seconds}초`);
  return parts.length > 0 ? parts.join(" ") : "0초";
}
