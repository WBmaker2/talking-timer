import { describe, expect, it } from "vitest";
import { getBuiltInPreset } from "../../src/domain/presets";
import {
  BUILT_IN_SEQUENCES,
  MAX_SEQUENCE_LABEL,
  MAX_USER_SEQUENCES,
  SEQUENCE_TRANSITION_MS,
  createBuiltInSequenceStep,
  createCustomSequenceStep,
  findBuiltInSequence,
  getNextSequenceStep,
  isSequenceInterstitial,
  isSequenceFinalFinish,
  sanitizeSequenceRun,
  sanitizeSequenceStep,
  sanitizeUserSequenceTemplate,
  sanitizeUserSequences,
  sequenceStepsSummary,
  sequenceTotalMinutes,
  sequenceTotalMs,
  startSequence,
  startSequenceStep,
  startSequenceWithSteps,
} from "../../src/domain/sequences";
import type { SequenceRun, SequenceTemplate } from "../../src/domain/types";
import { sanitizeActive } from "../../src/storage/local";

const T0 = 1_700_000_000_000;
const MIN = 60_000;

const userTemplate: SequenceTemplate = {
  id: "seq-custom-1",
  label: "내 수업 리듬",
  builtIn: false,
  steps: [
    {
      id: "step-1",
      presetId: "group5",
      label: "모둠 5분",
      minutes: 5,
      kind: "focus",
    },
    {
      id: "step-2",
      presetId: "custom",
      label: "답안 확인",
      minutes: 3,
      kind: "focus",
    },
  ],
};

describe("built-in sequences", () => {
  it("defines the two classroom rhythms from the plan", () => {
    expect(BUILT_IN_SEQUENCES.map((item) => item.id)).toEqual([
      "builtin-group-present-cleanup",
      "builtin-exam-cleanup",
    ]);
    const first = findBuiltInSequence("builtin-group-present-cleanup");
    expect(first?.label).toBe("모둠 → 발표 → 정리");
    expect(first?.steps.map((step) => step.presetId)).toEqual([
      "group5",
      "presentation3",
      "cleanup2",
    ]);
    expect(sequenceStepsSummary(first?.steps ?? [])).toBe(
      "모둠 5분 → 발표 3분 → 정리 2분",
    );
    expect(sequenceTotalMinutes(first!)).toBe(10);
    expect(sequenceTotalMs(first!)).toBe(10 * MIN);
    expect(SEQUENCE_TRANSITION_MS).toBe(3000);

    const second = findBuiltInSequence("builtin-exam-cleanup");
    expect(second?.steps.map((step) => step.label)).toEqual([
      "지필 20분",
      "정리 2분",
    ]);
  });

  it("normalizes built-in steps from the preset definition", () => {
    const step = sanitizeSequenceStep({
      id: "step-x",
      presetId: "exam20",
      label: "엉뚱한 이름",
      minutes: 1,
      kind: "break",
    });
    expect(step).toEqual({
      id: "step-x",
      presetId: "exam20",
      label: "지필 20분",
      minutes: 20,
      kind: "focus",
    });
    const created = createBuiltInSequenceStep("break10");
    expect(created).toMatchObject({ presetId: "break10", label: "쉬는 시간 10분", minutes: 10, kind: "break" });
    expect(created.id).toMatch(/^step-/);
  });

  it("validates custom steps", () => {
    expect(
      createCustomSequenceStep({ label: " 답안 확인 ", minutes: 3, kind: "focus" }),
    ).toMatchObject({ presetId: "custom", label: "답안 확인", minutes: 3, kind: "focus" });
    expect(createCustomSequenceStep({ label: "", minutes: 3, kind: "focus" })).toBeNull();
    expect(
      createCustomSequenceStep({ label: "가".repeat(21), minutes: 3, kind: "focus" }),
    ).toBeNull();
    expect(createCustomSequenceStep({ label: "확인", minutes: 0, kind: "focus" })).toBeNull();
    expect(createCustomSequenceStep({ label: "확인", minutes: 181, kind: "focus" })).toBeNull();
    expect(createCustomSequenceStep({ label: "확인", minutes: 1.5, kind: "focus" })).toBeNull();
    expect(
      createCustomSequenceStep({ label: "확인", minutes: 3, kind: "rest" as never }),
    ).toBeNull();

    expect(
      sanitizeSequenceStep({ presetId: "custom", label: "정리", minutes: 2, kind: "break" }),
    ).toMatchObject({ presetId: "custom", label: "정리", minutes: 2, kind: "break" });
    expect(sanitizeSequenceStep({ presetId: "unknown" })).toBeNull();
    expect(sanitizeSequenceStep("nope")).toBeNull();
  });
});

