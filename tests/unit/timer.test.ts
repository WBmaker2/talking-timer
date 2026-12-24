import { describe, expect, it } from "vitest";
import { getBuiltInPreset } from "../../src/domain/presets";
import {
  MAX_PLANNED_MS,
  addOneMinute,
  canAddMinute,
  dueAnnouncements,
  formatEndClock,
  formatRemaining,
  pauseTimer,
  progressRatio,
  remainingMs,
  resetTimer,
  resumeTimer,
  startTimer,
} from "../../src/domain/timer";
import type {
  ActiveTimer,
  BuiltInPresetId,
  CustomPreset,
  Settings,
} from "../../src/domain/types";
import { DEFAULT_SETTINGS } from "../../src/storage/local";

const T0 = 1_700_000_000_000;
const MIN = 60_000;

function settings(overrides: Partial<Settings> = {}): Settings {
  return { ...DEFAULT_SETTINGS, ...overrides };
}

function builtin(id: BuiltInPresetId, now = T0): ActiveTimer {
  return startTimer(getBuiltInPreset(id), now);
}

function custom(minutes: number, now = T0): ActiveTimer {
  const preset: CustomPreset = { minutes, kind: "focus" };
  return startTimer(preset, now);
}

describe("formatRemaining", () => {
  it.each([
    [0, "00:00"],
    [-5000, "00:00"],
    [59_200, "01:00"],
    [59_000, "00:59"],
    [3_599_000, "59:59"],
    [3_600_000, "1:00:00"],
    [3_661_000, "1:01:01"],
    [5 * 3_600_000, "5:00:00"],
    [1, "00:01"],
    [Number.NaN, "00:00"],
  ])("formats %s ms as %s", (ms, expected) => {
    expect(formatRemaining(ms)).toBe(expected);
  });
});

describe("formatEndClock", () => {
  it("shows local HH:MM and marks a next-day end", () => {
    const now = new Date(2026, 11, 24, 14, 0, 0).getTime();
    expect(formatEndClock(now + 20 * MIN, now)).toBe("14:20");
    const late = new Date(2026, 11, 24, 23, 30, 0).getTime();
    expect(formatEndClock(late + 60 * MIN, late)).toBe("내일 00:30");
  });
});

describe("startTimer", () => {
  it("starts a built-in preset from now with no milestones fired yet", () => {
    const timer = builtin("presentation3");
    expect(timer).toEqual({
      presetId: "presentation3",
      label: "발표 3분",
      kind: "focus",
      status: "running",
      plannedMs: 3 * MIN,
      startedAt: T0,
      endsAt: T0 + 3 * MIN,
      remainingMs: null,
      finishedAt: null,
      fired: [],
    });
  });

  it("builds a custom timer label in Korean minutes", () => {
    const timer = custom(25);
    expect(timer.presetId).toBe("custom");
    expect(timer.label).toBe("25분 타이머");
    expect(timer.plannedMs).toBe(25 * MIN);
    expect(timer.endsAt).toBe(T0 + 25 * MIN);
    expect(timer.kind).toBe("focus");
    expect(timer.status).toBe("running");
    expect(timer.fired).toEqual([]);
  });

  it("keeps break presets as break", () => {
    expect(builtin("break10").kind).toBe("break");
  });

  it("clamps custom minutes into 1~180", () => {
    expect(custom(0).plannedMs).toBe(1 * MIN);
    expect(custom(999).plannedMs).toBe(180 * MIN);
  });
});

describe("remainingMs and progressRatio", () => {
  it("uses the device clock for running timers", () => {
    const timer = builtin("presentation3");
    expect(remainingMs(timer, T0)).toBe(180_000);
    expect(remainingMs(timer, T0 + 45_000)).toBe(135_000);
    expect(remainingMs(timer, T0 + 999_000)).toBe(0);
    expect(progressRatio(timer, T0 + 90_000)).toBeCloseTo(0.5);
  });

  it("returns zero for finished timers", () => {
    const finished: ActiveTimer = {
      ...builtin("cleanup2"),
      status: "finished",
      endsAt: null,
      finishedAt: T0 + 2 * MIN,
    };
    expect(remainingMs(finished, T0)).toBe(0);
    expect(progressRatio(finished, T0)).toBe(0);
  });
});

