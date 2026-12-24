import type { ExtraMilestone } from "./types";

export const MAX_EXTRA_MILESTONES = 8;
export const MIN_EXTRA_SECONDS = 5;
export const MAX_EXTRA_SECONDS = 3600;
export const MAX_EXTRA_MILESTONE_TEXT = 60;
/** Extra milestones only fire when the timer is at least this much longer. */
export const EXTRA_MILESTONE_MARGIN_MS = 30_000;
export const EXTRA_FIRED_PREFIX = "extra:";

let idCounter = 0;

function nextFallbackId(): string {
  idCounter += 1;
  return `ms-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

export function createMilestoneId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `ms-${crypto.randomUUID().slice(0, 8)}`;
    }
  } catch {
    // Fall through to the timestamp counter.
  }
  return nextFallbackId();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidRuntimeId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= 64 &&
    /^[A-Za-z0-9._-]+$/.test(value)
  );
}

export function isValidExtraSeconds(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_EXTRA_SECONDS &&
    value <= MAX_EXTRA_SECONDS
  );
}

export function sanitizeExtraMilestone(raw: unknown): ExtraMilestone | null {
  if (!isRecord(raw)) return null;
  if (!isValidExtraSeconds(raw.secondsBeforeEnd)) return null;
  if (typeof raw.text !== "string") return null;
  const text = raw.text.trim();
  if (text.length < 1 || text.length > MAX_EXTRA_MILESTONE_TEXT) return null;
  const id = isValidRuntimeId(raw.id) ? raw.id : createMilestoneId();
  return { id, secondsBeforeEnd: raw.secondsBeforeEnd, text };
}

export function sanitizeExtraMilestones(
  raw: unknown,
  limit: number = MAX_EXTRA_MILESTONES,
): ExtraMilestone[] {
  if (!Array.isArray(raw)) return [];
  const result: ExtraMilestone[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const milestone = sanitizeExtraMilestone(item);
    if (!milestone) continue;
    if (seen.has(milestone.id)) milestone.id = createMilestoneId();
    seen.add(milestone.id);
    result.push(milestone);
    if (result.length >= limit) break;
  }
  return result;
}

export function milestoneFiredId(id: string): string {
  return `${EXTRA_FIRED_PREFIX}${id}`;
}

export function isExtraFiredId(value: string): boolean {
  return (
    value.startsWith(EXTRA_FIRED_PREFIX) &&
    isValidRuntimeId(value.slice(EXTRA_FIRED_PREFIX.length))
  );
}

/** "3분 전" / "30초 전" / "1분 30초 전" */
export function formatMilestoneOffset(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  const parts: string[] = [];
  if (minutes > 0) parts.push(`${minutes}분`);
  if (rest > 0) parts.push(`${rest}초`);
  return `${parts.join(" ") || "0초"} 전`;
}

/** "3분 남았습니다." / "30초 남았습니다." / "1분 30초 남았습니다." */
export function defaultMilestoneText(seconds: number): string {
  return `${formatMilestoneOffset(seconds).replace(/ 전$/, "")} 남았습니다.`;
}
