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

export type AnnouncementField = "start" | "finish";

export interface AnnouncementOverride {
  start?: string;
  finish?: string;
}

export type AnnouncementOverrides = Partial<
  Record<BuiltInPresetId, AnnouncementOverride>
>;

export interface Settings {
  voiceEnabled: boolean;
  voiceRate: VoiceRate;
  /** null = automatic: locally installed Korean voice first. */
  preferredVoiceURI: string | null;
  announce5: boolean;
  announce1: boolean;
  announce10: boolean;
  chimeEnabled: boolean;
  chimePattern: ChimePattern;
  focusSound: FocusSound;
  /** 0~100 */
  focusVolume: number;
  theme: Theme;
  reducedMotion: boolean;
  /** Quiet exam mode: blocks every timer sound while keeping captions. */
  examMode: boolean;
  fullscreenOnStart: boolean;
  /** 0 = off, otherwise seconds after the final finish before returning home. */
  autoReturnSeconds: AutoReturnSeconds;
  wakeLock: boolean;
  /** 1~180, default 25 */
  customMinutes: number;
}

export interface RecentPreset {
  presetId: PresetId;
  minutes: number;
  usedAt: number;
}

export interface SequenceStep {
  id: string;
  presetId: BuiltInPresetId | "custom";
  label: string;
  /** 1~180 */
  minutes: number;
  kind: TimerKind;
}

export interface SequenceTemplate {
  id: string;
  label: string;
  builtIn: boolean;
  steps: SequenceStep[];
}

export interface SequenceRun {
  runId: string;
  templateId: string;
  templateLabel: string;
  /** Snapshot taken when the run starts, so editing templates never changes a live run. */
  steps: SequenceStep[];
  stepIndex: number;
  /** Epoch ms for the automatic next step while an interstitial step is finished. */
  pendingNextAt: number | null;
}

export interface ActiveTimer {
  presetId: PresetId;
  label: string;
  kind: TimerKind;
  status: ActiveTimerStatus;
  /** Total time including any +1 minute extensions. */
  plannedMs: number;
  startedAt: number;
  /** Set only while running. */
  endsAt: number | null;
  /** Set only while paused. */
  remainingMs: number | null;
  /** Set only when finished. */
  finishedAt: number | null;
  fired: Milestone[];
  /** Present only when this timer is a step of a classroom rhythm sequence. */
  sequence?: SequenceRun | null;
}
