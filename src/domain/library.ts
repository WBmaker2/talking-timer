import {
  ALL_ANNOUNCEMENT_FIELDS,
  BUILT_IN_PRESETS,
  MAX_ANNOUNCEMENT_LENGTH,
  getDefaultAnnouncementTemplate,
} from "./presets";
import {
  MAX_EXTRA_MILESTONES,
  sanitizeExtraMilestones,
} from "./milestones";
import {
  MAX_USER_SEQUENCES,
  sanitizeUserSequences,
} from "./sequences";
import {
  MAX_USER_PRESETS,
  sanitizeUserPresets,
} from "./user-presets";
import { sanitizeSettings } from "../storage/local";
import type {
  AnnouncementField,
  AnnouncementOverride,
  AnnouncementOverrides,
  ExtraMilestone,
  PresetId,
  SequenceTemplate,
  Settings,
  UserPreset,
} from "./types";

export const LIBRARY_EXPORT_FORMAT = "talking-timer-library";
export const LIBRARY_EXPORT_VERSION = 3;
export const SUPPORTED_LIBRARY_VERSIONS: readonly number[] = [2, 3];
export const MAX_LIBRARY_FILE_BYTES = 256 * 1024;
export const MAX_SHARE_CODE_LENGTH = 128 * 1024;

const PRESET_IDS: readonly PresetId[] = [
  ...BUILT_IN_PRESETS.map((preset) => preset.id as PresetId),
  "custom",
];

export interface LibraryExtras {
  presets?: readonly UserPreset[];
  milestones?: readonly ExtraMilestone[];
  settings?: Settings;
}

export interface LibraryExport {
  format: typeof LIBRARY_EXPORT_FORMAT;
  version: typeof LIBRARY_EXPORT_VERSION;
  exportedAt: string;
  announcements: AnnouncementOverrides;
  sequences: SequenceTemplate[];
  presets: UserPreset[];
  milestones: ExtraMilestone[];
  settings?: Settings;
}

export type LibraryImportErrorCode =
  | "size"
  | "json"
  | "format"
  | "version"
  | "empty"
  | "limit"
  | "preset-limit"
  | "milestone-limit";

export const LIBRARY_IMPORT_ERROR_MESSAGES: Record<LibraryImportErrorCode, string> = {
  size: "파일이 너무 커요. 256KB 이하의 JSON 파일만 가져올 수 있어요.",
  json: "JSON 파일을 읽을 수 없어요.",
  format: "말하는 교실 타이머에서 내보낸 파일이 아니에요.",
  version: "지원하지 않는 파일 버전이에요. (v2·v3 지원)",
  empty: "가져올 수 있는 내용이 없어요.",
  limit: "수업 리듬은 최대 20개까지 저장할 수 있어요.",
  "preset-limit": "나만의 프리셋은 최대 12개까지 저장할 수 있어요.",
  "milestone-limit": "추가 알림 시점은 최대 8개까지 저장할 수 있어요.",
};

