import {
  customTimerLabel,
  findBuiltInPreset,
  isPresetId,
} from "../domain/presets";
import { sanitizeSequenceRun } from "../domain/sequences";
import {
  MAX_MINUTES,
  MAX_PLANNED_MS,
  MIN_MINUTES,
  MINUTE_MS,
  canonicalFired,
} from "../domain/timer";
import type {
  ActiveTimer,
  ActiveTimerStatus,
  AutoReturnSeconds,
  ChimePattern,
  FocusSound,
  Milestone,
  PresetId,
  RecentPreset,
  SequenceRun,
  Settings,
  Theme,
  TimerKind,
  VoiceRate,
} from "../domain/types";

export const STORAGE_NAMESPACE = "talking-timer:v2";
export const LEGACY_V1_NAMESPACE = "talking-timer:v1";

export const STORAGE_KEYS = {
  settings: `${STORAGE_NAMESPACE}:settings`,
  active: `${STORAGE_NAMESPACE}:active`,
  recent: `${STORAGE_NAMESPACE}:recent`,
  announcements: `${STORAGE_NAMESPACE}:announcements`,
  sequences: `${STORAGE_NAMESPACE}:sequences`,
} as const;

export const LEGACY_V1_KEYS = {
  settings: `${LEGACY_V1_NAMESPACE}:settings`,
  active: `${LEGACY_V1_NAMESPACE}:active`,
  recent: `${LEGACY_V1_NAMESPACE}:recent`,
} as const;

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  voiceEnabled: true,
  voiceRate: 1.0,
  preferredVoiceURI: null,
  announce5: true,
  announce1: true,
  announce10: false,
  chimeEnabled: true,
  chimePattern: "double",
  focusSound: "none",
  focusVolume: 40,
  theme: "light",
  reducedMotion: false,
  examMode: false,
  fullscreenOnStart: false,
  autoReturnSeconds: 0,
  wakeLock: true,
  customMinutes: 25,
});

export const MAX_RECENT = 5;
export const RECENT_DISPLAY_LIMIT = 3;
export const FINISHED_RETENTION_MS = 60 * 60 * 1000;

const VOICE_RATES: readonly VoiceRate[] = [0.8, 0.9, 1.0, 1.1, 1.2];
const FOCUS_SOUNDS: readonly FocusSound[] = [
  "none",
  "white",
  "pink",
  "brown",
  "rain",
];
const THEMES: readonly Theme[] = ["light", "dark", "contrast", "chalkboard"];
const CHIME_PATTERNS: readonly ChimePattern[] = ["double", "triple"];
const AUTO_RETURN_SECONDS: readonly AutoReturnSeconds[] = [0, 10, 30];
const KINDS: readonly TimerKind[] = ["focus", "break"];
const STATUSES: readonly ActiveTimerStatus[] = ["running", "paused", "finished"];
const MILESTONES: readonly Milestone[] = [
  "start",
  "min5",
  "min1",
  "sec10",
  "finish",
];

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStorage(): KeyValueStorage | null {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // Storage can throw in private mode or when third-party storage is blocked.
  }
  return null;
}

function resolveStorage(storage?: KeyValueStorage | null): KeyValueStorage | null {
  return storage === undefined ? defaultStorage() : storage;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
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

function removeKey(storage: KeyValueStorage | null, key: string): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage failures; the in-memory state still works.
  }
}

/* -------------------------------------------------------------------------- */
/* Settings                                                                   */
/* -------------------------------------------------------------------------- */

export function sanitizeSettings(raw: unknown): Settings {
  const defaults = DEFAULT_SETTINGS;
  if (!isRecord(raw)) return { ...defaults };

  const bool = (key: keyof Settings): boolean => {
    const value = raw[key];
    return typeof value === "boolean" ? value : (defaults[key] as boolean);
  };

  const preferredVoice =
    raw.preferredVoiceURI === null
      ? null
      : typeof raw.preferredVoiceURI === "string" &&
          raw.preferredVoiceURI.trim().length >= 1 &&
          raw.preferredVoiceURI.trim().length <= 200
        ? raw.preferredVoiceURI.trim()
        : defaults.preferredVoiceURI;

  const focusVolume =
    isFiniteNumber(raw.focusVolume) && raw.focusVolume >= 0 && raw.focusVolume <= 100
      ? Math.round(raw.focusVolume)
      : defaults.focusVolume;

  const customMinutes =
    isFiniteNumber(raw.customMinutes) &&
    Number.isInteger(raw.customMinutes) &&
    raw.customMinutes >= MIN_MINUTES &&
    raw.customMinutes <= MAX_MINUTES
      ? raw.customMinutes
      : defaults.customMinutes;

  const autoReturnSeconds = AUTO_RETURN_SECONDS.includes(
    raw.autoReturnSeconds as AutoReturnSeconds,
  )
    ? (raw.autoReturnSeconds as AutoReturnSeconds)
    : defaults.autoReturnSeconds;

  return {
    voiceEnabled: bool("voiceEnabled"),
    voiceRate: VOICE_RATES.includes(raw.voiceRate as VoiceRate)
      ? (raw.voiceRate as VoiceRate)
      : defaults.voiceRate,
    preferredVoiceURI: preferredVoice,
    announce5: bool("announce5"),
    announce1: bool("announce1"),
    announce10: bool("announce10"),
    chimeEnabled: bool("chimeEnabled"),
    chimePattern: isOneOf(raw.chimePattern, CHIME_PATTERNS)
      ? raw.chimePattern
      : defaults.chimePattern,
    focusSound: isOneOf(raw.focusSound, FOCUS_SOUNDS)
      ? raw.focusSound
      : defaults.focusSound,
    focusVolume,
    theme: isOneOf(raw.theme, THEMES) ? raw.theme : defaults.theme,
    reducedMotion: bool("reducedMotion"),
    examMode: bool("examMode"),
    fullscreenOnStart: bool("fullscreenOnStart"),
    autoReturnSeconds,
    wakeLock: bool("wakeLock"),
    customMinutes,
  };
}