describe("user sequence validation", () => {
  it("accepts a valid user template and keeps its id", () => {
    const sanitized = sanitizeUserSequenceTemplate(userTemplate);
    expect(sanitized).toEqual(userTemplate);
  });

  it("rejects built-in templates, bad labels, empty/too long step lists", () => {
    expect(
      sanitizeUserSequenceTemplate({ ...userTemplate, builtIn: true }),
    ).toBeNull();
    expect(sanitizeUserSequenceTemplate({ ...userTemplate, label: "   " })).toBeNull();
    expect(
      sanitizeUserSequenceTemplate({ ...userTemplate, label: "가".repeat(MAX_SEQUENCE_LABEL + 1) }),
    ).toBeNull();
    expect(sanitizeUserSequenceTemplate({ ...userTemplate, steps: [] })).toBeNull();
    const nineSteps = Array.from({ length: 9 }, (_, index) => ({
      id: `step-${index}`,
      presetId: "presentation3",
    }));
    expect(sanitizeUserSequenceTemplate({ ...userTemplate, steps: nineSteps })).toBeNull();
    expect(
      sanitizeUserSequenceTemplate({
        ...userTemplate,
        steps: [userTemplate.steps[0], { presetId: "custom", label: "", minutes: 1, kind: "focus" }],
      }),
    ).toBeNull();
  });

  it("replaces builtin-prefixed or invalid ids and de-duplicates step ids", () => {
    const sanitized = sanitizeUserSequenceTemplate({
      id: "builtin-hijack",
      label: "복사",
      builtIn: false,
      steps: [
        { id: "same", presetId: "presentation3" },
        { id: "same", presetId: "cleanup2" },
      ],
    });
    expect(sanitized?.id).toMatch(/^seq-/);
    expect(sanitized?.steps[0]?.id).toBe("same");
    expect(sanitized?.steps[1]?.id).not.toBe("same");
  });

  it("filters invalid templates, removes duplicate ids, and caps at 20", () => {
    const many = Array.from({ length: 25 }, (_, index) => ({
      id: `seq-${index}`,
      label: `리듬 ${index}`,
      builtIn: false,
      steps: [{ id: `s-${index}`, presetId: "presentation3" }],
    }));
    const sanitized = sanitizeUserSequences(many);
    expect(sanitized).toHaveLength(MAX_USER_SEQUENCES);
    expect(sanitizeUserSequences("nope")).toEqual([]);

    const dupes = sanitizeUserSequences([userTemplate, { ...userTemplate }]);
    expect(dupes).toHaveLength(2);
    expect(dupes[0]?.id).toBe(userTemplate.id);
    expect(dupes[1]?.id).not.toBe(userTemplate.id);
    // unlimited mode is used by import validation before the 20-item merge check
    expect(sanitizeUserSequences(many, Number.MAX_SAFE_INTEGER)).toHaveLength(25);
  });
});

describe("sequence runs and starting steps", () => {
  it("starts a sequence at step 0 with a running timer and snapshot", () => {
    const timer = startSequence(userTemplate, T0);
    expect(timer).toMatchObject({
      presetId: "group5",
      label: "모둠 5분",
      kind: "focus",
      status: "running",
      plannedMs: 5 * MIN,
      startedAt: T0,
      endsAt: T0 + 5 * MIN,
      remainingMs: null,
      finishedAt: null,
      fired: [],
    });
    expect(timer.sequence).toMatchObject({
      templateId: "seq-custom-1",
      templateLabel: "내 수업 리듬",
      stepIndex: 0,
      pendingNextAt: null,
    });
    expect(timer.sequence?.steps).toHaveLength(2);
    expect(timer.sequence?.steps).not.toBe(userTemplate.steps);
    // snapshot is isolated from later edits of the source template
    userTemplate.steps[0]!.label = "바뀜";
    expect(timer.sequence?.steps[0]?.label).toBe("모둠 5분");
    userTemplate.steps[0]!.label = "모둠 5분";
  });

  it("starts custom steps with their own label and planned time", () => {
    const run: SequenceRun = {
      runId: "run-1",
      templateId: "seq-custom-1",
      templateLabel: "내 수업 리듬",
      steps: userTemplate.steps,
      stepIndex: 0,
      pendingNextAt: null,
    };
    const timer = startSequenceStep(run, 1, T0 + 1000);
    expect(timer).toMatchObject({
      presetId: "custom",
      label: "답안 확인",
      kind: "focus",
      status: "running",
      plannedMs: 3 * MIN,
      endsAt: T0 + 1000 + 3 * MIN,
      fired: [],
    });
    expect(timer.sequence?.stepIndex).toBe(1);
    expect(timer.sequence?.pendingNextAt).toBeNull();
  });

  it("restarts from a snapshot with a fresh runId", () => {
    const first = startSequence(userTemplate, T0);
    const second = startSequenceWithSteps(
      first.sequence!.templateId,
      first.sequence!.templateLabel,
      first.sequence!.steps,
      T0 + 5000,
    );
    expect(second.sequence?.runId).not.toBe(first.sequence?.runId);
    expect(second.sequence?.stepIndex).toBe(0);
    expect(second.sequence?.templateLabel).toBe("내 수업 리듬");
    expect(second.endsAt).toBe(T0 + 5000 + 5 * MIN);
  });

  it("identifies interstitial and final finishes and next steps", () => {
    const running = startSequence(userTemplate, T0);
    expect(isSequenceInterstitial(running)).toBe(false);
    const run = running.sequence!;
    const interstitial: typeof running = {
      ...running,
      status: "finished",
      endsAt: null,
      finishedAt: T0 + 5 * MIN,
      sequence: { ...run, pendingNextAt: T0 + 5 * MIN + 3000 },
    };
    expect(isSequenceInterstitial(interstitial)).toBe(true);
    expect(isSequenceFinalFinish(interstitial)).toBe(false);
    expect(getNextSequenceStep(run)?.label).toBe("답안 확인");

    const finalTimer = startSequenceStep(run, 1, T0 + 5000);
    const finalFinished: typeof running = {
      ...finalTimer,
      status: "finished",
      endsAt: null,
      finishedAt: T0 + 9999,
      sequence: { ...finalTimer.sequence!, pendingNextAt: null },
    };
    expect(isSequenceInterstitial(finalFinished)).toBe(false);
    expect(isSequenceFinalFinish(finalFinished)).toBe(true);
    expect(getNextSequenceStep(finalTimer.sequence!)).toBeNull();
    expect(isSequenceFinalFinish(running)).toBe(false);
  });
});

