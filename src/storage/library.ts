import { sanitizeAnnouncementOverrides } from "../domain/library";
import { sanitizeExtraMilestones } from "../domain/milestones";
import { sanitizeUserSequences } from "../domain/sequences";
import { sanitizeUserPresets } from "../domain/user-presets";
import type {
  AnnouncementOverrides,
  ExtraMilestone,
  SequenceTemplate,
  UserPreset,
} from "../domain/types";
import { STORAGE_KEYS, type KeyValueStorage } from "./local";

function resolveStorage(storage?: KeyValueStorage | null): KeyValueStorage | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // Storage blocked.
  }
  return null;
}

function readJson(storage: KeyValueStorage | null, key: string): unknown {
  if (!storage) return undefined;
  try {
    const raw = storage.getItem(key);
    if (raw == null) return undefined;
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function writeJson(
  storage: KeyValueStorage | null,
  key: string,
  value: unknown,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadAnnouncementOverrides(
  storage?: KeyValueStorage | null,
): AnnouncementOverrides {
  return sanitizeAnnouncementOverrides(
    readJson(resolveStorage(storage), STORAGE_KEYS.announcements),
  );
}

export function saveAnnouncementOverrides(
  overrides: AnnouncementOverrides,
  storage?: KeyValueStorage | null,
): boolean {
  return writeJson(
    resolveStorage(storage),
    STORAGE_KEYS.announcements,
    sanitizeAnnouncementOverrides(overrides),
  );
}

export function loadUserSequences(
  storage?: KeyValueStorage | null,
): SequenceTemplate[] {
  return sanitizeUserSequences(
    readJson(resolveStorage(storage), STORAGE_KEYS.sequences),
  );
}

export function saveUserSequences(
  sequences: readonly SequenceTemplate[],
  storage?: KeyValueStorage | null,
): boolean {
  return writeJson(
    resolveStorage(storage),
    STORAGE_KEYS.sequences,
    sanitizeUserSequences(sequences),
  );
}

export function loadUserPresets(
  storage?: KeyValueStorage | null,
): UserPreset[] {
  return sanitizeUserPresets(readJson(resolveStorage(storage), STORAGE_KEYS.presets));
}

export function saveUserPresets(
  presets: readonly UserPreset[],
  storage?: KeyValueStorage | null,
): boolean {
  return writeJson(
    resolveStorage(storage),
    STORAGE_KEYS.presets,
    sanitizeUserPresets(presets),
  );
}

export function loadExtraMilestones(
  storage?: KeyValueStorage | null,
): ExtraMilestone[] {
  return sanitizeExtraMilestones(
    readJson(resolveStorage(storage), STORAGE_KEYS.milestones),
  );
}

export function saveExtraMilestones(
  milestones: readonly ExtraMilestone[],
  storage?: KeyValueStorage | null,
): boolean {
  return writeJson(
    resolveStorage(storage),
    STORAGE_KEYS.milestones,
    sanitizeExtraMilestones(milestones),
  );
}