export function loadSettings(storage?: KeyValueStorage | null): Settings {
  const store = resolveStorage(storage);
  return sanitizeSettings(readJson(store, STORAGE_KEYS.settings));
}

export function saveSettings(
  settings: Settings,
  storage?: KeyValueStorage | null,
): boolean {
  return writeJson(resolveStorage(storage), STORAGE_KEYS.settings, sanitizeSettings(settings));
}

/* -------------------------------------------------------------------------- */
/* Recent presets                                                             */
/* -------------------------------------------------------------------------- */

function recentKey(entry: Pick<RecentPreset, "presetId" | "minutes">): string {
  return `${entry.presetId}:${entry.minutes}`;
}

export function sanitizeRecent(raw: unknown): RecentPreset[] {
  if (!Array.isArray(raw)) return [];
  const byKey = new Map<string, RecentPreset>();

  for (const item of raw) {
    if (!isRecord(item)) continue;
    if (!isPresetId(item.presetId)) continue;
    if (
      !isFiniteNumber(item.minutes) ||
      !Number.isInteger(item.minutes) ||
      item.minutes < MIN_MINUTES ||
      item.minutes > MAX_MINUTES
    ) {
      continue;
    }
    if (!isFiniteNumber(item.usedAt) || item.usedAt < 0) continue;

    const entry: RecentPreset = {
      presetId: item.presetId,
      minutes: item.minutes,
      usedAt: item.usedAt,
    };
    const key = recentKey(entry);
    const existing = byKey.get(key);
    if (!existing || entry.usedAt > existing.usedAt) byKey.set(key, entry);
  }

  return [...byKey.values()]
    .sort((a, b) => b.usedAt - a.usedAt)
    .slice(0, MAX_RECENT);
}

export function loadRecent(storage?: KeyValueStorage | null): RecentPreset[] {
  const store = resolveStorage(storage);
  return sanitizeRecent(readJson(store, STORAGE_KEYS.recent));
}

export function saveRecent(
  recent: RecentPreset[],
  storage?: KeyValueStorage | null,
): boolean {
  return writeJson(resolveStorage(storage), STORAGE_KEYS.recent, sanitizeRecent(recent));
}

/** Adds or refreshes an entry, newest first, keeping at most 5. */
export function addRecent(
  recent: readonly RecentPreset[],
  entry: RecentPreset,
): RecentPreset[] {
  const next = [
    entry,
    ...recent.filter((item) => recentKey(item) !== recentKey(entry)),
  ];
  return sanitizeRecent(next);
}

export function recentLabel(entry: RecentPreset): string {
  if (entry.presetId === "custom") return `${entry.minutes}분`;
  return findBuiltInPreset(entry.presetId)?.label ?? `${entry.minutes}분`;
}

export function recentTimerLabel(entry: RecentPreset): string {
  if (entry.presetId === "custom") return customTimerLabel(entry.minutes);
  return findBuiltInPreset(entry.presetId)?.label ?? customTimerLabel(entry.minutes);
}

/* -------------------------------------------------------------------------- */
/* Active timer                                                               */
/* -------------------------------------------------------------------------- */

function isMilestone(value: unknown): value is Milestone {
  return typeof value === "string" && (MILESTONES as readonly string[]).includes(value);
}

