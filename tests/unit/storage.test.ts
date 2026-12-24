import { describe, expect, it } from "vitest";
import { getBuiltInPreset } from "../../src/domain/presets";
import {
  dueAnnouncements,
  formatRemaining,
  remainingMs,
  startTimer,
} from "../../src/domain/timer";
import type { ActiveTimer, Settings } from "../../src/domain/types";
import {
  DEFAULT_SETTINGS,
  LEGACY_V1_KEYS,
  MAX_RECENT,
  STORAGE_KEYS,
  addRecent,
  clearActive,
  loadActive,
  loadActiveForBoot,
  loadRecent,
  loadSettings,
  migrateV1Storage,
  recentLabel,
  recentTimerLabel,
  restoreActive,
  sanitizeActive,
  sanitizeRecent,
  sanitizeSettings,
  saveActive,
  saveRecent,
  saveSettings,
  type KeyValueStorage,
} from "../../src/storage/local";

class MemoryStorage implements KeyValueStorage {
  readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

const T0 = 1_700_000_000_000;
const MIN = 60_000;
const HOUR = 60 * MIN;

describe("storage keys and settings validation", () => {
  it("uses the talking-timer:v2 namespace and keeps the legacy v1 keys", () => {
    expect(STORAGE_KEYS).toEqual({
      settings: "talking-timer:v2:settings",
      active: "talking-timer:v2:active",
      recent: "talking-timer:v2:recent",
      announcements: "talking-timer:v2:announcements",
      sequences: "talking-timer:v2:sequences",
      presets: "talking-timer:v2:presets",
      milestones: "talking-timer:v2:milestones",
    });
    expect(LEGACY_V1_KEYS).toEqual({
      settings: "talking-timer:v1:settings",
      active: "talking-timer:v1:active",
      recent: "talking-timer:v1:recent",
    });
  });

  it("returns defaults for missing, corrupted, or non-object values", () => {
    expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings("broken")).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings([1, 2, 3])).toEqual(DEFAULT_SETTINGS);

    const storage = new MemoryStorage();
    storage.setItem(STORAGE_KEYS.settings, "{not json");
    expect(loadSettings(storage)).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(new MemoryStorage())).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps valid values and falls back per-field for unknown enums and out-of-range numbers", () => {
    const sanitized = sanitizeSettings({
      voiceEnabled: false,
      voiceRate: 0.8,
      preferredVoiceURI: "ko-local-1",
      speechVolume: 80,
      announce5: false,
      announce1: false,
      announce10: true,
      chimeEnabled: false,
      chimePattern: "triple",
      chimeVolume: 60,
      focusSound: "rain",
      focusVolume: 65,
      theme: "chalkboard",
      followSystemTheme: true,
      displaySize: "large",
      reducedMotion: true,
      examMode: true,
      fullscreenOnStart: true,
      autoReturnSeconds: 30,
      sequenceTransitionSeconds: 5,
      notifyOnFinish: true,
      wakeLock: false,
      customMinutes: 45,
    });
    expect(sanitized).toEqual({
      voiceEnabled: false,
      voiceRate: 0.8,
      preferredVoiceURI: "ko-local-1",
      speechVolume: 80,
      announce5: false,
      announce1: false,
      announce10: true,
      chimeEnabled: false,
      chimePattern: "triple",
      chimeVolume: 60,
      focusSound: "rain",
      focusVolume: 65,
      theme: "chalkboard",
      followSystemTheme: true,
      displaySize: "large",
      reducedMotion: true,
      examMode: true,
      fullscreenOnStart: true,
      autoReturnSeconds: 30,
      sequenceTransitionSeconds: 5,
      notifyOnFinish: true,
      wakeLock: false,
      customMinutes: 45,
    });

    const bad = sanitizeSettings({
      voiceEnabled: "yes",
      voiceRate: 2.5,
      preferredVoiceURI: 42,
      announce5: 0,
      announce1: null,
      announce10: "true",
      chimeEnabled: 1,
      chimePattern: "quadruple",
      focusSound: "cafe",
      focusVolume: 140,
      theme: "neon",
      reducedMotion: "no",
      examMode: "yes",
      fullscreenOnStart: 1,
      autoReturnSeconds: 15,
      wakeLock: undefined,
      customMinutes: 0,
      speechVolume: 120,
      chimeVolume: -5,
      followSystemTheme: "yes",
      displaySize: "huge",
      sequenceTransitionSeconds: 7,
      notifyOnFinish: 1,
    });
    expect(bad).toEqual(DEFAULT_SETTINGS);

    expect(sanitizeSettings({ autoReturnSeconds: 10 }).autoReturnSeconds).toBe(10);
    expect(sanitizeSettings({ autoReturnSeconds: 20 }).autoReturnSeconds).toBe(0);
    expect(sanitizeSettings({ preferredVoiceURI: "   " }).preferredVoiceURI).toBeNull();
    expect(sanitizeSettings({ preferredVoiceURI: "voice-uri" }).preferredVoiceURI).toBe(
      "voice-uri",
    );
    expect(sanitizeSettings({ chimePattern: "triple" }).chimePattern).toBe("triple");
    expect(sanitizeSettings({ theme: "chalkboard" }).theme).toBe("chalkboard");
    expect(sanitizeSettings({ examMode: true }).examMode).toBe(true);
    expect(sanitizeSettings({ fullscreenOnStart: true }).fullscreenOnStart).toBe(true);

    expect(sanitizeSettings({ voiceRate: 0.7 }).voiceRate).toBe(1.0);
    expect(sanitizeSettings({ focusVolume: -1 }).focusVolume).toBe(40);
    expect(sanitizeSettings({ focusVolume: 101 }).focusVolume).toBe(40);
    expect(sanitizeSettings({ focusVolume: 0 }).focusVolume).toBe(0);
    expect(sanitizeSettings({ focusVolume: 100 }).focusVolume).toBe(100);
    expect(sanitizeSettings({ customMinutes: 181 }).customMinutes).toBe(25);
    expect(sanitizeSettings({ customMinutes: 1.5 }).customMinutes).toBe(25);
    expect(sanitizeSettings({ customMinutes: 180 }).customMinutes).toBe(180);
    expect(sanitizeSettings({ focusSound: "none" }).focusSound).toBe("none");
    expect(sanitizeSettings({ theme: "light" }).theme).toBe("light");
    expect(sanitizeSettings({ theme: "dark" }).theme).toBe("dark");
    expect(sanitizeSettings({ speechVolume: 0 }).speechVolume).toBe(0);
    expect(sanitizeSettings({ chimeVolume: 100 }).chimeVolume).toBe(100);
    expect(sanitizeSettings({ displaySize: "large" }).displaySize).toBe("large");
    expect(sanitizeSettings({ sequenceTransitionSeconds: 0 }).sequenceTransitionSeconds).toBe(0);
    expect(sanitizeSettings({ sequenceTransitionSeconds: 10 }).sequenceTransitionSeconds).toBe(10);
    expect(sanitizeSettings({ followSystemTheme: true }).followSystemTheme).toBe(true);
    expect(sanitizeSettings({ notifyOnFinish: true }).notifyOnFinish).toBe(true);
  });

  it("round-trips settings through storage", () => {
    const storage = new MemoryStorage();
    const next: Settings = {
      ...DEFAULT_SETTINGS,
      theme: "dark",
      focusSound: "brown",
      focusVolume: 30,
      announce10: true,
      voiceRate: 1.2,
      customMinutes: 50,
    };
    expect(saveSettings(next, storage)).toBe(true);
    expect(loadSettings(storage)).toEqual(next);
  });

  it("survives storage write failures without throwing", () => {
    const broken: KeyValueStorage = {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("quota");
      },
      removeItem() {
        throw new Error("blocked");
      },
    };
    expect(loadSettings(broken)).toEqual(DEFAULT_SETTINGS);
    expect(saveSettings({ ...DEFAULT_SETTINGS }, broken)).toBe(false);
    expect(loadRecent(broken)).toEqual([]);
    expect(loadActive(broken)).toBeNull();
    expect(() => clearActive(broken)).not.toThrow();
  });
});

