import { describe, expect, it } from "vitest";
import {
  chimeGainFor,
  focusGainFor,
  focusGainWithDuck,
} from "../../src/audio/engine";
import { estimateSpeechMs } from "../../src/audio/speech";
import {
  MAX_EXTRA_MILESTONES,
  defaultMilestoneText,
  formatMilestoneOffset,
  isExtraFiredId,
  milestoneFiredId,
  sanitizeExtraMilestones,
} from "../../src/domain/milestones";
import { getBuiltInPreset } from "../../src/domain/presets";
import {
  appendStepRecord,
  buildStepRecord,
  createBuiltInSequenceStep,
  getNextOccurrence,
  getPreviousOccurrence,
  moveStepTo,
  occurrenceOrdinal,
  sanitizeSequenceRun,
  sanitizeSequenceStep,
  sequenceRemainingMs,
  sequenceStepsSummary,
  sequenceTotalMinutes,
  startSequenceWithSteps,
  startSequenceStep,
  stepRepeat,
  summarizeRun,
  truncateCompletedSteps,
} from "../../src/domain/sequences";
import {
  addMinutes,
  dueAnnouncements,
  extendAfterFinish,
  pauseTimer,
  remainingMs,
  startTimer,
  subtractMinute,
} from "../../src/domain/timer";
import {
  MAX_USER_PRESETS,
  sanitizeUserPreset,
  sanitizeUserPresets,
} from "../../src/domain/user-presets";
import type {
  ActiveTimer,
  ExtraMilestone,
  SequenceTemplate,
  Settings,
  UserPreset,
} from "../../src/domain/types";
import {
  DEFAULT_SETTINGS,
  recentLabel,
  recentTimerLabel,
  sanitizeActive,
  sanitizeRecent,
} from "../../src/storage/local";

const T0 = 1_700_000_000_000;
const MIN = 60_000;
const SEC = 1_000;

function settings(overrides: Partial<Settings> = {}): Settings {
  return { ...DEFAULT_SETTINGS, ...overrides };
}

const MINUTE3_EXTRA: ExtraMilestone = {
  id: "ms-3min",
  secondsBeforeEnd: 180,
  text: "3분 남았습니다. 마무리하세요.",
};
const HALF_MINUTE_EXTRA: ExtraMilestone = {
  id: "ms-30s",
  secondsBeforeEnd: 30,
  text: "30초 남았습니다.",
};

describe("extra milestones domain", () => {
  it("sanitizes milestones and formats readable offsets", () => {
    expect(
      sanitizeExtraMilestones([
        { id: "ms-a", secondsBeforeEnd: 180, text: "  3분 남았습니다.  " },
        { id: "ms-b", secondsBeforeEnd: 30, text: "30초 남았습니다." },
        { id: "ms-a", secondsBeforeEnd: 90, text: "중복 id" },
        { secondsBeforeEnd: 4, text: "too early" },
        { secondsBeforeEnd: 3601, text: "too late" },
        { secondsBeforeEnd: 60, text: "   " },
        { secondsBeforeEnd: 60, text: "가".repeat(61) },
        "nope",
      ]),
    ).toMatchObject([
      { id: "ms-a", secondsBeforeEnd: 180, text: "3분 남았습니다." },
      { id: "ms-b", secondsBeforeEnd: 30, text: "30초 남았습니다." },
      { secondsBeforeEnd: 90, text: "중복 id" },
    ]);
    const sanitized = sanitizeExtraMilestones([
      { id: "ms-a", secondsBeforeEnd: 180, text: "3분 남았습니다." },
      { id: "ms-a", secondsBeforeEnd: 90, text: "중복 id" },
    ]);
    expect(sanitized[1]?.id).not.toBe("ms-a");
    expect(sanitized[1]?.id).toMatch(/^ms-/);
    expect(sanitizeExtraMilestones("nope")).toEqual([]);
    const many = Array.from({ length: 12 }, (_, i) => ({
      id: `ms-${i}`,
      secondsBeforeEnd: 60 + i,
      text: "안내",
    }));
    expect(sanitizeExtraMilestones(many)).toHaveLength(MAX_EXTRA_MILESTONES);

    expect(formatMilestoneOffset(180)).toBe("3분 전");
    expect(formatMilestoneOffset(30)).toBe("30초 전");
    expect(formatMilestoneOffset(90)).toBe("1분 30초 전");
    expect(defaultMilestoneText(180)).toBe("3분 남았습니다.");
    expect(defaultMilestoneText(30)).toBe("30초 남았습니다.");
    expect(defaultMilestoneText(90)).toBe("1분 30초 남았습니다.");
    expect(milestoneFiredId("ms-a")).toBe("extra:ms-a");
    expect(isExtraFiredId("extra:ms-a")).toBe(true);
    expect(isExtraFiredId("extra:")).toBe(false);
    expect(isExtraFiredId("min1")).toBe(false);
  });
});

