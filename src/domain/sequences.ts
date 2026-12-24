import { getBuiltInPreset, isBuiltInPresetId } from "./presets";
import { MINUTE_MS, startTimer } from "./timer";
import type {
  ActiveTimer,
  BuiltInPresetId,
  CustomPreset,
  SequenceRun,
  SequenceStep,
  SequenceTemplate,
  TimerKind,
  TimerPreset,
} from "./types";

export const MAX_SEQUENCE_STEPS = 8;
export const MIN_SEQUENCE_STEPS = 1;
export const MAX_USER_SEQUENCES = 20;
export const MAX_SEQUENCE_LABEL = 30;
export const MAX_STEP_LABEL = 20;
export const SEQUENCE_TRANSITION_MS = 3000;
export const SEQUENCE_ID_PREFIX = "builtin-";

let idCounter = 0;

function nextFallbackId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

export function createSequenceId(prefix: "seq" | "step" | "run" = "seq"): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
    }
  } catch {
    // Fall through to the timestamp counter.
  }
  return nextFallbackId(prefix);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidRuntimeId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= 64 &&
    /^[A-Za-z0-9._-]+$/.test(value)
  );
}

function trimLabel(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > maxLength) return null;
  return trimmed;
}

function builtInStep(
  sequenceId: string,
  presetId: BuiltInPresetId,
  index: number,
): SequenceStep {
  const preset = getBuiltInPreset(presetId);
  return {
    id: `${sequenceId}-step-${index + 1}`,
    presetId,
    label: preset.label,
    minutes: preset.minutes,
    kind: preset.kind,
  };
}

export const BUILT_IN_SEQUENCES: readonly SequenceTemplate[] = [
  {
    id: "builtin-group-present-cleanup",
    label: "모둠 → 발표 → 정리",
    builtIn: true,
    steps: [
      builtInStep("builtin-group-present-cleanup", "group5", 0),
      builtInStep("builtin-group-present-cleanup", "presentation3", 1),
      builtInStep("builtin-group-present-cleanup", "cleanup2", 2),
    ],
  },
  {
    id: "builtin-exam-cleanup",
    label: "지필 → 정리",
    builtIn: true,
    steps: [
      builtInStep("builtin-exam-cleanup", "exam20", 0),
      builtInStep("builtin-exam-cleanup", "cleanup2", 1),
    ],
  },
] as const;

export function findBuiltInSequence(id: string): SequenceTemplate | undefined {
  return BUILT_IN_SEQUENCES.find((template) => template.id === id);
}

export interface SequenceStepInput {
  label: string;
  minutes: number;
  kind: TimerKind;
}

export function createBuiltInSequenceStep(presetId: BuiltInPresetId): SequenceStep {
  const preset = getBuiltInPreset(presetId);
  return {
    id: createSequenceId("step"),
    presetId,
    label: preset.label,
    minutes: preset.minutes,
    kind: preset.kind,
  };
}

export function createCustomSequenceStep(input: SequenceStepInput): SequenceStep | null {
  const label = trimLabel(input.label, MAX_STEP_LABEL);
  if (
    !label ||
    !Number.isInteger(input.minutes) ||
    input.minutes < 1 ||
    input.minutes > 180 ||
    (input.kind !== "focus" && input.kind !== "break")
  ) {
    return null;
  }
  return {
    id: createSequenceId("step"),
    presetId: "custom",
    label,
    minutes: input.minutes,
    kind: input.kind,
  };
}

export function sanitizeSequenceStep(raw: unknown): SequenceStep | null {
  if (!isRecord(raw)) return null;
  const id = isValidRuntimeId(raw.id) ? raw.id : createSequenceId("step");

  if (isBuiltInPresetId(raw.presetId)) {
    const preset = getBuiltInPreset(raw.presetId);
    return {
      id,
      presetId: preset.id as BuiltInPresetId,
      label: preset.label,
      minutes: preset.minutes,
      kind: preset.kind,
    };
  }

  if (raw.presetId !== "custom") return null;
  const label = trimLabel(raw.label, MAX_STEP_LABEL);
  if (!label) return null;
  if (
    typeof raw.minutes !== "number" ||
    !Number.isInteger(raw.minutes) ||
    raw.minutes < 1 ||
    raw.minutes > 180
  ) {
    return null;
  }
  if (raw.kind !== "focus" && raw.kind !== "break") return null;
  return {
    id,
    presetId: "custom",
    label,
    minutes: raw.minutes,
    kind: raw.kind,
  };
}

function dedupeStepIds(steps: SequenceStep[]): void {
  const seen = new Set<string>();
  for (const step of steps) {
    if (seen.has(step.id)) step.id = createSequenceId("step");
    seen.add(step.id);
  }
}

export function sanitizeUserSequenceTemplate(raw: unknown): SequenceTemplate | null {
  if (!isRecord(raw)) return null;
  if (raw.builtIn === true) return null;

  const label = trimLabel(raw.label, MAX_SEQUENCE_LABEL);
  if (!label) return null;
  if (!Array.isArray(raw.steps)) return null;
  if (raw.steps.length < MIN_SEQUENCE_STEPS || raw.steps.length > MAX_SEQUENCE_STEPS) {
    return null;
  }

  const steps: SequenceStep[] = [];
  for (const item of raw.steps) {
    const step = sanitizeSequenceStep(item);
    if (!step) return null;
    steps.push(step);
  }
  if (steps.length === 0) return null;
  dedupeStepIds(steps);

  const id =
    isValidRuntimeId(raw.id) && !raw.id.startsWith(SEQUENCE_ID_PREFIX)
      ? raw.id
      : createSequenceId("seq");

  return { id, label, builtIn: false, steps };
}