describe("recent presets", () => {
  it("drops invalid entries, de-duplicates, sorts newest first, and limits to 5", () => {
    const raw = [
      { presetId: "group5", minutes: 5, usedAt: 500 },
      { presetId: "group5", minutes: 5, usedAt: 900 },
      { presetId: "unknown", minutes: 5, usedAt: 1000 },
      { presetId: "custom", minutes: 0, usedAt: 1000 },
      { presetId: "custom", minutes: 25.5, usedAt: 1000 },
      { presetId: "custom", minutes: 25, usedAt: 700 },
      { presetId: "custom", minutes: 40, usedAt: 600 },
      { presetId: "exam20", minutes: 20, usedAt: 400 },
      { presetId: "break10", minutes: 10, usedAt: 300 },
      { presetId: "cleanup2", minutes: 2, usedAt: 200 },
      "nope",
    ];
    expect(sanitizeRecent(raw)).toEqual([
      { presetId: "group5", minutes: 5, usedAt: 900 },
      { presetId: "custom", minutes: 25, usedAt: 700 },
      { presetId: "custom", minutes: 40, usedAt: 600 },
      { presetId: "exam20", minutes: 20, usedAt: 400 },
      { presetId: "break10", minutes: 10, usedAt: 300 },
    ]);
    expect(sanitizeRecent("not an array")).toEqual([]);
  });

  it("refreshes a repeated preset instead of duplicating it and keeps at most 5", () => {
    let recent = addRecent([], { presetId: "presentation3", minutes: 3, usedAt: 1 });
    recent = addRecent(recent, { presetId: "group5", minutes: 5, usedAt: 2 });
    recent = addRecent(recent, { presetId: "custom", minutes: 25, usedAt: 3 });
    recent = addRecent(recent, { presetId: "presentation3", minutes: 3, usedAt: 4 });
    expect(recent.map((entry) => [entry.presetId, entry.minutes, entry.usedAt])).toEqual([
      ["presentation3", 3, 4],
      ["custom", 25, 3],
      ["group5", 5, 2],
    ]);

    for (let i = 0; i < 8; i += 1) {
      recent = addRecent(recent, {
        presetId: "custom",
        minutes: 10 + i,
        usedAt: 10 + i,
      });
    }
    expect(recent).toHaveLength(MAX_RECENT);
    expect(recent[0]).toEqual({ presetId: "custom", minutes: 17, usedAt: 17 });
    expect(recent[4]).toEqual({ presetId: "custom", minutes: 13, usedAt: 13 });
  });

  it("round-trips and labels built-in and custom chips", () => {
    const storage = new MemoryStorage();
    saveRecent(
      [
        { presetId: "custom", minutes: 25, usedAt: 2 },
        { presetId: "group5", minutes: 5, usedAt: 1 },
      ],
      storage,
    );
    const loaded = loadRecent(storage);
    expect(loaded).toHaveLength(2);
    expect(recentLabel(loaded[0]!)).toBe("25분");
    expect(recentTimerLabel(loaded[0]!)).toBe("25분 타이머");
    expect(recentLabel(loaded[1]!)).toBe("모둠 5분");
    expect(recentTimerLabel(loaded[1]!)).toBe("모둠 5분");
  });
});

