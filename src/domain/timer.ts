import {
  announcementMinutes,
  customTimerLabel,
  fillAnnouncement,
  resolveAnnouncements,
} from "./presets";
import { EXTRA_MILESTONE_MARGIN_MS, milestoneFiredId } from "./milestones";
import type {
  ActiveTimer,
  AnnouncementOverrides,
  CustomPreset,
  ExtraMilestone,
  Milestone,
  PresetId,
  Settings,
  TimerPreset,
} from "./types";

export const MIN_MINUTES = 1;
export const MAX_MINUTES = 180;
export const MINUTE_MS = 60_000;
export const MAX_PLANNED_MS = MAX_MINUTES * MINUTE_MS;

const MIN5_MS = 5 * MINUTE_MS;
const MIN1_MS = 60_000;
const SEC10_MS = 10_000;

const MILESTONE_ORDER: readonly Milestone[] = [
  "start",
  "min5",
  "min1",
  "sec10",
  "finish",
];

export interface DueAnnouncementsResult {
  next: ActiveTimer;
  speak: string[];
  chime: boolean;
}

export function isTimerPreset(
  preset: TimerPreset | CustomPreset,
): preset is TimerPreset {
  return "announcements" in preset && "label" in preset && "id" in preset;
}

export function normalizeMinutes(minutes: number): number {
  if (!Number.isFinite(minutes)) return MIN_MINUTES;
  return Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, Math.trunc(minutes)));
}

/** Base milestones first in canonical order, then any extra milestone ids. */
export function canonicalFired(fired: Iterable<string>): string[] {
  const set = new Set(fired);
  const base = MILESTONE_ORDER.filter((milestone) => set.has(milestone));
  const extras = [...set]
    .filter((entry) => !(MILESTONE_ORDER as readonly string[]).includes(entry))
    .sort();
  return [...base, ...extras];
}

export function remainingMs(timer: ActiveTimer, now: number): number {
  if (timer.status === "paused") return Math.max(0, timer.remainingMs ?? 0);
  if (timer.status === "running" && timer.endsAt != null) {
    return Math.max(0, timer.endsAt - now);
  }
  return 0;
}

/**
 * Formats as MM:SS, or H:MM:SS once an hour or more remains.
 * Partial seconds round up so a fresh 3 minute timer reads 03:00, not 02:59.
 */
export function formatRemaining(ms: number): string {
  const totalSec =
    Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 1000) : 0;
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** "HH:MM" in local time, prefixed when the timer ends on a later day. */
export function formatEndClock(endsAt: number, now: number): string {
  const end = new Date(endsAt);
  const current = new Date(now);
  const hh = String(end.getHours()).padStart(2, "0");
  const mm = String(end.getMinutes()).padStart(2, "0");
  const sameDay =
    end.getFullYear() === current.getFullYear() &&
    end.getMonth() === current.getMonth() &&
    end.getDate() === current.getDate();
  if (sameDay) return `${hh}:${mm}`;
  const endDay = new Date(
    end.getFullYear(),
    end.getMonth(),
    end.getDate(),
  ).getTime();
  const currentDay = new Date(
    current.getFullYear(),
    current.getMonth(),
    current.getDate(),
  ).getTime();
  if (Math.round((endDay - currentDay) / 86_400_000) === 1) {
    return `내일 ${hh}:${mm}`;
  }
  return `${end.getMonth() + 1}/${end.getDate()} ${hh}:${mm}`;
}

export function progressRatio(timer: ActiveTimer, now: number): number {
  if (timer.plannedMs <= 0) return 0;
  return Math.min(1, Math.max(0, remainingMs(timer, now) / timer.plannedMs));
}