export function sanitizeUserSequences(
  raw: unknown,
  limit: number = MAX_USER_SEQUENCES,
): SequenceTemplate[] {
  if (!Array.isArray(raw)) return [];
  const result: SequenceTemplate[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const template = sanitizeUserSequenceTemplate(item);
    if (!template) continue;
    if (seen.has(template.id)) template.id = createSequenceId("seq");
    seen.add(template.id);
    result.push(template);
    if (result.length >= limit) break;
  }
  return result;
}

export function sanitizeSequenceRun(raw: unknown): SequenceRun | null {
  if (!isRecord(raw)) return null;
  if (!Array.isArray(raw.steps)) return null;
  if (raw.steps.length < 1 || raw.steps.length > MAX_SEQUENCE_STEPS) return null;

  const steps: SequenceStep[] = [];
  for (const item of raw.steps) {
    const step = sanitizeSequenceStep(item);
    if (!step) return null;
    steps.push(step);
  }
  dedupeStepIds(steps);

  if (
    typeof raw.stepIndex !== "number" ||
    !Number.isInteger(raw.stepIndex) ||
    raw.stepIndex < 0 ||
    raw.stepIndex >= steps.length
  ) {
    return null;
  }

  const templateLabel = trimLabel(raw.templateLabel, MAX_SEQUENCE_LABEL);
  if (!templateLabel) return null;

  const templateId =
    typeof raw.templateId === "string" && raw.templateId.trim().length > 0
      ? raw.templateId.trim().slice(0, 64)
      : "custom";

  let pendingNextAt: number | null = null;
  if (raw.pendingNextAt != null) {
    if (
      typeof raw.pendingNextAt !== "number" ||
      !Number.isFinite(raw.pendingNextAt) ||
      raw.pendingNextAt <= 0
    ) {
      return null;
    }
    // Only an interstitial step (one that still has a following step) may wait.
    if (raw.stepIndex >= steps.length - 1) return null;
    pendingNextAt = raw.pendingNextAt;
  }

  const runId = isValidRuntimeId(raw.runId) ? raw.runId : createSequenceId("run");

  return {
    runId,
    templateId,
    templateLabel,
    steps,
    stepIndex: raw.stepIndex,
    pendingNextAt,
  };
}

export function getSequenceTemplate(
  id: string,
  userSequences: readonly SequenceTemplate[],
): SequenceTemplate | undefined {
  return (
    findBuiltInSequence(id) ??
    userSequences.find((template) => template.id === id)
  );
}

export function sequenceTotalMinutes(
  template: Pick<SequenceTemplate, "steps">,
): number {
  return template.steps.reduce((sum, step) => sum + step.minutes, 0);
}

export function sequenceTotalMs(template: Pick<SequenceTemplate, "steps">): number {
  return sequenceTotalMinutes(template) * MINUTE_MS;
}

export function sequenceStepsSummary(
  steps: readonly SequenceStep[],
): string {
  return steps.map((step) => step.label).join(" → ");
}

export function hasNextSequenceStep(run: SequenceRun): boolean {
  return run.stepIndex < run.steps.length - 1;
}

export function getNextSequenceStep(run: SequenceRun): SequenceStep | null {
  return hasNextSequenceStep(run) ? (run.steps[run.stepIndex + 1] ?? null) : null;
}

/** Finished step with at least one following step = 3-second interstitial. */
export function isSequenceInterstitial(timer: ActiveTimer | null): boolean {
  return Boolean(
    timer &&
      timer.status === "finished" &&
      timer.sequence &&
      hasNextSequenceStep(timer.sequence),
  );
}

export function isSequenceFinalFinish(timer: ActiveTimer | null): boolean {
  return Boolean(
    timer &&
      timer.status === "finished" &&
      timer.sequence &&
      !hasNextSequenceStep(timer.sequence),
  );
}

export function startSequenceStep(
  run: SequenceRun,
  stepIndex: number,
  now: number,
): ActiveTimer {
  const step = run.steps[stepIndex];
  if (!step) throw new Error(`Invalid sequence step index: ${stepIndex}`);

  const timer: ActiveTimer =
    step.presetId === "custom"
      ? startTimer({ minutes: step.minutes, kind: step.kind } satisfies CustomPreset, now)
      : startTimer(getBuiltInPreset(step.presetId) satisfies TimerPreset, now);

  const plannedMs = step.minutes * MINUTE_MS;
  return {
    ...timer,
    presetId: step.presetId,
    label: step.label,
    kind: step.kind,
    plannedMs,
    startedAt: now,
    endsAt: now + plannedMs,
    status: "running",
    remainingMs: null,
    finishedAt: null,
    fired: [],
    sequence: {
      ...run,
      stepIndex,
      pendingNextAt: null,
    },
  };
}

export function startSequenceWithSteps(
  templateId: string,
  templateLabel: string,
  steps: readonly SequenceStep[],
  now: number,
): ActiveTimer {
  const run: SequenceRun = {
    runId: createSequenceId("run"),
    templateId,
    templateLabel,
    steps: steps.map((step) => ({ ...step })),
    stepIndex: 0,
    pendingNextAt: null,
  };
  return startSequenceStep(run, 0, now);
}

export function startSequence(
  template: SequenceTemplate,
  now: number,
): ActiveTimer {
  return startSequenceWithSteps(
    template.id,
    template.label,
    template.steps,
    now,
  );
}
