import {
  BUILT_IN_PRESETS,
  MAX_ANNOUNCEMENT_LENGTH,
  findBuiltInPreset,
} from "./presets";
import {
  MAX_USER_SEQUENCES,
  sanitizeUserSequences,
} from "./sequences";
import type {
  AnnouncementField,
  AnnouncementOverride,
  AnnouncementOverrides,
  BuiltInPresetId,
  SequenceTemplate,
} from "./types";

export const LIBRARY_EXPORT_FORMAT = "talking-timer-library";
export const LIBRARY_EXPORT_VERSION = 2;
export const MAX_LIBRARY_FILE_BYTES = 256 * 1024;

export interface LibraryExport {
  format: typeof LIBRARY_EXPORT_FORMAT;
  version: typeof LIBRARY_EXPORT_VERSION;
  exportedAt: string;
  announcements: AnnouncementOverrides;
  sequences: SequenceTemplate[];
}

export type LibraryImportErrorCode =
  | "size"
  | "json"
  | "format"
  | "version"
  | "empty"
  | "limit";

export const LIBRARY_IMPORT_ERROR_MESSAGES: Record<LibraryImportErrorCode, string> = {
  size: "파일이 너무 커요. 256KB 이하의 JSON 파일만 가져올 수 있어요.",
  json: "JSON 파일을 읽을 수 없어요.",
  format: "말하는 교실 타이머에서 내보낸 파일이 아니에요.",
  version: "지원하지 않는 파일 버전이에요. (v2만 지원)",
  empty: "가져올 수 있는 문구나 수업 리듬이 없어요.",
  limit: "수업 리듬은 최대 20개까지 저장할 수 있어요.",
};

export interface LibraryImportSuccess {
  ok: true;
  overrides: AnnouncementOverrides;
  /** Imported sequences merged into existingSequences. */
  sequences: SequenceTemplate[];
  importedAnnouncementCount: number;
  importedSequenceCount: number;
}

export interface LibraryImportFailure {
  ok: false;
  code: LibraryImportErrorCode;
  message: string;
}

export type LibraryImportResult = LibraryImportSuccess | LibraryImportFailure;

function failure(code: LibraryImportErrorCode): LibraryImportFailure {
  return { ok: false, code, message: LIBRARY_IMPORT_ERROR_MESSAGES[code] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanAnnouncementText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_ANNOUNCEMENT_LENGTH) return null;
  return trimmed;
}

/**
 * Sanitizes overrides field-by-field. Empty/blank/overlong fields are dropped;
 * a field equal to the built-in default is not stored as an override.
 */
export function sanitizeAnnouncementOverrides(raw: unknown): AnnouncementOverrides {
  if (!isRecord(raw)) return {};
  const result: AnnouncementOverrides = {};

  for (const preset of BUILT_IN_PRESETS) {
    const id = preset.id as BuiltInPresetId;
    const value = raw[id];
    if (!isRecord(value)) continue;

    const override: AnnouncementOverride = {};
    for (const field of ["start", "finish"] as const satisfies readonly AnnouncementField[]) {
      const text = cleanAnnouncementText(value[field]);
      if (!text) continue;
      const defaultTemplate = preset.announcements[field];
      if (text === defaultTemplate) continue;
      override[field] = text;
    }

    if (Object.keys(override).length > 0) result[id] = override;
  }

  return result;
}

export function cloneAnnouncementOverrides(
  overrides: AnnouncementOverrides,
): AnnouncementOverrides {
  const copy: AnnouncementOverrides = {};
  for (const preset of BUILT_IN_PRESETS) {
    const id = preset.id as BuiltInPresetId;
    const override = overrides[id];
    if (override) copy[id] = { ...override };
  }
  return copy;
}

/** Imported preset overrides replace the whole preset entry. */
export function mergeAnnouncementOverrides(
  existing: AnnouncementOverrides,
  imported: AnnouncementOverrides,
): AnnouncementOverrides {
  const merged = cloneAnnouncementOverrides(existing);
  for (const preset of BUILT_IN_PRESETS) {
    const id = preset.id as BuiltInPresetId;
    if (imported[id]) merged[id] = { ...imported[id] };
  }
  return merged;
}

export function getEffectiveAnnouncementTemplate(
  presetId: BuiltInPresetId,
  field: AnnouncementField,
  overrides: AnnouncementOverrides,
): string {
  const preset = findBuiltInPreset(presetId);
  if (!preset) return "";
  return overrides[presetId]?.[field] ?? preset.announcements[field];
}

export function buildLibraryExport(
  overrides: AnnouncementOverrides,
  userSequences: readonly SequenceTemplate[],
  now: number = Date.now(),
): LibraryExport {
  return {
    format: LIBRARY_EXPORT_FORMAT,
    version: LIBRARY_EXPORT_VERSION,
    exportedAt: new Date(now).toISOString(),
    announcements: sanitizeAnnouncementOverrides(cloneAnnouncementOverrides(overrides)),
    sequences: sanitizeUserSequences(userSequences),
  };
}

export function serializeLibraryExport(
  overrides: AnnouncementOverrides,
  userSequences: readonly SequenceTemplate[],
  now: number = Date.now(),
): string {
  return `${JSON.stringify(buildLibraryExport(overrides, userSequences, now), null, 2)}\n`;
}

export function libraryFilename(now: number = Date.now()): string {
  const date = new Date(now);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `talking-timer-library-${y}${m}${d}.json`;
}

export function validateAndMergeLibraryImport(
  raw: unknown,
  existingSequences: readonly SequenceTemplate[],
): LibraryImportResult {
  if (!isRecord(raw) || raw.format !== LIBRARY_EXPORT_FORMAT) {
    return failure("format");
  }
  if (raw.version !== LIBRARY_EXPORT_VERSION) {
    return failure("version");
  }

  const overrides = sanitizeAnnouncementOverrides(raw.announcements);
  const importedSequences = Array.isArray(raw.sequences)
    ? sanitizeUserSequences(raw.sequences, Number.MAX_SAFE_INTEGER)
    : [];

  const importedAnnouncementCount = Object.keys(overrides).length;
  const importedSequenceCount = importedSequences.length;
  if (importedAnnouncementCount === 0 && importedSequenceCount === 0) {
    return failure("empty");
  }

  const merged = existingSequences.map((template) => ({
    ...template,
    steps: template.steps.map((step) => ({ ...step })),
  }));
  for (const template of importedSequences) {
    const index = merged.findIndex((item) => item.id === template.id);
    if (index >= 0) merged[index] = template;
    else merged.push(template);
  }
  if (merged.length > MAX_USER_SEQUENCES) return failure("limit");

  return {
    ok: true,
    overrides,
    sequences: merged,
    importedAnnouncementCount,
    importedSequenceCount,
  };
}

export function parseLibraryJson(
  text: string,
  existingSequences: readonly SequenceTemplate[],
): LibraryImportResult {
  const byteLength = new TextEncoder().encode(text).length;
  if (byteLength > MAX_LIBRARY_FILE_BYTES) return failure("size");

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return failure("json");
  }
  return validateAndMergeLibraryImport(parsed, existingSequences);
}