export function startTimer(
  preset: TimerPreset | CustomPreset,
  now: number,
): ActiveTimer {
  if (isTimerPreset(preset)) {
    const minutes = normalizeMinutes(preset.minutes);
    const plannedMs = minutes * MINUTE_MS;
    return {
      presetId: preset.id,
      label: preset.label,
      kind: preset.kind,
      status: "running",
      plannedMs,
      startedAt: now,
      endsAt: now + plannedMs,
      remainingMs: null,
      finishedAt: null,
      fired: [],
    };
  }

  const minutes = normalizeMinutes(preset.minutes);
  const plannedMs = minutes * MINUTE_MS;
  return {
    presetId: "custom",
    label: customTimerLabel(minutes),
    kind: preset.kind,
    status: "running",
    plannedMs,
    startedAt: now,
    endsAt: now + plannedMs,
    remainingMs: null,
    finishedAt: null,
    fired: [],
  };
}

export function pauseTimer(timer: ActiveTimer, now: number): ActiveTimer {
  if (timer.status !== "running" || timer.endsAt == null) return timer;
  const remaining = Math.max(0, timer.endsAt - now);
  // A zero-remaining timer must be allowed to finish on the next tick instead
  // of freezing at 00:00 in the paused state.
  if (remaining <= 0) return timer;
  return {
    ...timer,
    status: "paused",
    remainingMs: remaining,
    endsAt: null,
  };
}

export function resumeTimer(timer: ActiveTimer, now: number): ActiveTimer {
  if (timer.status !== "paused") return timer;
  const remaining = Math.max(0, timer.remainingMs ?? 0);
  return {
    ...timer,
    status: "running",
    endsAt: now + remaining,
    remainingMs: null,
  };
}

export function canAddMinute(timer: ActiveTimer): boolean {
  return (
    (timer.status === "running" || timer.status === "paused") &&
    timer.plannedMs + MINUTE_MS <= MAX_PLANNED_MS
  );
}

/**
 * Extends a running or paused timer by whole minutes, capped at 180 minutes
 * total (only the remaining capacity is added when the cap is near).
 * `extraMilestones` are re-armed when the new remaining time goes back above
 * their threshold so the teacher hears them again.
 */
export function addMinutes(
  timer: ActiveTimer,
  now: number,
  minutes: number,
  extraMilestones: readonly ExtraMilestone[] = [],
): ActiveTimer {
  if (minutes <= 0 || !Number.isInteger(minutes)) return timer;
  if (timer.status !== "running" && timer.status !== "paused") return timer;
  const capacity = MAX_PLANNED_MS - timer.plannedMs;
  const addedMs = Math.min(minutes * MINUTE_MS, capacity);
  if (addedMs <= 0) return timer;

  const plannedMs = timer.plannedMs + addedMs;
  const fired = new Set(timer.fired);
  let next: ActiveTimer;
  let newRemaining: number;

  if (timer.status === "running") {
    if (timer.endsAt == null) return timer;
    const endsAt = timer.endsAt + addedMs;
    newRemaining = Math.max(0, endsAt - now);
    next = { ...timer, plannedMs, endsAt };
  } else {
    const remaining = Math.max(0, timer.remainingMs ?? 0) + addedMs;
    newRemaining = remaining;
    next = { ...timer, plannedMs, remainingMs: remaining };
  }

  // Allow guidance to be spoken once more if the extension puts the timer
  // back above its threshold.
  if (newRemaining > MIN1_MS) fired.delete("min1");
  if (newRemaining > MIN5_MS) fired.delete("min5");
  for (const extra of extraMilestones) {
    if (newRemaining > extra.secondsBeforeEnd * 1000) {
      fired.delete(milestoneFiredId(extra.id));
    }
  }

  const stats = timer.stats ?? { extendedMs: 0, reducedMs: 0 };
  return {
    ...next,
    fired: canonicalFired(fired),
    stats: { extendedMs: stats.extendedMs + addedMs, reducedMs: stats.reducedMs },
  };
}

export function addOneMinute(
  timer: ActiveTimer,
  now: number,
  extraMilestones: readonly ExtraMilestone[] = [],
): ActiveTimer {
  return addMinutes(timer, now, 1, extraMilestones);
}

