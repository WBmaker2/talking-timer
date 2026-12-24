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
  MAX_RECENT,
  STORAGE_KEYS,
  addRecent,
  clearActive,
  loadActive,
  loadActiveForBoot,
  loadRecent,
  loadSettings,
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
  it("uses the talking-timer:v1 namespace", () => {
    expect(STORAGE_KEYS).toEqual({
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
      announce5: false,
      announce1: false,
      announce10: true,
      chimeEnabled: false,
      focusSound: "rain",
      focusVolume: 65,
      theme: "contrast",
      reducedMotion: true,
      wakeLock: false,
      customMinutes: 45,
    });
    expect(sanitized).toEqual({
      voiceEnabled: false,
      voiceRate: 0.8,
      announce5: false,
      announce1: false,
      announce10: true,
      chimeEnabled: false,
      focusSound: "rain",
      focusVolume: 65,
      theme: "contrast",
      reducedMotion: true,
      wakeLock: false,
      customMinutes: 45,
    });

    const bad = sanitizeSettings({
      voiceEnabled: "yes",
      voiceRate: 2.5,
      announce5: 0,
      announce1: null,
      announce10: "true",
      chimeEnabled: 1,
      focusSound: "cafe",
      focusVolume: 140,
      theme: "neon",
      reducedMotion: "no",
      wakeLock: undefined,
      customMinutes: 0,
    });
    expect(bad).toEqual(DEFAULT_SETTINGS);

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
