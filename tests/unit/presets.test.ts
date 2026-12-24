import { describe, expect, it } from "vitest";
import {
  BUILT_IN_PRESETS,
  CUSTOM_ANNOUNCEMENTS,
  fillAnnouncement,
  getBuiltInPreset,
  resolveAnnouncements,
} from "../../src/domain/presets";

describe("built-in presets", () => {
  it("defines the five classroom presets from the design doc", () => {
    expect(
      BUILT_IN_PRESETS.map((preset) => [
        preset.id,
        preset.label,
        preset.minutes,
        preset.kind,
      ]),
    ).toEqual([
      ["presentation3", "발표 3분", 3, "focus"],
      ["group5", "모둠 5분", 5, "focus"],
      ["exam20", "지필 20분", 20, "focus"],
      ["break10", "쉬는 시간 10분", 10, "break"],
      ["cleanup2", "정리 2분", 2, "focus"],
    ]);
  });

  it("fills every required announcement and never leaves a sentence empty", () => {
    for (const preset of BUILT_IN_PRESETS) {
      expect(preset.announcements.start.trim().length).toBeGreaterThan(0);
      expect(preset.announcements.min1?.trim().length).toBeGreaterThan(0);
      expect(preset.announcements.finish.trim().length).toBeGreaterThan(0);
      const resolved = resolveAnnouncements(preset.id, preset.minutes * 60_000);
      for (const sentence of Object.values(resolved)) {
        expect(sentence.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("uses the exact preset wording from the table", () => {
    expect(getBuiltInPreset("presentation3").announcements).toMatchObject({
      start: "3분 발표를 시작합니다.",
      min1: "1분 남았습니다.",
      finish: "시간이 끝났습니다. 발표를 마쳐 주세요.",
    });
    expect(getBuiltInPreset("group5").announcements).toMatchObject({
      start: "모둠 활동을 시작합니다. 5분 있습니다.",
      min1: "1분 남았습니다. 정리할 준비를 해 주세요.",
      finish: "모둠 활동 시간이 끝났습니다.",
    });
    expect(getBuiltInPreset("exam20").announcements).toMatchObject({
      start: "평가를 시작합니다. 20분 있습니다.",
      min1: "1분 남았습니다. 답안을 확인해 주세요.",
      finish: "평가 시간이 끝났습니다. 필기도구를 내려놓아 주세요.",
    });
    expect(getBuiltInPreset("break10").announcements).toMatchObject({
      start: "쉬는 시간입니다. 10분 뒤에 시작합니다.",
      min1: "1분 남았습니다. 자리로 돌아올 준비를 해 주세요.",
      finish: "쉬는 시간이 끝났습니다. 자리로 돌아와 주세요.",
    });
    expect(getBuiltInPreset("cleanup2").announcements).toMatchObject({
      start: "정리 시간을 시작합니다. 2분 있습니다.",
      min1: "1분 남았습니다.",
      finish: "정리 시간이 끝났습니다.",
    });
  });

  it("builds fixed milestone sentences for built-ins", () => {
    const exam = resolveAnnouncements("exam20", 20 * 60_000);
    expect(exam.min5).toBe("5분 남았습니다.");
    expect(exam.sec10).toBe("10초 남았습니다.");
    expect(exam.finish).toBe(
      "평가 시간이 끝났습니다. 필기도구를 내려놓아 주세요.",
    );
  });

  it("replaces {분} with numberToKorean for custom timers", () => {
    expect(CUSTOM_ANNOUNCEMENTS.start).toBe("{분}분 타이머를 시작합니다.");
    expect(resolveAnnouncements("custom", 25 * 60_000)).toEqual({
      start: "이십오분 타이머를 시작합니다.",
      min5: "5분 남았습니다.",
      min1: "1분 남았습니다.",
      sec10: "10초 남았습니다.",
      finish: "시간이 끝났습니다.",
    });
    expect(resolveAnnouncements("custom", 10 * 60_000).start).toBe(
      "십분 타이머를 시작합니다.",
    );
    expect(resolveAnnouncements("custom", 180 * 60_000).start).toBe(
      "백팔십분 타이머를 시작합니다.",
    );
  });

  it("replaces every {분} occurrence", () => {
    expect(fillAnnouncement("{분}분 뒤에 {분}분 안내", 12)).toBe(
      "십이분 뒤에 십이분 안내",
    );
  });

  it("throws for unknown built-in ids", () => {
    // @ts-expect-error testing an unknown runtime id
    expect(() => getBuiltInPreset("nope")).toThrow();
  });

  it("applies start/finish overrides and expands {분} with the preset minutes", () => {
    const resolved = resolveAnnouncements("group5", 5 * 60_000, {
      group5: {
        start: "{분}분 모둠 활동을 시작합니다!",
        finish: "모둠 활동을 마칩니다. 책을 덮어 주세요.",
      },
      exam20: { finish: "시험 끝!" },
    });
    expect(resolved.start).toBe("오분 모둠 활동을 시작합니다!");
    expect(resolved.finish).toBe("모둠 활동을 마칩니다. 책을 덮어 주세요.");
    // min1 and the other milestones stay unchanged
    expect(resolved.min1).toBe("1분 남았습니다. 정리할 준비를 해 주세요.");
    expect(resolved.min5).toBe("5분 남았습니다.");
    // untouched presets keep their defaults
    expect(resolveAnnouncements("presentation3", 3 * 60_000, {
      group5: { start: "다른 프리셋" },
    }).start).toBe("3분 발표를 시작합니다.");
    // custom timers have their own override entry shared with user presets
    expect(
      resolveAnnouncements("custom", 25 * 60_000, {
        custom: { start: "{분}분 집중 시작!" },
      }).start,
    ).toBe("이십오분 집중 시작!");
    // untouched custom timers keep their defaults
    expect(resolveAnnouncements("custom", 25 * 60_000).start).toBe(
      "이십오분 타이머를 시작합니다.",
    );
  });

  it("applies overrides to every milestone field", () => {
    const resolved = resolveAnnouncements("exam20", 20 * 60_000, {
      exam20: {
        min5: "5분 남았습니다. 서술형을 확인하세요.",
        min1: "1분 남았습니다. 이름을 확인하세요.",
        sec10: "10초 남았습니다. 답안을 덮으세요.",
      },
    });
    expect(resolved.min5).toBe("5분 남았습니다. 서술형을 확인하세요.");
    expect(resolved.min1).toBe("1분 남았습니다. 이름을 확인하세요.");
    expect(resolved.sec10).toBe("10초 남았습니다. 답안을 덮으세요.");
    expect(resolved.start).toBe("평가를 시작합니다. 20분 있습니다.");
  });

  it("lets overrides change start and finish of custom built-in templates like exam20", () => {
    const resolved = resolveAnnouncements("exam20", 20 * 60_000, {
      exam20: { start: "평가를 시작합니다.", finish: "{분}분 평가가 끝났습니다." },
    });
    expect(resolved.start).toBe("평가를 시작합니다.");
    expect(resolved.finish).toBe("이십분 평가가 끝났습니다.");
  });
});