/**
 * Cuts up to one minute from the remaining time without changing plannedMs.
 * Threshold notices that are now in the past are marked as fired so cutting
 * time never triggers a stale "1분 남았습니다" style announcement. When the
 * remaining time reaches zero the timer ends immediately (endsAt = now, or a
 * zero paused remainder that finishes on resume).
 */
export function subtractMinute(
  timer: ActiveTimer,
  now: number,
  extraMilestones: readonly ExtraMilestone[] = [],
): ActiveTimer {
  if (timer.status !== "running" && timer.status !== "paused") return timer;
  const remaining = remainingMs(timer, now);
  if (remaining <= 0) return timer;
  const cut = Math.min(MINUTE_MS, remaining);
  const newRemaining = remaining - cut;

  // Strictly past a threshold: landing exactly on one (for example 2:00 → 1:00)
  // still lets the normal announcement fire on the next tick.
  const fired = new Set(timer.fired);
  if (timer.plannedMs > 8 * MINUTE_MS && newRemaining < MIN5_MS) fired.add("min5");
  if (timer.plannedMs > 90_000 && newRemaining < MIN1_MS) fired.add("min1");
  if (timer.plannedMs > 20_000 && newRemaining < SEC10_MS) fired.add("sec10");
  for (const extra of extraMilestones) {
    const atMs = extra.secondsBeforeEnd * 1000;
    if (
      timer.plannedMs > atMs + EXTRA_MILESTONE_MARGIN_MS &&
      newRemaining < atMs
    ) {
      fired.add(milestoneFiredId(extra.id));
    }
  }

  const stats = timer.stats ?? { extendedMs: 0, reducedMs: 0 };
  const nextStats = { extendedMs: stats.extendedMs, reducedMs: stats.reducedMs + cut };

  if (timer.status === "running") {
    if (timer.endsAt == null) return timer;
    return {
      ...timer,
      endsAt: newRemaining <= 0 ? now : timer.endsAt - cut,
      fired: canonicalFired(fired),
      stats: nextStats,
    };
  }

  return {
    ...timer,
    remainingMs: newRemaining,
    fired: canonicalFired(fired),
    stats: nextStats,
  };
}

/**
 * Finish-screen extension for a single timer: starts a fresh running session
 * of `minutes` from now, keeping the preset identity. The start sentence is
 * skipped (fired = ["start"]); the caller announces "N분 더 드립니다.".
 */
export function extendAfterFinish(
  timer: ActiveTimer,
  minutes: number,
  now: number,
): ActiveTimer {
  if (timer.status !== "finished" || timer.sequence) return timer;
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10) return timer;
  const plannedMs = Math.min(MAX_PLANNED_MS, minutes * MINUTE_MS);
  const next: ActiveTimer = {
    presetId: timer.presetId,
    label: timer.label,
    kind: timer.kind,
    status: "running",
    plannedMs,
    startedAt: now,
    endsAt: now + plannedMs,
    remainingMs: null,
    finishedAt: null,
    fired: ["start"],
  };
  if (timer.userPresetId) next.userPresetId = timer.userPresetId;
  return next;
}

export function resetTimer(): null {
  return null;
}

function finishTimer(timer: ActiveTimer): ActiveTimer {
  return {
    ...timer,
    status: "finished",
    finishedAt: timer.endsAt ?? timer.finishedAt ?? null,
    endsAt: null,
    remainingMs: null,
  };
}

function announcementText(
  presetId: PresetId,
  plannedMs: number,
  milestone: Milestone,
  overrides?: AnnouncementOverrides,
): string {
  const announcements = resolveAnnouncements(presetId, plannedMs, overrides);
  return announcements[milestone];
}

interface DueCandidate {
  key: string;
  /** Negative threshold in ms: smaller means closer to the finish. */
  rank: number;
  text: string;
}

