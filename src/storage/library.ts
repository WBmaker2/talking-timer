import { sanitizeAnnouncementOverrides } from "../domain/library";
import { sanitizeUserSequences } from "../domain/sequences";
import type { AnnouncementOverrides, SequenceTemplate } from "../domain/types";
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