describe("user presets domain", () => {
  it("validates presets, requires the user- id prefix, and caps the list", () => {
    expect(sanitizeUserPreset({ id: "user-abc", label: " 받아쓰기 ", minutes: 10, kind: "focus" })).toEqual({
      id: "user-abc",
      label: "받아쓰기",
      minutes: 10,
      kind: "focus",
    });
    expect(sanitizeUserPreset({ id: "custom", label: "이름", minutes: 10, kind: "focus" })?.id).toMatch(/^user-/);
    expect(sanitizeUserPreset({ label: "", minutes: 10, kind: "focus" })).toBeNull();
    expect(sanitizeUserPreset({ label: "가".repeat(21), minutes: 10, kind: "focus" })).toBeNull();
    expect(sanitizeUserPreset({ label: "이름", minutes: 0, kind: "focus" })).toBeNull();
    expect(sanitizeUserPreset({ label: "이름", minutes: 181, kind: "focus" })).toBeNull();
    expect(sanitizeUserPreset({ label: "이름", minutes: 10, kind: "rest" })).toBeNull();
    expect(sanitizeUserPresets("nope")).toEqual([]);

    const list: UserPreset[] = Array.from({ length: 15 }, (_, i) => ({
      id: `user-${i}`,
      label: `프리셋 ${i}`,
      minutes: 5,
      kind: "focus",
    }));
    expect(sanitizeUserPresets(list)).toHaveLength(MAX_USER_PRESETS);
    const dupes = sanitizeUserPresets([list[0], { ...list[0] }]);
    expect(dupes).toHaveLength(2);
    expect(dupes[1]?.id).not.toBe(dupes[0]?.id);
  });
});