describe("active timer validation and recovery", () => {
  const running = startTimer(getBuiltInPreset("presentation3"), T0);

  it("accepts a well-formed running timer", () => {
    expect(sanitizeActive(running)).toEqual(running);
  });

  it("rejects malformed or unknown statuses and missing cross-fields", () => {
    expect(sanitizeActive(null)).toBeNull();
    expect(sanitizeActive({})).toBeNull();
    expect(sanitizeActive({ ...running, status: "idle" })).toBeNull();
    expect(sanitizeActive({ ...running, presetId: "unknown" })).toBeNull();
    expect(sanitizeActive({ ...running, kind: "rest" })).toBeNull();
    expect(sanitizeActive({ ...running, label: "" })).toBeNull();
    expect(sanitizeActive({ ...running, plannedMs: 1000 })).toBeNull();
    expect(sanitizeActive({ ...running, plannedMs: 180 * MIN + 1 })).toBeNull();
    expect(sanitizeActive({ ...running, endsAt: null })).toBeNull();
    expect(sanitizeActive({ ...running, startedAt: 0 })).toBeNull();

    const paused = {
      ...running,
      status: "paused",
      endsAt: null,
      remainingMs: 90_000,
    };
    expect(sanitizeActive(paused)).toEqual(paused);
    expect(sanitizeActive({ ...paused, remainingMs: null })).toBeNull();
    expect(sanitizeActive({ ...paused, remainingMs: -1 })).toBeNull();

    const finished = {
      ...running,
      status: "finished",
      endsAt: null,
      finishedAt: T0 + 180_000,
    };
    expect(sanitizeActive(finished)).toEqual(finished);
    expect(sanitizeActive({ ...finished, finishedAt: null })).toBeNull();
  });

  it("filters unknown milestones and stores them in canonical order", () => {
    const dirty = {
      ...running,
      fired: ["finish", "bogus", "start", "min1", "start"],
    };
    expect(sanitizeActive(dirty)?.fired).toEqual(["start", "min1", "finish"]);
  });

  it("calculates remaining time from a future endsAt after restoring", () => {
    const restored = restoreActive(running, T0 + 30_000);
    expect(restored).toEqual(running);
    expect(remainingMs(restored as ActiveTimer, T0 + 30_000)).toBe(150_000);
    expect(formatRemaining(remainingMs(restored as ActiveTimer, T0 + 30_000))).toBe(
      "02:30",
    );
  });

  it("converts an overdue running timer to finished on its first tick", () => {
    const restored = restoreActive(running, T0 + 180_000 + 10_000);
    expect(restored?.status).toBe("running");
    const tick = dueAnnouncements(restored as ActiveTimer, DEFAULT_SETTINGS, T0 + 190_000);
    expect(tick.next.status).toBe("finished");
    expect(tick.next.finishedAt).toBe(T0 + 180_000);
    expect(tick.speak).toEqual(["시간이 끝났습니다. 발표를 마쳐 주세요."]);
    expect(tick.chime).toBe(true);
  });

  it("keeps a long-overdue (but under one hour) running timer so the app can finish it", () => {
    const fifteenMinutesLate = T0 + 3 * MIN + 15 * MIN;
    const restored = restoreActive(running, fifteenMinutesLate);
    expect(restored).not.toBeNull();
    const tick = dueAnnouncements(restored as ActiveTimer, DEFAULT_SETTINGS, fifteenMinutesLate);
    expect(tick.next.status).toBe("finished");
    expect(tick.next.finishedAt).toBe(T0 + 3 * MIN);
  });

  it("drops timers finished more than one hour ago and keeps those within an hour", () => {
    const finished: ActiveTimer = {
      ...running,
      status: "finished",
      endsAt: null,
      finishedAt: T0 + 180_000,
      fired: ["start", "min1", "finish"],
    };
    expect(restoreActive(finished, T0 + 180_000 + HOUR)).not.toBeNull();
    expect(restoreActive(finished, T0 + 180_000 + HOUR + 1)).toBeNull();
    expect(restoreActive(finished, T0 + 180_000 + 50 * MIN)).not.toBeNull();

    const staleRunning = { ...running, endsAt: T0 - 1 };
    expect(restoreActive(staleRunning, T0 - 1 + HOUR)).not.toBeNull();
    expect(restoreActive(staleRunning, T0 - 1 + HOUR + 1)).toBeNull();
  });

  it("keeps paused timers regardless of elapsed wall-clock time", () => {
    const paused: ActiveTimer = {
      ...running,
      status: "paused",
      endsAt: null,
      remainingMs: 42_000,
      fired: ["start"],
    };
    expect(restoreActive(paused, T0 + 10 * HOUR)).toEqual(paused);
  });

  it("persists active state and clears expired entries on boot", () => {
    const storage = new MemoryStorage();
    expect(saveActive(running, storage)).toBe(true);
    expect(loadActive(storage)).toEqual(running);

    // Fresh: restored.
    expect(loadActiveForBoot(T0 + 10_000, storage)).toEqual(running);
    // Stale by more than an hour: removed from storage and not returned.
    expect(loadActiveForBoot(T0 + 3 * MIN + HOUR + 1, storage)).toBeNull();
    expect(storage.getItem(STORAGE_KEYS.active)).toBeNull();

    saveActive(null, storage);
    expect(storage.getItem(STORAGE_KEYS.active)).toBeNull();
  });
});