export interface LibraryImportSuccess {
  ok: true;
  overrides: AnnouncementOverrides;
  /** Imported sequences merged into existingSequences. */
  sequences: SequenceTemplate[];
  /** Imported user presets merged with existing ones. */
  presets: UserPreset[];
  /** Imported extra milestones merged with existing ones. */
  milestones: ExtraMilestone[];
  /** Present when a full backup with valid settings was imported. */
  settings?: Settings;
  importedAnnouncementCount: number;
  importedSequenceCount: number;
  importedPresetCount: number;
  importedMilestoneCount: number;
  importedSettings: boolean;
  sourceVersion: 2 | 3;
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
 * Sanitizes overrides field-by-field across every announcement field
 * (start, min5, min1, sec10, finish) and every preset including custom.
 * Empty/blank/overlong fields are dropped; a field equal to the default
 * template is not stored as an override.
 */
export function sanitizeAnnouncementOverrides(raw: unknown): AnnouncementOverrides {
  if (!isRecord(raw)) return {};
  const result: AnnouncementOverrides = {};

  for (const presetId of PRESET_IDS) {
    const value = raw[presetId];
    if (!isRecord(value)) continue;

    const override: AnnouncementOverride = {};
    for (const field of ALL_ANNOUNCEMENT_FIELDS) {
      const text = cleanAnnouncementText(value[field]);
      if (!text) continue;
      if (text === getDefaultAnnouncementTemplate(presetId, field)) continue;
      override[field] = text;
    }

    if (Object.keys(override).length > 0) result[presetId] = override;
  }

  return result;
}

export function cloneAnnouncementOverrides(
  overrides: AnnouncementOverrides,
): AnnouncementOverrides {
  const copy: AnnouncementOverrides = {};
  for (const presetId of PRESET_IDS) {
    const override = overrides[presetId];
    if (override) copy[presetId] = { ...override };
  }
  return copy;
}

/** Imported preset overrides replace the whole preset entry. */
export function mergeAnnouncementOverrides(
  existing: AnnouncementOverrides,
  imported: AnnouncementOverrides,
): AnnouncementOverrides {
  const merged = cloneAnnouncementOverrides(existing);
  for (const presetId of PRESET_IDS) {
    if (imported[presetId]) merged[presetId] = { ...imported[presetId] };
  }
  return merged;
}

export function getEffectiveAnnouncementTemplate(
  presetId: PresetId,
  field: AnnouncementField,
  overrides: AnnouncementOverrides,
): string {
  return (
    overrides[presetId]?.[field] ?? getDefaultAnnouncementTemplate(presetId, field)
  );
}

function mergeById<T extends { id: string }>(
  existing: readonly T[],
  imported: readonly T[],
): T[] {
  const merged = existing.map((item) => ({ ...item }));
  for (const item of imported) {
    const index = merged.findIndex((entry) => entry.id === item.id);
    if (index >= 0) merged[index] = { ...item };
    else merged.push({ ...item });
  }
  return merged;
}

export function buildLibraryExport(
  overrides: AnnouncementOverrides,
  userSequences: readonly SequenceTemplate[],
  now: number = Date.now(),
  extras: LibraryExtras = {},
): LibraryExport {
  const payload: LibraryExport = {
    format: LIBRARY_EXPORT_FORMAT,
    version: LIBRARY_EXPORT_VERSION,
    exportedAt: new Date(now).toISOString(),
    announcements: sanitizeAnnouncementOverrides(cloneAnnouncementOverrides(overrides)),
    sequences: sanitizeUserSequences(userSequences),
    presets: sanitizeUserPresets(extras.presets ?? []),
    milestones: sanitizeExtraMilestones(extras.milestones ?? []),
  };
  if (extras.settings !== undefined) {
    payload.settings = sanitizeSettings(extras.settings);
  }
  return payload;
}

export function serializeLibraryExport(
  overrides: AnnouncementOverrides,
  userSequences: readonly SequenceTemplate[],
  now: number = Date.now(),
  extras: LibraryExtras = {},
): string {
  return `${JSON.stringify(buildLibraryExport(overrides, userSequences, now, extras), null, 2)}\n`;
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
  existingPresets: readonly UserPreset[] = [],
  existingMilestones: readonly ExtraMilestone[] = [],
): LibraryImportResult {
  if (!isRecord(raw) || raw.format !== LIBRARY_EXPORT_FORMAT) {
    return failure("format");
  }
  if (raw.version !== 2 && raw.version !== 3) {
    return failure("version");
  }
  const sourceVersion: 2 | 3 = raw.version;

  const overrides = sanitizeAnnouncementOverrides(raw.announcements);
  const importedSequences = Array.isArray(raw.sequences)
    ? sanitizeUserSequences(raw.sequences, Number.MAX_SAFE_INTEGER)
    : [];
  // Version 2 files only carried announcements and sequences.
  const importedPresets =
    sourceVersion >= 3 && Array.isArray(raw.presets)
      ? sanitizeUserPresets(raw.presets, Number.MAX_SAFE_INTEGER)
      : [];
  const importedMilestones =
    sourceVersion >= 3 && Array.isArray(raw.milestones)
      ? sanitizeExtraMilestones(raw.milestones, Number.MAX_SAFE_INTEGER)
      : [];

  let importedSettings: Settings | undefined;
  if (
    sourceVersion >= 3 &&
    isRecord(raw.settings) &&
    Object.keys(raw.settings).length > 0
  ) {
    importedSettings = sanitizeSettings(raw.settings);
  }

  const importedAnnouncementCount = Object.keys(overrides).length;
  const importedSequenceCount = importedSequences.length;
  const importedPresetCount = importedPresets.length;
  const importedMilestoneCount = importedMilestones.length;
  if (
    importedAnnouncementCount === 0 &&
    importedSequenceCount === 0 &&
    importedPresetCount === 0 &&
    importedMilestoneCount === 0 &&
    !importedSettings
  ) {
    return failure("empty");
  }

  const mergedSequences = mergeById(existingSequences, importedSequences);
  if (mergedSequences.length > MAX_USER_SEQUENCES) return failure("limit");
  const mergedPresets = mergeById(existingPresets, importedPresets);
  if (mergedPresets.length > MAX_USER_PRESETS) return failure("preset-limit");
  const mergedMilestones = mergeById(existingMilestones, importedMilestones);
  if (mergedMilestones.length > MAX_EXTRA_MILESTONES) return failure("milestone-limit");

  return {
    ok: true,
    overrides,
    sequences: mergedSequences,
    presets: mergedPresets,
    milestones: mergedMilestones,
    ...(importedSettings ? { settings: importedSettings } : {}),
    importedAnnouncementCount,
    importedSequenceCount,
    importedPresetCount,
    importedMilestoneCount,
    importedSettings: Boolean(importedSettings),
    sourceVersion,
  };
}

/** Human-readable confirmation sentence for the import dialog. */
export function formatImportSummary(result: LibraryImportSuccess): string {
  const parts: string[] = [];
  if (result.importedSettings) parts.push("설정");
  if (result.importedAnnouncementCount > 0) {
    parts.push(`문구 ${result.importedAnnouncementCount}개`);
  }
  if (result.importedPresetCount > 0) {
    parts.push(`나만의 프리셋 ${result.importedPresetCount}개`);
  }
  if (result.importedMilestoneCount > 0) {
    parts.push(`추가 알림 시점 ${result.importedMilestoneCount}개`);
  }
  if (result.importedSequenceCount > 0) {
    parts.push(`수업 리듬 ${result.importedSequenceCount}개`);
  }
  return `${parts.join(", ")}를 가져옵니다. 같은 문구는 덮어쓰고, 같은 ID의 항목은 바꿔요.`;
}

export function parseLibraryJson(
  text: string,
  existingSequences: readonly SequenceTemplate[],
  existingPresets: readonly UserPreset[] = [],
  existingMilestones: readonly ExtraMilestone[] = [],
): LibraryImportResult {
  const byteLength = new TextEncoder().encode(text).length;
  if (byteLength > MAX_LIBRARY_FILE_BYTES) return failure("size");

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return failure("json");
  }
  return validateAndMergeLibraryImport(
    parsed,
    existingSequences,
    existingPresets,
    existingMilestones,
  );
}