describe("timer adjustments and finish extension", () => {
  const preset = getBuiltInPreset("presentation3");

  it("adds 5 minutes and clamps partial capacity at 180 minutes", () => {
    const timer = startTimer(preset, T0);
    const plus5 = addMinutes(timer, T0 + 30 * SEC, 5);
    expect(plus5.plannedMs).toBe(8 * MIN);
    expect(remainingMs(plus5, T0 + 30 * SEC)).toBe(7 * MIN + 30 * SEC);
    expect(plus5.stats).toEqual({ extendedMs: 5 * MIN, reducedMs: 0 });

    const almostFull = startTimer({ minutes: 178, kind: "focus" }, T0);
    const clamped = addMinutes(almostFull, T0, 5);
    expect(clamped.plannedMs).toBe(180 * MIN);
    expect(clamped.stats?.extendedMs).toBe(2 * MIN);
    expect(addMinutes(clamped, T0, 1)).toBe(clamped);
  });

  it("subtracts a minute without changing plannedMs and marks crossed thresholds", () => {
    const timer = dueAnnouncements(startTimer(preset, T0), settings(), T0).next;
    const cut = subtractMinute(timer, T0 + 30 * SEC);
    expect(remainingMs(cut, T0 + 30 * SEC)).toBe(90 * SEC);
    expect(cut.plannedMs).toBe(3 * MIN);
    expect(cut.stats).toEqual({ extendedMs: 0, reducedMs: MIN });
    expect(cut.fired).toEqual(["start"]);

    // At 1:30 left, cutting one minute lands at 0:30 → min1 must not fire late.
    const atNinety = subtractMinute(timer, T0 + 90 * SEC);
    expect(remainingMs(atNinety, T0 + 90 * SEC)).toBe(30 * SEC);
    expect(atNinety.fired).toContain("min1");
    const tick = dueAnnouncements(atNinety, settings(), T0 + 90 * SEC);
    expect(tick.speak).toEqual([]);

    // Landing exactly on 1:00 still allows the natural 1-minute notice.
    const atTwoMin = subtractMinute(timer, T0 + 60 * SEC);
    expect(remainingMs(atTwoMin, T0 + 60 * SEC)).toBe(60 * SEC);
    expect(atTwoMin.fired).not.toContain("min1");
  });

  it("finishes immediately when subtraction reaches zero (running and paused)", () => {
    const timer = startTimer(preset, T0);
    const running = subtractMinute(timer, T0 + 2 * MIN + 30 * SEC);
    expect(remainingMs(running, T0 + 2 * MIN + 30 * SEC)).toBe(0);
    const finished = dueAnnouncements(running, settings(), T0 + 2 * MIN + 30 * SEC);
    expect(finished.next.status).toBe("finished");
    expect(finished.speak).toEqual(["시간이 끝났습니다. 발표를 마쳐 주세요."]);

    const paused = pauseTimer(timer, T0 + 150 * SEC);
    const cutPaused = subtractMinute(paused, T0 + 200 * SEC);
    expect(cutPaused.status).toBe("paused");
    expect(cutPaused.remainingMs).toBe(0);
    expect(subtractMinute(paused, T0 + 200 * SEC).stats?.reducedMs).toBe(30 * SEC);
  });

  it("marks extra milestones as fired when cutting past them and re-arms them when adding", () => {
    const timer = startTimer(getBuiltInPreset("group5"), T0);
    const started = dueAnnouncements(timer, settings(), T0, undefined, [MINUTE3_EXTRA]).next;
    // 5:00 → at 1:10 elapsed (3:50 left) cut to 2:50, strictly past the 3:00 point.
    const cut = subtractMinute(started, T0 + 70 * SEC, [MINUTE3_EXTRA]);
    expect(remainingMs(cut, T0 + 70 * SEC)).toBe(170 * SEC);
    expect(cut.fired).toContain(milestoneFiredId("ms-3min"));
    expect(dueAnnouncements(cut, settings(), T0 + 70 * SEC, undefined, [MINUTE3_EXTRA]).speak).toEqual([]);

    // Adding back above the extra threshold lets it fire again.
    const extended = addMinutes(cut, T0 + 70 * SEC, 5, [MINUTE3_EXTRA]);
    expect(extended.fired).not.toContain(milestoneFiredId("ms-3min"));
  });

  it("extends a finished single timer for N minutes without a start announcement", () => {
    const timer = startTimer(preset, T0);
    const finished: ActiveTimer = {
      ...timer,
      status: "finished",
      endsAt: null,
      finishedAt: T0 + 3 * MIN,
      fired: ["start", "min1", "finish"],
    };
    const more = extendAfterFinish(finished, 5, T0 + 4 * MIN);
    expect(more.status).toBe("running");
    expect(more.plannedMs).toBe(5 * MIN);
    expect(more.endsAt).toBe(T0 + 9 * MIN);
    expect(more.fired).toEqual(["start"]);
    expect(more.finishedAt).toBeNull();
    expect(more.sequence).toBeUndefined();
    expect(extendAfterFinish(finished, 0, T0)).toBe(finished);
    expect(extendAfterFinish(finished, 11, T0)).toBe(finished);

    const sequenceFinished: ActiveTimer = {
      ...finished,
      sequence: startSequenceWithSteps("s", "리듬", [createBuiltInSequenceStep("group5")], T0).sequence,
    };
    expect(extendAfterFinish(sequenceFinished, 1, T0)).toBe(sequenceFinished);
  });
});

