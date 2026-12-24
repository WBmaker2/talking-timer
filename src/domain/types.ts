export type Milestone = "start" | "min5" | "min1" | "sec10" | "finish";

export type PresetId =
  | "presentation3"
  | "group5"
  | "exam20"
  | "break10"
  | "cleanup2"
  | "custom";

export type BuiltInPresetId = Exclude<PresetId, "custom">;

export type TimerKind = "focus" | "break";

export type TimerStatus = "idle" | "running" | "paused" | "finished";

export type ActiveTimerStatus = Exclude<TimerStatus, "idle">;

export type FocusSound = "none" | "white" | "pink" | "brown" | "rain";

export type VoiceRate = 0.8 | 0.9 | 1.0 | 1.1 | 1.2;

export type Theme = "light" | "dark" | "contrast" | "chalkboard";

export type ChimePattern = "double" | "triple";

export type AutoReturnSeconds = 0 | 10 | 30;

export type DisplaySize = "normal" | "large";

export type SequenceTransitionSeconds = 0 | 3 | 5 | 10;

export interface PresetAnnouncements {
  /** `{분}` is replaced with numberToKorean(minutes). */
  start: string;
  min5?: string;
  min1?: string;
  sec10?: string;
  finish: string;
}

export interface TimerPreset {
  id: PresetId;
  label: string;
  /** 1~180 */
  minutes: number;
  kind: TimerKind;
  /** Short, real use-case label shown on the home tile. */
  purpose?: string;
  announcements: PresetAnnouncements;
}

export interface CustomPreset {
  minutes: number;
  kind: TimerKind;
}

/** Every milestone sentence can be overridden, including custom timers. */
export type AnnouncementField = Milestone;

export type AnnouncementOverride = Partial<Record<AnnouncementField, string>>;

export type AnnouncementOverrides = Partial<Record<PresetId, AnnouncementOverride>>;

export interface ExtraMilestone {
  id: string;
  /** Seconds before the end (5~3600). */
  secondsBeforeEnd: number;
  /** 1~60 characters, `{분}` is supported. */
  text: string;
}

export interface UserPreset {
  id: string;
  /** 1~20 characters. */
  label: string;
  /** 1~180 */
  minutes: number;
  kind: TimerKind;
}

export interface Settings {
  voiceEnabled: boolean;
  voiceRate: VoiceRate;
  /** null = automatic: locally installed Korean voice first. */
  preferredVoiceURI: string | null;
  /** 0~100 */
  speechVolume: number;
  announce5: boolean;
  announce1: boolean;
  announce10: boolean;
  chimeEnabled: boolean;
  chimePattern: ChimePattern;
  /** 0~100 */
  chimeVolume: number;
  focusSound: FocusSound;
  /** 0~100 */
  focusVolume: number;
  theme: Theme;
  /** When true, a dark system preference switches between light and dark. */
  followSystemTheme: boolean;
  displaySize: DisplaySize;
  reducedMotion: boolean;
  /** Quiet exam mode: blocks every timer sound while keeping captions. */
  examMode: boolean;
  fullscreenOnStart: boolean;
  /** 0 = off, otherwise seconds after the final finish before returning home. */
  autoReturnSeconds: AutoReturnSeconds;
  /** 0 = manual advance, otherwise seconds to wait between rhythm steps. */
  sequenceTransitionSeconds: SequenceTransitionSeconds;
  /** Show a browser notification when a hidden tab finishes. */
  notifyOnFinish: boolean;
  wakeLock: boolean;
  /** 1~180, default 25 */
  customMinutes: number;
}

export interface RecentPreset {
  presetId: PresetId;
  minutes: number;
  usedAt: number;
  /** Set when the entry came from a user-defined preset. */
  userPresetId?: string;
  /** Display label for user-preset entries. */
  label?: string;
}

export interface SequenceStep {
  id: string;
  presetId: BuiltInPresetId | "custom";
  label: string;
  /** 1~180 */
  minutes: number;
  kind: TimerKind;
  /** Repeat count (1~12). Omitted when 1. */
  repeat?: number;
}

export interface SequenceTemplate {
  id: string;
  label: string;
  builtIn: boolean;
  steps: SequenceStep[];
}

/** Per-occurrence record kept for the completion summary. */
export interface StepRecord {
  stepIndex: number;
  repeatIndex: number;
  label: string;
  plannedMs: number;
  actualMs: number;
  extendedMs: number;
  reducedMs: number;
  skipped: boolean;
}

export interface SequenceRun {
  runId: string;
  templateId: string;
  templateLabel: string;
  /** Snapshot taken when the run starts, so editing templates never changes a live run. */
  steps: SequenceStep[];
  stepIndex: number;
  /** 0-based repeat index within the current step. Omitted when 0. */
  repeatIndex?: number;
  /** Epoch ms for the automatic next step while an interstitial step is finished. */
  pendingNextAt: number | null;
  /** Records of finished/skipped occurrences in order. Omitted when empty. */
  completedSteps?: StepRecord[];
}

export interface StepStats {
  extendedMs: number;
  reducedMs: number;
}

export interface ActiveTimer {
  presetId: PresetId;
  label: string;
  kind: TimerKind;
  status: ActiveTimerStatus;
  /** Total time including any minute extensions. */
  plannedMs: number;
  startedAt: number;
  /** Set only while running. */
  endsAt: number | null;
  /** Set only while paused. */
  remainingMs: number | null;
  /** Set only when finished. */
  finishedAt: number | null;
  fired: string[];
  /** Present only when this timer is a step of a classroom rhythm sequence. */
  sequence?: SequenceRun | null;
  /** Tab id of the tab that owns audio and state mutations (multi-tab sync). */
  owner?: string;
  /** User preset id when a custom timer was started from a saved preset. */
  userPresetId?: string;
  /** Positive/negative minute adjustments applied to this occurrence. */
  stats?: StepStats;
}