describe("sanitizeSequenceRun and active timer validation", () => {
  const baseRun = startSequence(userTemplate, T0).sequence!;

  it("accepts a valid run and enforces interstitial rules", () => {
    expect(sanitizeSequenceRun(baseRun)).toEqual(baseRun);
    const interstitial = { ...baseRun, pendingNextAt: T0 + 8000 };
    // stepIndex 0 of 2 may wait for the next step
    expect(sanitizeSequenceRun(interstitial)?.pendingNextAt).toBe(T0 + 8000);
    // the last step must never wait for a next step
    expect(
      sanitizeSequenceRun({ ...baseRun, stepIndex: 1, pendingNextAt: T0 + 8000 }),
    ).toBeNull();
    expect(sanitizeSequenceRun({ ...baseRun, stepIndex: 2 })).toBeNull();
    expect(sanitizeSequenceRun({ ...baseRun, stepIndex: -1 })).toBeNull();
    expect(sanitizeSequenceRun({ ...baseRun, steps: [] })).toBeNull();
    expect(sanitizeSequenceRun({ ...baseRun, pendingNextAt: -5 })).toBeNull();
    expect(sanitizeSequenceRun({ ...baseRun, pendingNextAt: "soon" })).toBeNull();
    expect(sanitizeSequenceRun({ ...baseRun, templateLabel: "" })).toBeNull();
    expect(sanitizeSequenceRun(null)).toBeNull();
  });

  it("validates ActiveTimer fields against the current sequence step", () => {
    const active = startSequence(userTemplate, T0);
    expect(sanitizeActive(active)).toEqual(active);

    expect(sanitizeActive({ ...active, label: "다른 이름" })).toBeNull();
    expect(sanitizeActive({ ...active, presetId: "exam20" })).toBeNull();
    expect(sanitizeActive({ ...active, kind: "break" })).toBeNull();
    expect(sanitizeActive({ ...active, plannedMs: 4 * MIN })).toBeNull();
    // +1 minute extension keeps a valid active timer (plannedMs > step base)
    expect(sanitizeActive({ ...active, plannedMs: 6 * MIN })?.plannedMs).toBe(6 * MIN);

    const interstitial = {
      ...active,
      status: "finished",
      endsAt: null,
      finishedAt: T0 + 5 * MIN,
      fired: ["start", "min1", "finish"],
      sequence: { ...active.sequence!, pendingNextAt: T0 + 5 * MIN + 3000 },
    };
    expect(sanitizeActive(interstitial)).toEqual(interstitial);
    // pendingNextAt is only allowed on finished timers
    expect(sanitizeActive({ ...active, sequence: interstitial.sequence })).toBeNull();
    // broken sequence context invalidates the whole active timer
    expect(sanitizeActive({ ...active, sequence: { nope: true } })).toBeNull();
  });
});

describe("presets used by sequence steps", () => {
  it("matches built-in preset durations", () => {
    for (const step of userTemplate.steps) {
      if (step.presetId !== "custom") {
        expect(step.minutes).toBe(getBuiltInPreset(step.presetId).minutes);
      }
    }
  });
});