describe("pauseTimer and resumeTimer", () => {
  it("freezes remaining time while paused and creates a new endsAt on resume", () => {
    const running = builtin("presentation3");
    const paused = pauseTimer(running, T0 + 30_000);
    expect(paused.status).toBe("paused");
    expect(paused.remainingMs).toBe(150_000);
    expect(paused.endsAt).toBeNull();
    expect(remainingMs(paused, T0 + 90_000)).toBe(150_000);

    const resumedAt = T0 + 130_000;
    const resumed = resumeTimer(paused, resumedAt);
    expect(resumed.status).toBe("running");
    expect(resumed.endsAt).toBe(resumedAt + 150_000);
    expect(resumed.remainingMs).toBeNull();
    expect(remainingMs(resumed, resumedAt)).toBe(150_000);
  });

  it("is idempotent when called twice", () => {
    const running = builtin("presentation3");
    const paused = pauseTimer(running, T0 + 10_000);
    expect(pauseTimer(paused, T0 + 20_000)).toBe(paused);
    const resumed = resumeTimer(paused, T0 + 20_000);
    expect(resumeTimer(resumed, T0 + 30_000)).toBe(resumed);
    expect(pauseTimer(running, T0 + 200_000)).toBe(running);
  });

  it("does not freeze a timer that has already run out", () => {
    const running = builtin("cleanup2");
    expect(pauseTimer(running, T0 + 2 * MIN)).toBe(running);
    expect(pauseTimer(running, T0 + 3 * MIN)).toBe(running);
  });
});