export function sanitizeActive(raw: unknown): ActiveTimer | null {
  if (!isRecord(raw)) return null;
  if (!isPresetId(raw.presetId)) return null;
  if (!isOneOf(raw.kind, KINDS)) return null;
  if (!isOneOf(raw.status, STATUSES)) return null;
  if (
    !isFiniteNumber(raw.plannedMs) ||
    !Number.isInteger(raw.plannedMs) ||
    raw.plannedMs < MINUTE_MS ||
    raw.plannedMs > MAX_PLANNED_MS ||
    raw.plannedMs % MINUTE_MS !== 0
  ) {
    return null;
  }
  if (!isFiniteNumber(raw.startedAt) || raw.startedAt <= 0) return null;
  if (typeof raw.label !== "string") return null;
  const label = raw.label.trim();
  if (label.length === 0 || label.length > 80) return null;

  const fired = Array.isArray(raw.fired)
    ? canonicalFired(raw.fired.filter(isMilestone))
    : [];

  let sequence: SequenceRun | null = null;
  if (raw.sequence != null) {
    const run = sanitizeSequenceRun(raw.sequence);
    if (!run) return null;
    const step = run.steps[run.stepIndex];
    if (!step) return null;
    if (raw.presetId !== step.presetId) return null;
    if (label !== step.label) return null;
    if (raw.kind !== step.kind) return null;
    if (raw.plannedMs < step.minutes * MINUTE_MS) return null;
    if (run.pendingNextAt != null && raw.status !== "finished") return null;
    sequence = run;
  }

  const base = {
    presetId: raw.presetId,
    label,
    kind: raw.kind,
    plannedMs: raw.plannedMs,
    startedAt: raw.startedAt,
    fired,
  };

  let active: ActiveTimer;

  if (raw.status === "running") {
    if (!isFiniteNumber(raw.endsAt)) return null;
    active = {
      ...base,
      status: "running",
      endsAt: raw.endsAt,
      remainingMs: null,
      finishedAt: null,
    };
  } else if (raw.status === "paused") {
    if (!isFiniteNumber(raw.remainingMs) || raw.remainingMs < 0) return null;
    if (raw.remainingMs > MAX_PLANNED_MS) return null;
    active = {
      ...base,
      status: "paused",
      endsAt: null,
      remainingMs: raw.remainingMs,
      finishedAt: null,
    };
  } else {
    if (!isFiniteNumber(raw.finishedAt) || raw.finishedAt <= 0) return null;
    active = {
      ...base,
      status: "finished",
      endsAt: null,
      remainingMs: null,
      finishedAt: raw.finishedAt,
    };
  }

  if (sequence) active.sequence = sequence;
  return active;
}

/**
 * Applies the one-hour retention rule. A finished timer (stored as finished,
 * or still marked running with an endsAt more than an hour in the past) is
 * dropped so the app returns home.
 */
export function restoreActive(raw: unknown, now: number): ActiveTimer | null {
  const active = sanitizeActive(raw);
  if (!active) return null;

  if (active.status === "finished" && active.finishedAt != null) {
    if (now - active.finishedAt > FINISHED_RETENTION_MS) return null;
  }
  if (active.status === "running" && active.endsAt != null) {
    if (now - active.endsAt > FINISHED_RETENTION_MS) return null;
  }
  return active;
}

export function loadActive(storage?: KeyValueStorage | null): ActiveTimer | null {
  return sanitizeActive(readJson(resolveStorage(storage), STORAGE_KEYS.active));
}

/** Boot-time load that clears invalid or older-than-one-hour entries. */
export function loadActiveForBoot(
  now: number,
  storage?: KeyValueStorage | null,
): ActiveTimer | null {
  const store = resolveStorage(storage);
  const raw = readJson(store, STORAGE_KEYS.active);
  if (raw === undefined) return null;
  const active = restoreActive(raw, now);
  if (!active) removeKey(store, STORAGE_KEYS.active);
  return active;
}

export function saveActive(
  active: ActiveTimer | null,
  storage?: KeyValueStorage | null,
): boolean {
  const store = resolveStorage(storage);
  if (!active) {
    removeKey(store, STORAGE_KEYS.active);
    return true;
  }
  return writeJson(store, STORAGE_KEYS.active, active);
}

export function clearActive(storage?: KeyValueStorage | null): void {
  removeKey(resolveStorage(storage), STORAGE_KEYS.active);
}

/** Exposed for callers that need a validated preset id from storage. */
export function isKnownPresetId(value: unknown): value is PresetId {
  return isPresetId(value);
}

/* -------------------------------------------------------------------------- */
/* v1 → v2 migration                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Copies v1 settings/recent/active into v2 keys when the v2 key is still
 * absent. Existing v2 keys are never overwritten and v1 keys are kept for
 * rollback safety.
 */
export function migrateV1Storage(
  now: number,
  storage?: KeyValueStorage | null,
): void {
  const store = resolveStorage(storage);
  if (!store) return;

  const hasV2Settings = store.getItem(STORAGE_KEYS.settings) != null;
  if (!hasV2Settings) {
    const legacySettings = readJson(store, LEGACY_V1_KEYS.settings);
    if (legacySettings !== undefined) {
      writeJson(store, STORAGE_KEYS.settings, sanitizeSettings(legacySettings));
    }
  }

  const hasV2Recent = store.getItem(STORAGE_KEYS.recent) != null;
  if (!hasV2Recent) {
    const legacyRecent = readJson(store, LEGACY_V1_KEYS.recent);
    if (legacyRecent !== undefined) {
      writeJson(store, STORAGE_KEYS.recent, sanitizeRecent(legacyRecent));
    }
  }

  const hasV2Active = store.getItem(STORAGE_KEYS.active) != null;
  if (!hasV2Active) {
    const legacyActive = readJson(store, LEGACY_V1_KEYS.active);
    if (legacyActive !== undefined) {
      const active = restoreActive(legacyActive, now);
      if (active) writeJson(store, STORAGE_KEYS.active, active);
    }
  }
}