describe("v1 → v2 storage migration", () => {
  it("copies legacy settings, recent presets, and a recoverable active timer once", () => {
    const storage = new MemoryStorage();
    storage.setItem(
      LEGACY_V1_KEYS.settings,
      JSON.stringify({
        voiceEnabled: false,
        voiceRate: 1.2,
        announce10: true,
        theme: "dark",
        focusSound: "brown",
        focusVolume: 55,
        customMinutes: 40,
      }),
    );
    storage.setItem(
      LEGACY_V1_KEYS.recent,
      JSON.stringify([
        { presetId: "group5", minutes: 5, usedAt: 200 },
        { presetId: "custom", minutes: 40, usedAt: 100 },
      ]),
    );
    storage.setItem(
      LEGACY_V1_KEYS.active,
      JSON.stringify({
        presetId: "group5",
        label: "모둠 5분",
        kind: "focus",
        status: "running",
        plannedMs: 5 * MIN,
        startedAt: T0 - 30_000,
        endsAt: T0 + 270_000,
        remainingMs: null,
        finishedAt: null,
        fired: ["start"],
      }),
    );

    migrateV1Storage(T0, storage);

    expect(storage.getItem(STORAGE_KEYS.settings)).not.toBeNull();
    const settings = loadSettings(storage);
    expect(settings).toMatchObject({
      voiceEnabled: false,
      voiceRate: 1.2,
      preferredVoiceURI: null,
      announce10: true,
      theme: "dark",
      focusSound: "brown",
      focusVolume: 55,
      customMinutes: 40,
      // v2 defaults for fields that did not exist in v1
      chimePattern: "double",
      examMode: false,
      fullscreenOnStart: false,
      autoReturnSeconds: 0,
    });
    // Legacy keys are kept for rollback safety.
    expect(storage.getItem(LEGACY_V1_KEYS.settings)).not.toBeNull();

    const recent = loadRecent(storage);
    expect(recent.map((entry) => entry.presetId)).toEqual(["group5", "custom"]);

    const active = loadActiveForBoot(T0, storage);
    expect(active).toMatchObject({
      presetId: "group5",
      label: "모둠 5분",
      status: "running",
      fired: ["start"],
    });
    expect(active?.sequence).toBeUndefined();
    expect(storage.getItem(LEGACY_V1_KEYS.active)).not.toBeNull();
  });

  it("never overwrites existing v2 data and is safe to run repeatedly", () => {
    const storage = new MemoryStorage();
    storage.setItem(
      LEGACY_V1_KEYS.settings,
      JSON.stringify({ theme: "contrast", customMinutes: 10 }),
    );
    storage.setItem(
      LEGACY_V1_KEYS.recent,
      JSON.stringify([{ presetId: "cleanup2", minutes: 2, usedAt: 1 }]),
    );
    storage.setItem(
      STORAGE_KEYS.settings,
      JSON.stringify({ ...DEFAULT_SETTINGS, theme: "dark", customMinutes: 77 }),
    );
    storage.setItem(
      STORAGE_KEYS.recent,
      JSON.stringify([{ presetId: "exam20", minutes: 20, usedAt: 9 }]),
    );

    migrateV1Storage(T0, storage);
    migrateV1Storage(T0 + 1000, storage);

    expect(loadSettings(storage).theme).toBe("dark");
    expect(loadSettings(storage).customMinutes).toBe(77);
    expect(loadRecent(storage)).toEqual([
      { presetId: "exam20", minutes: 20, usedAt: 9 },
    ]);
  });

  it("drops expired legacy active timers and does not create a v2 active key", () => {
    const storage = new MemoryStorage();
    storage.setItem(
      LEGACY_V1_KEYS.active,
      JSON.stringify({
        presetId: "cleanup2",
        label: "정리 2분",
        kind: "focus",
        status: "finished",
        plannedMs: 2 * MIN,
        startedAt: T0 - 2 * 60 * MIN,
        endsAt: null,
        remainingMs: null,
        finishedAt: T0 - 61 * MIN,
        fired: ["start", "min1", "finish"],
      }),
    );

    migrateV1Storage(T0, storage);
    expect(storage.getItem(STORAGE_KEYS.active)).toBeNull();
    expect(loadActiveForBoot(T0, storage)).toBeNull();
  });

  it("tolerates corrupted legacy JSON", () => {
    const storage = new MemoryStorage();
    storage.setItem(LEGACY_V1_KEYS.settings, "{broken");
    storage.setItem(LEGACY_V1_KEYS.recent, "not json");
    storage.setItem(LEGACY_V1_KEYS.active, "[]");

    expect(() => migrateV1Storage(T0, storage)).not.toThrow();
    expect(storage.getItem(STORAGE_KEYS.settings)).toBeNull();
    expect(storage.getItem(STORAGE_KEYS.recent)).toBeNull();
    expect(storage.getItem(STORAGE_KEYS.active)).toBeNull();
  });
});