describe("extra milestones in dueAnnouncements", () => {
  it("fires at the configured threshold and fills {분}, only when the timer is long enough", () => {
    const fiveMin = startTimer(getBuiltInPreset("group5"), T0);
    const extras: ExtraMilestone[] = [
      { id: "ms-x", secondsBeforeEnd: 180, text: "{분}분 타이머, 3분 남았습니다." },
    ];
    const s = settings();
    let timer = dueAnnouncements(fiveMin, s, T0, undefined, extras).next;
    expect(timer.fired).toEqual(["start"]);
    // 03:01 left → not yet
    const early = dueAnnouncements(timer, s, T0 + 119 * SEC, undefined, extras);
    expect(early.speak).toEqual([]);
    // 03:00 left → due
    const due = dueAnnouncements(timer, s, T0 + 120 * SEC, undefined, extras);
    expect(due.speak).toEqual(["오분 타이머, 3분 남았습니다."]);
    expect(due.next.fired).toEqual(["start", "extra:ms-x"]);
    // Never fires twice
    timer = due.next;
    expect(dueAnnouncements(timer, s, T0 + 121 * SEC, undefined, extras).speak).toEqual([]);

    // A 3-minute timer is too short (needs threshold + 30s margin) for "3분 전".
    const threeMin = startTimer(getBuiltInPreset("presentation3"), T0);
    const tick = dueAnnouncements(threeMin, s, T0 + 1 * SEC, undefined, [MINUTE3_EXTRA]);
    expect(tick.speak).toEqual(["3분 발표를 시작합니다."]);
    expect(tick.next.fired).toEqual(["start"]);
  });

  it("announces only the most recent milestone when several are due after a sleep", () => {
    const fiveMin = startTimer(getBuiltInPreset("group5"), T0);
    const s = settings();
    let timer = dueAnnouncements(fiveMin, s, T0).next;
    timer = dueAnnouncements(timer, s, T0 + 120 * SEC, undefined, [MINUTE3_EXTRA]).next;
    expect(timer.fired).toContain("extra:ms-3min");
    // Skip ahead to 20 seconds left: min1 and the 30s extra become due together,
    // and the closer 30-second extra wins.
    const tick = dueAnnouncements(timer, s, T0 + 5 * MIN - 20 * SEC, undefined, [HALF_MINUTE_EXTRA]);
    expect(tick.speak).toEqual(["30초 남았습니다."]);
    expect(tick.next.fired).toContain("extra:ms-30s");
    expect(tick.next.fired).toContain("min1");
  });
});

