import { getBuiltInPreset, isBuiltInPresetId } from "./presets";
import { MAX_PLANNED_MS, MINUTE_MS, remainingMs, startTimer } from "./timer";
import type {
  ActiveTimer,
  BuiltInPresetId,
  CustomPreset,
  SequenceRun,
  SequenceStep,
  SequenceTemplate,
  StepRecord,
  TimerKind,
  TimerPreset,
} from "./types";

export const MAX_SEQUENCE_STEPS = 8;
export const MIN_SEQUENCE_STEPS = 1;
export const MAX_USER_SEQUENCES = 20;
export const MAX_SEQUENCE_LABEL = 30;
export const MAX_STEP_LABEL = 20;
export const MAX_SEQUENCE_REPEAT = 12;
export const MAX_COMPLETED_STEPS = 128;
export const SEQUENCE_TRANSITION_MS = 3000;
export const SEQUENCE_ID_PREFIX = "builtin-";

const MAX_RECORD_MS = 24 * 60 * 60 * 1000;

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

/** Repeat count with the default (1) normalised. */
export function stepRepeat(step: Pick<SequenceStep, "repeat">): number {
  const value = step.repeat;
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_SEQUENCE_REPEAT
    ? value
    : 1;
}

function normalizeRepeat(raw: unknown): number | undefined {
  if (
    typeof raw === "number" &&
    Number.isInteger(raw) &&
    raw >= 2 &&
    raw <= MAX_SEQUENCE_REPEAT
  ) {
    return raw;
  }
  return undefined;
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

export function createBuiltInSequenceStep(
  presetId: BuiltInPresetId,
  repeat: number = 1,
): SequenceStep {
  const preset = getBuiltInPreset(presetId);
  const normalized = normalizeRepeat(repeat);
  return {
    id: createSequenceId("step"),
    presetId,
    label: preset.label,
    minutes: preset.minutes,
    kind: preset.kind,
    ...(normalized ? { repeat: normalized } : {}),
  };
}

export function createCustomSequenceStep(
  input: SequenceStepInput,
  repeat: number = 1,
): SequenceStep | null {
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
  const normalized = normalizeRepeat(repeat);
  return {
    id: createSequenceId("step"),
    presetId: "custom",
    label,
    minutes: input.minutes,
    kind: input.kind,
    ...(normalized ? { repeat: normalized } : {}),
  };
}

export function sanitizeSequenceStep(raw: unknown): SequenceStep | null {
  if (!isRecord(raw)) return null;
  const id = isValidRuntimeId(raw.id) ? raw.id : createSequenceId("step");
  const repeat = normalizeRepeat(raw.repeat);

  if (isBuiltInPresetId(raw.presetId)) {
    const preset = getBuiltInPreset(raw.presetId);
    return {
      id,
      presetId: preset.id as BuiltInPresetId,
      label: preset.label,
      minutes: preset.minutes,
      kind: preset.kind,
      ...(repeat ? { repeat } : {}),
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
    ...(repeat ? { repeat } : {}),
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

function sanitizeStepRecord(
  raw: unknown,
  steps: readonly SequenceStep[],
): StepRecord | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.stepIndex !== "number" ||
    !Number.isInteger(raw.stepIndex) ||
    raw.stepIndex < 0 ||
    raw.stepIndex >= steps.length
  ) {
    return null;
  }
  if (
    typeof raw.repeatIndex !== "number" ||
    !Number.isInteger(raw.repeatIndex) ||
    raw.repeatIndex < 0 ||
    raw.repeatIndex >= MAX_SEQUENCE_REPEAT
  ) {
    return null;
  }
  const label = trimLabel(raw.label, MAX_SEQUENCE_LABEL);
  if (!label) return null;
  const isBoundedNumber = (value: unknown, min: number, max: number): value is number =>
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max;
  if (!isBoundedNumber(raw.plannedMs, MINUTE_MS, MAX_PLANNED_MS)) return null;
  if (!isBoundedNumber(raw.actualMs, 0, MAX_RECORD_MS)) return null;
  if (!isBoundedNumber(raw.extendedMs, 0, MAX_RECORD_MS)) return null;
  if (!isBoundedNumber(raw.reducedMs, 0, MAX_RECORD_MS)) return null;
  if (typeof raw.skipped !== "boolean") return null;
  return {
    stepIndex: raw.stepIndex,
    repeatIndex: raw.repeatIndex,
    label,
    plannedMs: raw.plannedMs,
    actualMs: raw.actualMs,
    extendedMs: raw.extendedMs,
    reducedMs: raw.reducedMs,
    skipped: raw.skipped,
  };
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

  const currentStep = steps[raw.stepIndex] as SequenceStep;
  let repeatIndex = 0;
  if (raw.repeatIndex != null) {
    if (
      typeof raw.repeatIndex !== "number" ||
      !Number.isInteger(raw.repeatIndex) ||
      raw.repeatIndex < 0 ||
      raw.repeatIndex >= stepRepeat(currentStep)
    ) {
      return null;
    }
    repeatIndex = raw.repeatIndex;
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
    // Only an occurrence that still has a following occurrence may wait.
    const probe: SequenceRun = {
      runId: "probe",
      templateId,
      templateLabel,
      steps,
      stepIndex: raw.stepIndex,
      ...(repeatIndex > 0 ? { repeatIndex } : {}),
      pendingNextAt: null,
    };
    if (!hasNextSequenceStep(probe)) return null;
    pendingNextAt = raw.pendingNextAt;
  }

  const runId = isValidRuntimeId(raw.runId) ? raw.runId : createSequenceId("run");

  const completedSteps: StepRecord[] = [];
  if (Array.isArray(raw.completedSteps)) {
    for (const item of raw.completedSteps) {
      const record = sanitizeStepRecord(item, steps);
      if (record) completedSteps.push(record);
      if (completedSteps.length >= MAX_COMPLETED_STEPS) break;
    }
  }

  return {
    runId,
    templateId,
    templateLabel,
    steps,
    stepIndex: raw.stepIndex,
    ...(repeatIndex > 0 ? { repeatIndex } : {}),
    pendingNextAt,
    ...(completedSteps.length > 0 ? { completedSteps } : {}),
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
  return template.steps.reduce(
    (sum, step) => sum + step.minutes * stepRepeat(step),
    0,
  );
}

export function sequenceTotalMs(template: Pick<SequenceTemplate, "steps">): number {
  return sequenceTotalMinutes(template) * MINUTE_MS;
}

export function sequenceStepsSummary(
  steps: readonly SequenceStep[],
): string {
  return steps
    .map((step) => {
      const repeat = stepRepeat(step);
      return repeat > 1 ? `${step.label} ×${repeat}` : step.label;
    })
    .join(" → ");
}

export interface SequenceOccurrence {
  stepIndex: number;
  repeatIndex: number;
}

/** Next occurrence after the current one (same step repeats, then next step). */
export function getNextOccurrence(run: SequenceRun): SequenceOccurrence | null {
  const step = run.steps[run.stepIndex];
  if (!step) return null;
  const repeatIndex = run.repeatIndex ?? 0;
  if (repeatIndex + 1 < stepRepeat(step)) {
    return { stepIndex: run.stepIndex, repeatIndex: repeatIndex + 1 };
  }
  if (run.stepIndex + 1 < run.steps.length) {
    return { stepIndex: run.stepIndex + 1, repeatIndex: 0 };
  }
  return null;
}

/** Previous occurrence: earlier repeat of this step, otherwise the prior step's last repeat. */
export function getPreviousOccurrence(run: SequenceRun): SequenceOccurrence | null {
  const repeatIndex = run.repeatIndex ?? 0;
  if (repeatIndex > 0) {
    return { stepIndex: run.stepIndex, repeatIndex: repeatIndex - 1 };
  }
  if (run.stepIndex > 0) {
    const previousStep = run.steps[run.stepIndex - 1];
    if (!previousStep) return null;
    return {
      stepIndex: run.stepIndex - 1,
      repeatIndex: stepRepeat(previousStep) - 1,
    };
  }
  return null;
}

/** Zero-based position of an occurrence among all step repeats. */
export function occurrenceOrdinal(
  run: Pick<SequenceRun, "steps" | "stepIndex" | "repeatIndex">,
  repeatIndex: number = run.repeatIndex ?? 0,
): number {
  let ordinal = repeatIndex;
  for (let i = 0; i < run.stepIndex; i += 1) {
    const step = run.steps[i];
    if (step) ordinal += stepRepeat(step);
  }
  return ordinal;
}

export function hasNextSequenceStep(run: SequenceRun): boolean {
  return getNextOccurrence(run) !== null;
}

export function getNextSequenceStep(run: SequenceRun): SequenceStep | null {
  const next = getNextOccurrence(run);
  return next ? (run.steps[next.stepIndex] ?? null) : null;
}

/** Finished step with at least one following occurrence = 3-second interstitial. */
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
  repeatIndex: number = 0,
): ActiveTimer {
  const step = run.steps[stepIndex];
  if (!step) throw new Error(`Invalid sequence step index: ${stepIndex}`);
  if (
    !Number.isInteger(repeatIndex) ||
    repeatIndex < 0 ||
    repeatIndex >= stepRepeat(step)
  ) {
    throw new Error(`Invalid sequence repeat index: ${repeatIndex}`);
  }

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
      runId: run.runId,
      templateId: run.templateId,
      templateLabel: run.templateLabel,
      steps: run.steps,
      stepIndex,
      ...(repeatIndex > 0 ? { repeatIndex } : {}),
      pendingNextAt: null,
      ...(run.completedSteps && run.completedSteps.length > 0
        ? { completedSteps: [...run.completedSteps] }
        : {}),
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

/**
 * Total time left in the whole rhythm: current remaining (or interstitial
 * countdown) plus every following repeat/step. Returns 0 for a final finish.
 */
export function sequenceRemainingMs(timer: ActiveTimer, now: number): number {
  const run = timer.sequence;
  if (!run) return remainingMs(timer, now);
  const current = run.steps[run.stepIndex];
  if (!current) return 0;

  let total = 0;
  if (timer.status === "running") {
    total += remainingMs(timer, now);
  } else if (timer.status === "paused") {
    total += Math.max(0, timer.remainingMs ?? 0);
  } else if (isSequenceInterstitial(timer) && run.pendingNextAt != null) {
    total += Math.max(0, run.pendingNextAt - now);
  }

  const continues =
    timer.status === "running" ||
    timer.status === "paused" ||
    isSequenceInterstitial(timer);
  if (!continues) return total;

  const repeatIndex = run.repeatIndex ?? 0;
  total += (stepRepeat(current) - 1 - repeatIndex) * current.minutes * MINUTE_MS;
  for (let i = run.stepIndex + 1; i < run.steps.length; i += 1) {
    const step = run.steps[i];
    if (step) total += step.minutes * stepRepeat(step) * MINUTE_MS;
  }
  return total;
}

/** Record for the occurrence that is finishing (or being skipped). */
export function buildStepRecord(
  timer: ActiveTimer,
  at: number,
  skipped: boolean,
): StepRecord | null {
  const run = timer.sequence;
  if (!run) return null;
  const actualMs = Math.min(
    MAX_RECORD_MS,
    Math.max(0, Math.round(at - timer.startedAt)),
  );
  return {
    stepIndex: run.stepIndex,
    repeatIndex: run.repeatIndex ?? 0,
    label: timer.label,
    plannedMs: timer.plannedMs,
    actualMs,
    extendedMs: Math.max(0, Math.round(timer.stats?.extendedMs ?? 0)),
    reducedMs: Math.max(0, Math.round(timer.stats?.reducedMs ?? 0)),
    skipped,
  };
}

export function appendStepRecord(run: SequenceRun, record: StepRecord): SequenceRun {
  const completed = [...(run.completedSteps ?? []), record].slice(-MAX_COMPLETED_STEPS);
  return { ...run, completedSteps: completed };
}

/** Drops records from the given occurrence ordinal onward (previous-step navigation). */
export function truncateCompletedSteps(
  run: SequenceRun,
  keepCount: number,
): SequenceRun {
  const safeCount = Math.max(0, Math.floor(keepCount));
  const next: SequenceRun = { ...run };
  if (safeCount === 0) {
    delete next.completedSteps;
  } else if (run.completedSteps && run.completedSteps.length > 0) {
    next.completedSteps = run.completedSteps.slice(0, safeCount);
  }
  return next;
}

export interface RunSummary {
  completedCount: number;
  skippedCount: number;
  totalActualMs: number;
  totalPlannedMs: number;
  extendedMs: number;
}

export function summarizeRun(run: SequenceRun): RunSummary {
  const records = run.completedSteps ?? [];
  let skippedCount = 0;
  let totalActualMs = 0;
  let totalPlannedMs = 0;
  let extendedMs = 0;
  for (const record of records) {
    if (record.skipped) skippedCount += 1;
    totalActualMs += record.actualMs;
    totalPlannedMs += record.plannedMs;
    extendedMs += record.extendedMs;
  }
  return {
    completedCount: records.length,
    skippedCount,
    totalActualMs,
    totalPlannedMs,
    extendedMs,
  };
}

/** Moves the item at `from` to the `to` index; returns a new array or null. */
export function moveStepTo<T>(
  items: readonly T[],
  from: number,
  to: number,
): T[] | null {
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    to < 0 ||
    from >= items.length ||
    to >= items.length ||
    from === to
  ) {
    return null;
  }
  const next = items.slice();
  const [moved] = next.splice(from, 1);
  if (moved === undefined) return null;
  next.splice(to, 0, moved);
  return next;
}