/**
 * Pure milestone evaluation for one tick.
 *
 * `speak` contains the sentences announced on this tick. It does not know
 * about mute or TTS availability; the app decides whether audio is played, but
 * always shows the returned sentence as a caption. Extra milestones (arbitrary
 * "N분 전" points) are evaluated alongside the base milestones.
 */
export function dueAnnouncements(
  timer: ActiveTimer,
  settings: Settings,
  now: number,
  overrides?: AnnouncementOverrides,
  extraMilestones: readonly ExtraMilestone[] = [],
): DueAnnouncementsResult {
  if (timer.status !== "running" || timer.endsAt == null) {
    return { next: timer, speak: [], chime: false };
  }

  const remaining = Math.max(0, timer.endsAt - now);
  const fired = new Set(timer.fired);
  const due: DueCandidate[] = [];

  if (!fired.has("start")) {
    due.push({
      key: "start",
      rank: Number.NEGATIVE_INFINITY,
      text: announcementText(timer.presetId, timer.plannedMs, "start", overrides),
    });
  }
  if (
    !fired.has("min5") &&
    settings.announce5 &&
    timer.plannedMs > 8 * MINUTE_MS &&
    remaining <= MIN5_MS
  ) {
    due.push({
      key: "min5",
      rank: -MIN5_MS,
      text: announcementText(timer.presetId, timer.plannedMs, "min5", overrides),
    });
  }
  if (
    !fired.has("min1") &&
    settings.announce1 &&
    timer.plannedMs > 90_000 &&
    remaining <= MIN1_MS
  ) {
    due.push({
      key: "min1",
      rank: -MIN1_MS,
      text: announcementText(timer.presetId, timer.plannedMs, "min1", overrides),
    });
  }
  if (
    !fired.has("sec10") &&
    settings.announce10 &&
    timer.plannedMs > 20_000 &&
    remaining <= SEC10_MS
  ) {
    due.push({
      key: "sec10",
      rank: -SEC10_MS,
      text: announcementText(timer.presetId, timer.plannedMs, "sec10", overrides),
    });
  }
  for (const extra of extraMilestones) {
    const key = milestoneFiredId(extra.id);
    if (fired.has(key)) continue;
    const atMs = extra.secondsBeforeEnd * 1000;
    if (timer.plannedMs > atMs + EXTRA_MILESTONE_MARGIN_MS && remaining <= atMs) {
      due.push({
        key,
        rank: -atMs,
        text: fillAnnouncement(
          extra.text,
          announcementMinutes(timer.presetId, timer.plannedMs),
        ),
      });
    }
  }

  const reachedEnd = remaining <= 0;
  if (reachedEnd && fired.has("finish")) {
    // Repair a damaged saved timer that is still "running" after its finish
    // milestone was already consumed. Never announce anything late.
    for (const candidate of due) fired.add(candidate.key);
    const repaired: ActiveTimer = {
      ...finishTimer(timer),
      fired: canonicalFired(fired),
    };
    return { next: repaired, speak: [], chime: false };
  }
  if (reachedEnd) {
    due.push({
      key: "finish",
      rank: 0,
      text: announcementText(timer.presetId, timer.plannedMs, "finish", overrides),
    });
  }

  if (due.length === 0) {
    return { next: timer, speak: [], chime: false };
  }

  for (const candidate of due) fired.add(candidate.key);

  // If several milestones became due while the tab was asleep, only the most
  // recent one is announced; the milestones it skipped stay marked as fired.
  const ordered = due.slice().sort((a, b) => a.rank - b.rank);
  const latest = ordered[ordered.length - 1] as DueCandidate;
  const finishing = latest.key === "finish";

  let next: ActiveTimer = { ...timer, fired: canonicalFired(fired) };
  if (finishing) next = finishTimer(next);

  const text = latest.text;
  return {
    next,
    speak: text ? [text] : [],
    chime: finishing,
  };
}
