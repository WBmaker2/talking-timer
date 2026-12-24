import {
  customTimerLabel,
  resolveAnnouncements,
} from "./presets";
import type {
  ActiveTimer,
  AnnouncementOverrides,
  CustomPreset,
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

export function canonicalFired(fired: Iterable<Milestone>): Milestone[] {
  const set = new Set(fired);
  return MILESTONE_ORDER.filter((milestone) => set.has(milestone));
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

export function addOneMinute(timer: ActiveTimer, now: number): ActiveTimer {
  if (!canAddMinute(timer)) return timer;

  const plannedMs = timer.plannedMs + MINUTE_MS;
  const fired = new Set(timer.fired);
  let next: ActiveTimer;
  let newRemaining: number;

  if (timer.status === "running") {
    if (timer.endsAt == null) return timer;
    const endsAt = timer.endsAt + MINUTE_MS;
    newRemaining = Math.max(0, endsAt - now);
    next = { ...timer, plannedMs, endsAt };
  } else {
    const remaining = Math.max(0, timer.remainingMs ?? 0) + MINUTE_MS;
    newRemaining = remaining;
    next = { ...timer, plannedMs, remainingMs: remaining };
  }

  // Allow the 1-minute (and 5-minute) guidance to be spoken once more if the
  // extension puts the timer back above its threshold.
  if (newRemaining > MIN1_MS) fired.delete("min1");
  if (newRemaining > MIN5_MS) fired.delete("min5");

  return { ...next, fired: canonicalFired(fired) };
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

/**
 * Pure milestone evaluation for one tick.
 *
 * `speak` contains the sentences announced on this tick. It does not know
 * about mute or TTS availability; the app decides whether audio is played, but
 * always shows the returned sentence as a caption.
 */
export function dueAnnouncements(
  timer: ActiveTimer,
  settings: Settings,
  now: number,
  overrides?: AnnouncementOverrides,
): DueAnnouncementsResult {
  if (timer.status !== "running" || timer.endsAt == null) {
    return { next: timer, speak: [], chime: false };
  }

  const remaining = Math.max(0, timer.endsAt - now);
  const fired = new Set(timer.fired);
  const due: Milestone[] = [];

  if (!fired.has("start")) due.push("start");
  if (
    !fired.has("min5") &&
    settings.announce5 &&
    timer.plannedMs > 8 * MINUTE_MS &&
    remaining <= MIN5_MS
  ) {
    due.push("min5");
  }
  if (
    !fired.has("min1") &&
    settings.announce1 &&
    timer.plannedMs > 90_000 &&
    remaining <= MIN1_MS
  ) {
    due.push("min1");
  }
  if (
    !fired.has("sec10") &&
    settings.announce10 &&
    timer.plannedMs > 20_000 &&
    remaining <= SEC10_MS
  ) {
    due.push("sec10");
  }

  const reachedEnd = remaining <= 0;
  if (reachedEnd && fired.has("finish")) {
    // Repair a damaged saved timer that is still "running" after its finish
    // milestone was already consumed. Never announce anything late.
    for (const milestone of due) fired.add(milestone);
    const repaired: ActiveTimer = {
      ...finishTimer(timer),
      fired: canonicalFired(fired),
    };
    return { next: repaired, speak: [], chime: false };
  }
  if (reachedEnd) due.push("finish");

  if (due.length === 0) {
    return { next: timer, speak: [], chime: false };
  }

  for (const milestone of due) fired.add(milestone);

  // If several milestones became due while the tab was asleep, only the most
  // recent one is announced; the milestones it skipped stay marked as fired.
  const latest = due[due.length - 1] as Milestone;
  const finishing = latest === "finish";

  let next: ActiveTimer = { ...timer, fired: canonicalFired(fired) };
  if (finishing) next = finishTimer(next);

  const text = announcementText(
    timer.presetId,
    timer.plannedMs,
    latest,
    overrides,
  );
  return {
    next,
    speak: text ? [text] : [],
    chime: finishing,
  };
}