describe("dueAnnouncements", () => {
  it("fires start once, then 1 minute before, then finish for a 3 minute timer", () => {
    const s = settings();
    let timer = builtin("presentation3");

    const start = dueAnnouncements(timer, s, T0);
    expect(start.speak).toEqual(["3분 발표를 시작합니다."]);
    expect(start.chime).toBe(false);
    expect(start.next.fired).toEqual(["start"]);
    timer = start.next;

    // Same tick again: nothing new.
    expect(dueAnnouncements(timer, s, T0 + 250)).toEqual({
      next: timer,
      speak: [],
      chime: false,
    });

    // Just above 1 minute: no 5-minute notice exists for a 3 minute timer.
    expect(dueAnnouncements(timer, s, T0 + 119_750).speak).toEqual([]);

    const min1 = dueAnnouncements(timer, s, T0 + 120_000);
    expect(min1.speak).toEqual(["1분 남았습니다."]);
    expect(min1.chime).toBe(false);
    expect(min1.next.status).toBe("running");
    expect(min1.next.fired).toEqual(["start", "min1"]);
    timer = min1.next;

    // Duplicate silence.
    expect(dueAnnouncements(timer, s, T0 + 130_000).speak).toEqual([]);

    const finish = dueAnnouncements(timer, s, T0 + 180_000);
    expect(finish.speak).toEqual([
      "시간이 끝났습니다. 발표를 마쳐 주세요.",
    ]);
    expect(finish.chime).toBe(true);
    expect(finish.next.status).toBe("finished");
    expect(finish.next.finishedAt).toBe(T0 + 180_000);
    expect(finish.next.endsAt).toBeNull();
    expect(finish.next.remainingMs).toBeNull();
    expect(finish.next.fired).toEqual(["start", "min1", "finish"]);
    timer = finish.next;

    // Finished timers never announce again.
    const again = dueAnnouncements(timer, s, T0 + 200_000);
    expect(again).toEqual({ next: timer, speak: [], chime: false });
    expect(again.next).toBe(timer);
  });

  it("fires 5 minutes before, 1 minute before, and finish for a 20 minute exam", () => {
    const s = settings();
    let timer = builtin("exam20");
    timer = dueAnnouncements(timer, s, T0).next;

    expect(dueAnnouncements(timer, s, T0 + 899_000).speak).toEqual([]);

    const min5 = dueAnnouncements(timer, s, T0 + 900_000);
    expect(min5.speak).toEqual(["5분 남았습니다."]);
    expect(min5.chime).toBe(false);
    expect(min5.next.fired).toEqual(["start", "min5"]);
    timer = min5.next;

    const min1 = dueAnnouncements(timer, s, T0 + 19 * MIN);
    expect(min1.speak).toEqual(["1분 남았습니다. 답안을 확인해 주세요."]);
    expect(min1.next.fired).toEqual(["start", "min5", "min1"]);
    timer = min1.next;

    const finish = dueAnnouncements(timer, s, T0 + 20 * MIN);
    expect(finish.speak).toEqual([
      "평가 시간이 끝났습니다. 필기도구를 내려놓아 주세요.",
    ]);
    expect(finish.chime).toBe(true);
    expect(finish.next.fired).toEqual(["start", "min5", "min1", "finish"]);
    expect(finish.next.status).toBe("finished");
  });

  it("announces 5 minutes only when total time exceeds 8 minutes", () => {
    const s = settings();
    const eight = custom(8);
    let timer = dueAnnouncements(eight, s, T0).next;
    const atFiveLeft = dueAnnouncements(timer, s, T0 + 3 * MIN);
    expect(atFiveLeft.speak).toEqual([]);
    expect(atFiveLeft.next.fired).toEqual(["start"]);
    timer = atFiveLeft.next;
    const atOneLeft = dueAnnouncements(timer, s, T0 + 7 * MIN);
    expect(atOneLeft.speak).toEqual(["1분 남았습니다."]);

    const nine = custom(9);
    timer = dueAnnouncements(nine, s, T0).next;
    const min5 = dueAnnouncements(timer, s, T0 + 4 * MIN);
    expect(min5.speak).toEqual(["5분 남았습니다."]);
    expect(min5.next.fired).toEqual(["start", "min5"]);
  });

  it("announces 1 minute only when total time exceeds 90 seconds (2+ minute presets)", () => {
    const s = settings();
    let one = dueAnnouncements(custom(1), s, T0).next;
    const oneResult = dueAnnouncements(one, s, T0 + 30_000);
    expect(oneResult.speak).toEqual([]);
    expect(oneResult.next.fired).toEqual(["start"]);
    one = oneResult.next;
    const oneFinish = dueAnnouncements(one, s, T0 + 60_000);
    expect(oneFinish.speak).toEqual(["시간이 끝났습니다."]);
    expect(oneFinish.next.fired).toEqual(["start", "finish"]);

    let two = dueAnnouncements(custom(2), s, T0).next;
    const twoMin1 = dueAnnouncements(two, s, T0 + 60_000);
    expect(twoMin1.speak).toEqual(["1분 남았습니다."]);
    expect(twoMin1.next.fired).toEqual(["start", "min1"]);
  });

  it("announces 10 seconds only when enabled in settings", () => {
    const s = settings({ announce10: true });
    let timer = dueAnnouncements(builtin("presentation3"), s, T0).next;
    timer = dueAnnouncements(timer, s, T0 + 120_000).next;
    expect(timer.fired).toEqual(["start", "min1"]);

    expect(dueAnnouncements(timer, s, T0 + 169_001).speak).toEqual([]);

    const atTen = dueAnnouncements(timer, s, T0 + 170_000);
    expect(atTen.speak).toEqual(["10초 남았습니다."]);
    expect(atTen.chime).toBe(false);
    expect(atTen.next.fired).toEqual(["start", "min1", "sec10"]);
    timer = atTen.next;
    expect(dueAnnouncements(timer, s, T0 + 175_000).speak).toEqual([]);

    const off = settings({ announce10: false });
    let withoutTen = dueAnnouncements(builtin("presentation3"), off, T0).next;
    withoutTen = dueAnnouncements(withoutTen, off, T0 + 120_000).next;
    const skipped = dueAnnouncements(withoutTen, off, T0 + 172_000);
    expect(skipped.speak).toEqual([]);
    withoutTen = skipped.next;
    const tenFinish = dueAnnouncements(withoutTen, off, T0 + 180_000);
    expect(tenFinish.speak).toEqual([
      "시간이 끝났습니다. 발표를 마쳐 주세요.",
    ]);
    expect(tenFinish.next.fired).toEqual(["start", "min1", "finish"]);
  });

  it("does not fire a 10-second notice for a 20-second session", () => {
    const s = settings({ announce10: true });
    const timer = {
      ...custom(1),
      plannedMs: 20_000,
      endsAt: T0 + 20_000,
      fired: ["start" as const],
    };
    const result = dueAnnouncements(timer, s, T0 + 10_000);
    expect(result.speak).toEqual([]);
  });

  it("respects individual milestone toggles", () => {
    const noFive = settings({ announce5: false });
    let timer = dueAnnouncements(builtin("exam20"), noFive, T0).next;
    const atFive = dueAnnouncements(timer, noFive, T0 + 15 * MIN);
    expect(atFive.speak).toEqual([]);
    expect(atFive.next.fired).toEqual(["start"]);
    timer = atFive.next;
    const atOne = dueAnnouncements(timer, noFive, T0 + 19 * MIN);
    expect(atOne.speak).toEqual(["1분 남았습니다. 답안을 확인해 주세요."]);

    const noOne = settings({ announce1: false });
    timer = dueAnnouncements(builtin("presentation3"), noOne, T0).next;
    const noOneAtOne = dueAnnouncements(timer, noOne, T0 + 2 * MIN);
    expect(noOneAtOne.speak).toEqual([]);
    expect(noOneAtOne.next.fired).toEqual(["start"]);
    timer = noOneAtOne.next;
    const finish = dueAnnouncements(timer, noOne, T0 + 3 * MIN);
    expect(finish.speak).toEqual([
      "시간이 끝났습니다. 발표를 마쳐 주세요.",
    ]);
  });

  it("does nothing while paused or finished", () => {
    const s = settings();
    const paused = pauseTimer(
      dueAnnouncements(builtin("presentation3"), s, T0).next,
      T0 + 10_000,
    );
    expect(dueAnnouncements(paused, s, T0 + 500_000)).toEqual({
      next: paused,
      speak: [],
      chime: false,
    });
  });

  it("speaks only the most recent milestone when several became due, marking skipped ones fired", () => {
    const s = settings({ announce10: true });
    let timer = dueAnnouncements(builtin("presentation3"), s, T0).next;

    // Sleep from 3:00 to 0:05: both min1 and sec10 are now overdue.
    const wake = dueAnnouncements(timer, s, T0 + 175_000);
    expect(wake.speak).toEqual(["10초 남았습니다."]);
    expect(wake.chime).toBe(false);
    expect(wake.next.fired).toEqual(["start", "min1", "sec10"]);
    timer = wake.next;

    // Sleep past the finish: only finish speaks, previous overdue ones are skipped.
    const finish = dueAnnouncements(timer, s, T0 + 190_000);
    expect(finish.speak).toEqual([
      "시간이 끝났습니다. 발표를 마쳐 주세요.",
    ]);
    expect(finish.chime).toBe(true);
    expect(finish.next.fired).toEqual(["start", "min1", "sec10", "finish"]);
    expect(finish.next.finishedAt).toBe(T0 + 180_000);
  });

  it("skips start as well if the first tick happens after another milestone", () => {
    const s = settings();
    const timer = builtin("presentation3");
    const later = dueAnnouncements(timer, s, T0 + 130_000);
    expect(later.speak).toEqual(["1분 남았습니다."]);
    expect(later.next.fired).toEqual(["start", "min1"]);
  });

  it("picks the latest among 5-minute, 1-minute and 10-second notices after a long sleep", () => {
    const s = settings({ announce10: true });
    let timer = dueAnnouncements(builtin("exam20"), s, T0).next;
    const wake = dueAnnouncements(timer, s, T0 + 19 * MIN + 50_000);
    expect(wake.speak).toEqual(["10초 남았습니다."]);
    expect(wake.next.fired).toEqual(["start", "min5", "min1", "sec10"]);
    timer = wake.next;
    expect(dueAnnouncements(timer, s, T0 + 19 * MIN + 55_000).speak).toEqual(
      [],
    );
  });

  it("uses announcement overrides for start and finish milestones", () => {
    const overrides = {
      presentation3: {
        start: "{분}분 발표, 시작합니다!",
        finish: "발표를 마쳐 주세요. 수고했어요.",
      },
    };
    let timer = builtin("presentation3");
    const start = dueAnnouncements(timer, settings(), T0, overrides);
    expect(start.speak).toEqual(["삼분 발표, 시작합니다!"]);
    timer = start.next;
    timer = dueAnnouncements(timer, settings(), T0 + 120_000, overrides).next;
    const finish = dueAnnouncements(timer, settings(), T0 + 180_000, overrides);
    expect(finish.speak).toEqual(["발표를 마쳐 주세요. 수고했어요."]);
    expect(finish.next.status).toBe("finished");
  });

  it("repairs a damaged running timer whose finish was already fired", () => {
    const s = settings();
    const damaged: ActiveTimer = {
      ...builtin("presentation3"),
      fired: ["start", "finish"],
    };
    const result = dueAnnouncements(damaged, s, T0 + 3 * MIN);
    expect(result.next.status).toBe("finished");
    expect(result.speak).toEqual([]);
    expect(result.chime).toBe(false);
  });
});

