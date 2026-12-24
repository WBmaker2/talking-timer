import { numberToKorean } from "./korean-number";
import type {
  AnnouncementField,
  AnnouncementOverrides,
  BuiltInPresetId,
  Milestone,
  PresetAnnouncements,
  PresetId,
  TimerPreset,
} from "./types";

export const MAX_ANNOUNCEMENT_LENGTH = 60;

export const ALL_ANNOUNCEMENT_FIELDS: readonly AnnouncementField[] = [
  "start",
  "min5",
  "min1",
  "sec10",
  "finish",
];

export const BUILT_IN_PRESETS: readonly TimerPreset[] = [
  {
    id: "presentation3",
    label: "발표 3분",
    minutes: 3,
    kind: "focus",
    purpose: "발표·구술",
    announcements: {
      start: "3분 발표를 시작합니다.",
      min1: "1분 남았습니다.",
      finish: "시간이 끝났습니다. 발표를 마쳐 주세요.",
    },
  },
  {
    id: "group5",
    label: "모둠 5분",
    minutes: 5,
    kind: "focus",
    purpose: "모둠 활동·토의",
    announcements: {
      start: "모둠 활동을 시작합니다. 5분 있습니다.",
      min1: "1분 남았습니다. 정리할 준비를 해 주세요.",
      finish: "모둠 활동 시간이 끝났습니다.",
    },
  },
  {
    id: "exam20",
    label: "지필 20분",
    minutes: 20,
    kind: "focus",
    purpose: "지필 평가",
    announcements: {
      start: "평가를 시작합니다. 20분 있습니다.",
      min1: "1분 남았습니다. 답안을 확인해 주세요.",
      finish: "평가 시간이 끝났습니다. 필기도구를 내려놓아 주세요.",
    },
  },
  {
    id: "break10",
    label: "쉬는 시간 10분",
    minutes: 10,
    kind: "break",
    purpose: "쉬는 시간",
    announcements: {
      start: "쉬는 시간입니다. 10분 뒤에 시작합니다.",
      min1: "1분 남았습니다. 자리로 돌아올 준비를 해 주세요.",
      finish: "쉬는 시간이 끝났습니다. 자리로 돌아와 주세요.",
    },
  },
  {
    id: "cleanup2",
    label: "정리 2분",
    minutes: 2,
    kind: "focus",
    purpose: "수업 끝 정리",
    announcements: {
      start: "정리 시간을 시작합니다. 2분 있습니다.",
      min1: "1분 남았습니다.",
      finish: "정리 시간이 끝났습니다.",
    },
  },
] as const;

/** Alias kept short for UI imports. */
export const PRESETS = BUILT_IN_PRESETS;

export const CUSTOM_PRESET_PURPOSE = "직접 입력";

export const CUSTOM_ANNOUNCEMENTS = {
  start: "{분}분 타이머를 시작합니다.",
  min5: "5분 남았습니다.",
  min1: "1분 남았습니다.",
  sec10: "10초 남았습니다.",
  finish: "시간이 끝났습니다.",
} as const;

export const DEFAULT_MIN5_TEXT = "5분 남았습니다.";
export const DEFAULT_SEC10_TEXT = "10초 남았습니다.";
export const DEFAULT_MIN1_TEXT = "1분 남았습니다.";

export type ResolvedAnnouncements = Record<Milestone, string>;

export function findBuiltInPreset(id: string): TimerPreset | undefined {
  return BUILT_IN_PRESETS.find((preset) => preset.id === id);
}

export function getBuiltInPreset(id: BuiltInPresetId): TimerPreset {
  const preset = findBuiltInPreset(id);
  if (!preset) throw new Error(`Unknown preset: ${id}`);
  return preset;
}

export function isBuiltInPresetId(value: unknown): value is BuiltInPresetId {
  return (
    typeof value === "string" &&
    BUILT_IN_PRESETS.some((preset) => preset.id === value)
  );
}

export function isPresetId(value: unknown): value is PresetId {
  return value === "custom" || isBuiltInPresetId(value);
}

export function customTimerLabel(minutes: number): string {
  return `${minutes}분 타이머`;
}

export function fillAnnouncement(template: string, minutes: number): string {
  const safeMinutes = Math.min(180, Math.max(1, Math.round(minutes)));
  return template.replace(/\{분\}/g, numberToKorean(safeMinutes));
}

/**
 * Default (un-overridden) template for any announcement field. Used both for
 * resolving announcements and for deciding whether a stored override differs
 * from the default.
 */
export function getDefaultAnnouncementTemplate(
  presetId: PresetId,
  field: AnnouncementField,
): string {
  if (presetId === "custom") {
    switch (field) {
      case "start":
        return CUSTOM_ANNOUNCEMENTS.start;
      case "min5":
        return CUSTOM_ANNOUNCEMENTS.min5;
      case "min1":
        return CUSTOM_ANNOUNCEMENTS.min1;
      case "sec10":
        return CUSTOM_ANNOUNCEMENTS.sec10;
      case "finish":
        return CUSTOM_ANNOUNCEMENTS.finish;
    }
  }
  const preset = findBuiltInPreset(presetId) ?? (BUILT_IN_PRESETS[0] as TimerPreset);
  const announcements: PresetAnnouncements = preset.announcements;
  switch (field) {
    case "start":
      return announcements.start;
    case "min5":
      return announcements.min5 ?? DEFAULT_MIN5_TEXT;
    case "min1":
      return announcements.min1 ?? DEFAULT_MIN1_TEXT;
    case "sec10":
      return announcements.sec10 ?? DEFAULT_SEC10_TEXT;
    case "finish":
      return announcements.finish;
  }
}

/**
 * Minutes used for `{분}` substitution: built-in presets always use their
 * configured minutes; custom timers derive it from plannedMs so restored or
 * extended timers keep a consistent label.
 */
export function announcementMinutes(presetId: PresetId, plannedMs: number): number {
  if (presetId === "custom") {
    return Math.min(180, Math.max(1, Math.round(plannedMs / 60_000)));
  }
  const preset = findBuiltInPreset(presetId) ?? (BUILT_IN_PRESETS[0] as TimerPreset);
  return preset.minutes;
}

/**
 * Resolves every milestone sentence for a session, applying per-field
 * overrides (start, min5, min1, sec10, finish) for built-in presets and the
 * shared custom template.
 */
export function resolveAnnouncements(
  presetId: PresetId,
  plannedMs: number,
  overrides?: AnnouncementOverrides,
): ResolvedAnnouncements {
  const minutes = announcementMinutes(presetId, plannedMs);
  const override = overrides?.[presetId];
  const resolved = {} as ResolvedAnnouncements;
  for (const field of ALL_ANNOUNCEMENT_FIELDS) {
    const template = override?.[field] ?? getDefaultAnnouncementTemplate(presetId, field);
    resolved[field] = fillAnnouncement(template, minutes);
  }
  return resolved;
}
