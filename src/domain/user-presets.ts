import type { UserPreset } from "./types";

export const MAX_USER_PRESETS = 12;
export const MAX_USER_PRESET_LABEL = 20;
export const MIN_PRESET_MINUTES = 1;
export const MAX_PRESET_MINUTES = 180;
export const USER_PRESET_PREFIX = "user-";

let idCounter = 0;

function nextFallbackId(): string {
  idCounter += 1;
  return `${USER_PRESET_PREFIX}${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

export function createUserPresetId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `${USER_PRESET_PREFIX}${crypto.randomUUID().slice(0, 8)}`;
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

export function sanitizeUserPreset(raw: unknown): UserPreset | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.label !== "string") return null;
  const label = raw.label.trim();
  if (label.length < 1 || label.length > MAX_USER_PRESET_LABEL) return null;
  if (
    typeof raw.minutes !== "number" ||
    !Number.isInteger(raw.minutes) ||
    raw.minutes < MIN_PRESET_MINUTES ||
    raw.minutes > MAX_PRESET_MINUTES
  ) {
    return null;
  }
  if (raw.kind !== "focus" && raw.kind !== "break") return null;

  const id =
    isValidRuntimeId(raw.id) && raw.id.startsWith(USER_PRESET_PREFIX)
      ? raw.id
      : createUserPresetId();

  return { id, label, minutes: raw.minutes, kind: raw.kind };
}

export function sanitizeUserPresets(
  raw: unknown,
  limit: number = MAX_USER_PRESETS,
): UserPreset[] {
  if (!Array.isArray(raw)) return [];
  const result: UserPreset[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const preset = sanitizeUserPreset(item);
    if (!preset) continue;
    if (seen.has(preset.id)) preset.id = createUserPresetId();
    seen.add(preset.id);
    result.push(preset);
    if (result.length >= limit) break;
  }
  return result;
}

export function createUserPreset(input: {
  label: string;
  minutes: number;
  kind: UserPreset["kind"];
}): UserPreset | null {
  return sanitizeUserPreset({
    id: createUserPresetId(),
    label: input.label,
    minutes: input.minutes,
    kind: input.kind,
  });
}