describe("addOneMinute", () => {
  it("extends endsAt by 60 seconds while running", () => {
    const timer = builtin("presentation3");
    const extended = addOneMinute(timer, T0 + 60_000);
    expect(extended.endsAt).toBe(T0 + 240_000);
    expect(extended.plannedMs).toBe(240_000);
    expect(extended.status).toBe("running");
    expect(remainingMs(extended, T0 + 60_000)).toBe(180_000);
  });

  it("extends remainingMs while paused", () => {
    const paused = pauseTimer(builtin("presentation3"), T0 + 60_000);
    const extended = addOneMinute(paused, T0 + 100_000);
    expect(extended.status).toBe("paused");
    expect(extended.remainingMs).toBe(180_000);
    expect(extended.plannedMs).toBe(240_000);
    expect(extended.endsAt).toBeNull();
  });

  it("caps total time at 180 minutes", () => {
    const timer = custom(179);
    expect(canAddMinute(timer)).toBe(true);
    const extended = addOneMinute(timer, T0);
    expect(extended.plannedMs).toBe(MAX_PLANNED_MS);
    expect(canAddMinute(extended)).toBe(false);
    expect(addOneMinute(extended, T0)).toBe(extended);
  });

  it("does nothing for finished or idle timers", () => {
    const finished: ActiveTimer = {
      ...builtin("cleanup2"),
      status: "finished",
      endsAt: null,
      finishedAt: T0 + 2 * MIN,
      fired: ["start", "min1", "finish"],
    };
    expect(addOneMinute(finished, T0 + 3 * MIN)).toBe(finished);
    expect(canAddMinute(finished)).toBe(false);
    expect(resetTimer()).toBeNull();
  });

  it("allows the 1-minute notice to fire again after extending above 60 seconds", () => {
    const s = settings();
    let timer = dueAnnouncements(builtin("presentation3"), s, T0).next;
    timer = dueAnnouncements(timer, s, T0 + 120_000).next;
    expect(timer.fired).toEqual(["start", "min1"]);

    // 50 seconds left + 60 = 110 seconds > 60 → min1 becomes eligible again.
    const extended = addOneMinute(timer, T0 + 130_000);
    expect(remainingMs(extended, T0 + 130_000)).toBe(110_000);
    expect(extended.fired).toEqual(["start"]);

    const before = dueAnnouncements(extended, s, T0 + 179_000);
    expect(before.speak).toEqual([]);

    const secondNotice = dueAnnouncements(extended, s, T0 + 180_000);
    expect(secondNotice.speak).toEqual(["1분 남았습니다."]);
    expect(secondNotice.next.fired).toEqual(["start", "min1"]);

    const finish = dueAnnouncements(secondNotice.next, s, T0 + 240_000);
    expect(finish.speak).toEqual([
      "시간이 끝났습니다. 발표를 마쳐 주세요.",
    ]);
    expect(finish.next.status).toBe("finished");
  });

  it("does not reset min1 when the new remaining time is exactly 60 seconds", () => {
    const paused: ActiveTimer = {
      ...builtin("presentation3"),
      status: "paused",
      endsAt: null,
      remainingMs: 0,
      fired: ["start", "min1"],
    };
    const extended = addOneMinute(paused, T0);
    expect(extended.remainingMs).toBe(60_000);
    expect(extended.fired).toEqual(["start", "min1"]);
  });

  it("allows the 5-minute notice to fire again after extending above 300 seconds", () => {
    const s = settings();
    let timer = dueAnnouncements(builtin("exam20"), s, T0).next;
    timer = dueAnnouncements(timer, s, T0 + 15 * MIN).next;
    expect(timer.fired).toEqual(["start", "min5"]);

    // 290 seconds left + 60 = 350 seconds > 300 → min5 becomes eligible again.
    const extended = addOneMinute(timer, T0 + 15 * MIN + 10_000);
    expect(extended.fired).toEqual(["start"]);
    expect(remainingMs(extended, T0 + 15 * MIN + 10_000)).toBe(350_000);

    const again = dueAnnouncements(extended, s, T0 + 16 * MIN + 10_000);
    expect(again.speak).toEqual(["5분 남았습니다."]);
    expect(again.next.fired).toEqual(["start", "min5"]);
  });
});