describe("sequence repeats, occurrences, and summary", () => {
  const repeated: SequenceTemplate = {
    id: "seq-repeat",
    label: "반복 리듬",
    builtIn: false,
    steps: [
      { id: "s1", presetId: "group5", label: "모둠 5분", minutes: 5, kind: "focus", repeat: 3 },
      { id: "s2", presetId: "cleanup2", label: "정리 2분", minutes: 2, kind: "focus" },
    ],
  };

  it("counts repeats in totals and summaries", () => {
    expect(sequenceTotalMinutes(repeated)).toBe(17);
    expect(sequenceStepsSummary(repeated.steps)).toBe("모둠 5분 ×3 → 정리 2분");
    expect(stepRepeat(repeated.steps[0]!)).toBe(3);
    expect(stepRepeat(repeated.steps[1]!)).toBe(1);
    expect(sanitizeSequenceStep({ id: "x", presetId: "group5", repeat: 4 })).toMatchObject({ repeat: 4 });
    expect(sanitizeSequenceStep({ id: "x", presetId: "group5", repeat: 1 })).toEqual({
      id: "x",
      presetId: "group5",
      label: "모둠 5분",
      minutes: 5,
      kind: "focus",
    });
    expect(sanitizeSequenceStep({ id: "x", presetId: "group5", repeat: 13 })).not.toHaveProperty("repeat");
  });

  it("walks occurrences through repeats before moving to the next step", () => {
    const start = startSequenceWithSteps(repeated.id, repeated.label, repeated.steps, T0);
    let run = start.sequence!;
    expect(getNextOccurrence(run)).toEqual({ stepIndex: 0, repeatIndex: 1 });
    const second = startSequenceStep(run, 0, T0 + 1000, 1);
    expect(second.sequence?.repeatIndex).toBe(1);
    run = second.sequence!;
    expect(getNextOccurrence(run)).toEqual({ stepIndex: 0, repeatIndex: 2 });
    const third = startSequenceStep(run, 0, T0 + 2000, 2);
    expect(getNextOccurrence(third.sequence!)).toEqual({ stepIndex: 1, repeatIndex: 0 });
    const next = startSequenceStep(third.sequence!, 1, T0 + 3000, 0);
    expect(getNextOccurrence(next.sequence!)).toBeNull();
    expect(getPreviousOccurrence(next.sequence!)).toEqual({ stepIndex: 0, repeatIndex: 2 });
    expect(getPreviousOccurrence(third.sequence!)).toEqual({ stepIndex: 0, repeatIndex: 1 });
    expect(occurrenceOrdinal(third.sequence!)).toBe(2);
    expect(occurrenceOrdinal(next.sequence!)).toBe(3);
    // repeatIndex 0 is omitted to keep the stored shape compact
    expect(next.sequence).not.toHaveProperty("repeatIndex");
    expect(() => startSequenceStep(run, 0, T0, 3)).toThrow();
  });

  it("computes the total remaining time for the whole rhythm", () => {
    const start = startSequenceWithSteps(repeated.id, repeated.label, repeated.steps, T0);
    // 10 minutes in: step 1 repeat 3/3 running for 5 min, then 정리 2분.
    const third = startSequenceStep(start.sequence!, 0, T0 + 10 * MIN, 2);
    expect(sequenceRemainingMs(third, T0 + 10 * MIN)).toBe(7 * MIN);
    expect(sequenceRemainingMs(third, T0 + 12 * MIN)).toBe(5 * MIN);

    const paused = pauseTimer(third, T0 + 11 * MIN);
    expect(sequenceRemainingMs(paused, T0 + 40 * MIN)).toBe(6 * MIN);

    const interstitial: ActiveTimer = {
      ...third,
      status: "finished",
      endsAt: null,
      finishedAt: T0 + 15 * MIN,
      sequence: { ...third.sequence!, pendingNextAt: T0 + 15 * MIN + 3000 },
    };
    expect(sequenceRemainingMs(interstitial, T0 + 15 * MIN)).toBe(2 * MIN + 3000);
    const manual: ActiveTimer = {
      ...interstitial,
      sequence: { ...interstitial.sequence!, pendingNextAt: null },
    };
    expect(sequenceRemainingMs(manual, T0 + 15 * MIN + 10_000)).toBe(2 * MIN);

    const final = startSequenceStep(third.sequence!, 1, T0 + 16 * MIN, 0);
    const finalFinished: ActiveTimer = {
      ...final,
      status: "finished",
      endsAt: null,
      finishedAt: T0 + 18 * MIN,
    };
    expect(sequenceRemainingMs(finalFinished, T0 + 18 * MIN)).toBe(0);
  });

  it("records completed occurrences and summarizes them", () => {
    const start = startSequenceWithSteps(repeated.id, repeated.label, repeated.steps, T0);
    const record1 = buildStepRecord({ ...start, plannedMs: 6 * MIN, stats: { extendedMs: MIN, reducedMs: 0 } }, T0 + 6 * MIN, false)!;
    expect(record1).toMatchObject({
      stepIndex: 0,
      repeatIndex: 0,
      label: "모둠 5분",
      plannedMs: 6 * MIN,
      actualMs: 6 * MIN,
      extendedMs: MIN,
      skipped: false,
    });
    const run1 = appendStepRecord(start.sequence!, record1);
    expect(run1.completedSteps).toHaveLength(1);

    const skipped = buildStepRecord(startSequenceStep(run1, 0, T0 + 6 * MIN, 1), T0 + 7 * MIN, true)!;
    const run2 = appendStepRecord(run1, skipped);
    const summary = summarizeRun(run2);
    expect(summary.completedCount).toBe(2);
    expect(summary.skippedCount).toBe(1);
    expect(summary.totalActualMs).toBe(6 * MIN + MIN);
    expect(summary.totalPlannedMs).toBe(6 * MIN + 5 * MIN);
    expect(summary.extendedMs).toBe(MIN);

    // truncate keeps only records before a target occurrence
    expect(truncateCompletedSteps(run2, 1).completedSteps).toHaveLength(1);
    expect(truncateCompletedSteps(run2, 0)).not.toHaveProperty("completedSteps");

    // sanitize round-trip
    const sanitized = sanitizeSequenceRun(run2);
    expect(sanitized?.completedSteps).toEqual(run2.completedSteps);
    expect(sanitizeSequenceRun({ ...run2, repeatIndex: 5 })).toBeNull();
    expect(sanitizeSequenceRun({ ...run2, repeatIndex: 1 })?.repeatIndex).toBe(1);
    // pending is allowed on a repeated occurrence that still has a next one
    expect(
      sanitizeSequenceRun({ ...run2, stepIndex: 0, repeatIndex: 1, pendingNextAt: T0 + 99_000 })?.pendingNextAt,
    ).toBe(T0 + 99_000);
  });

  it("reorders items with moveStepTo", () => {
    expect(moveStepTo(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveStepTo(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveStepTo(["a", "b"], 0, 0)).toBeNull();
    expect(moveStepTo(["a", "b"], -1, 0)).toBeNull();
    expect(moveStepTo(["a", "b"], 0, 5)).toBeNull();
    const source = ["a", "b", "c"];
    moveStepTo(source, 0, 1);
    expect(source).toEqual(["a", "b", "c"]);
  });
});

describe("storage validation for v3 fields", () => {
  it("keeps extra fired ids, stats, owner, and user preset references", () => {
    const base = startTimer({ minutes: 3, kind: "focus" }, T0);
    const active: ActiveTimer = {
      ...base,
      presetId: "custom",
      label: "받아쓰기",
      fired: ["start", "extra:ms-x", "bogus", "extra:", "min1"],
      owner: "tab-abc",
      userPresetId: "user-xyz",
      stats: { extendedMs: MIN, reducedMs: 30 * SEC },
    };
    expect(sanitizeActive(active)).toEqual({
      ...active,
      fired: ["start", "min1", "extra:ms-x"],
    });
    expect(sanitizeActive({ ...active, presetId: "presentation3", label: "발표 3분" })?.userPresetId).toBeUndefined();
    expect(sanitizeActive({ ...active, owner: "bad owner!" })?.owner).toBeUndefined();
    expect(sanitizeActive({ ...active, stats: { extendedMs: -1, reducedMs: 0 } })?.stats).toBeUndefined();
  });

  it("stores user-preset recent chips with their label and de-duplicates per preset", () => {
    const raw = [
      { presetId: "custom", minutes: 10, usedAt: 300, userPresetId: "user-a", label: "받아쓰기" },
      { presetId: "custom", minutes: 10, usedAt: 100, userPresetId: "user-b", label: "단어 시험" },
      { presetId: "custom", minutes: 10, usedAt: 50 },
    ];
    const sanitized = sanitizeRecent(raw);
    expect(sanitized).toHaveLength(3);
    expect(sanitized[0]).toEqual({
      presetId: "custom",
      minutes: 10,
      usedAt: 300,
      userPresetId: "user-a",
      label: "받아쓰기",
    });
    expect(recentLabel(sanitized[0]!)).toBe("받아쓰기");
    expect(recentTimerLabel(sanitized[0]!)).toBe("받아쓰기");
    expect(recentLabel(sanitized[2]!)).toBe("10분");
  });
});

describe("audio helpers", () => {
  it("maps chime volume 0–100 to gain with default 70 matching the old 0.32", () => {
    expect(chimeGainFor(0)).toBe(0);
    expect(chimeGainFor(-10)).toBe(0);
    expect(chimeGainFor(70)).toBeCloseTo(0.322, 3);
    expect(chimeGainFor(100)).toBeCloseTo(0.46, 5);
    expect(chimeGainFor(150)).toBeCloseTo(0.46, 5);
  });

  it("ducks the focus bed while announcements speak", () => {
    expect(focusGainWithDuck("pink", 40, true)).toBeCloseTo(focusGainFor("pink", 40) * 0.3, 6);
    expect(focusGainWithDuck("pink", 40, false)).toBe(focusGainFor("pink", 40));
  });

  it("estimates speech duration within bounds", () => {
    expect(estimateSpeechMs("짧음", 1)).toBeGreaterThanOrEqual(1500);
    expect(estimateSpeechMs("가".repeat(200), 0.8)).toBeLessThanOrEqual(15_000);
    expect(estimateSpeechMs("가".repeat(40), 1.2)).toBeLessThan(
      estimateSpeechMs("가".repeat(40), 0.8),
    );
  });
});