/* -------------------------------------------------------------------------- */
/* Serverless share codes (?share=...)                                        */
/* -------------------------------------------------------------------------- */

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(code: string): Uint8Array {
  const padded =
    code.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (code.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Compact library payload (no settings, no recent history) encoded as
 * base64url UTF-8 JSON for ?share= links. Nothing leaves the device.
 */
export function encodeShareCode(
  overrides: AnnouncementOverrides,
  userSequences: readonly SequenceTemplate[],
  presets: readonly UserPreset[] = [],
  milestones: readonly ExtraMilestone[] = [],
  now: number = Date.now(),
): string {
  const payload = buildLibraryExport(overrides, userSequences, now, {
    presets,
    milestones,
  });
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
}

export function decodeShareCode(code: string): string | null {
  if (typeof code !== "string" || code.length === 0 || code.length > MAX_SHARE_CODE_LENGTH) {
    return null;
  }
  if (!/^[A-Za-z0-9_-]+$/.test(code)) return null;
  try {
    return new TextDecoder().decode(base64UrlToBytes(code));
  } catch {
    return null;
  }
}

export function parseShareCode(
  code: string,
  existingSequences: readonly SequenceTemplate[],
  existingPresets: readonly UserPreset[] = [],
  existingMilestones: readonly ExtraMilestone[] = [],
): LibraryImportResult {
  const text = decodeShareCode(code);
  if (text == null) return failure("format");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return failure("json");
  }
  return validateAndMergeLibraryImport(
    parsed,
    existingSequences,
    existingPresets,
    existingMilestones,
  );
}
