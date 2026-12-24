import { describe, expect, it } from "vitest";
import {
  LIBRARY_EXPORT_FORMAT,
  LIBRARY_EXPORT_VERSION,
  LIBRARY_IMPORT_ERROR_MESSAGES,
  MAX_LIBRARY_FILE_BYTES,
  MAX_SHARE_CODE_LENGTH,
  buildLibraryExport,
  cloneAnnouncementOverrides,
  decodeShareCode,
  encodeShareCode,
  formatImportSummary,
  getEffectiveAnnouncementTemplate,
  libraryFilename,
  mergeAnnouncementOverrides,
  parseLibraryJson,
  parseShareCode,
  sanitizeAnnouncementOverrides,
  serializeLibraryExport,
  validateAndMergeLibraryImport,
} from "../../src/domain/library";
import { MAX_EXTRA_MILESTONES } from "../../src/domain/milestones";
import { MAX_USER_SEQUENCES } from "../../src/domain/sequences";
import { MAX_USER_PRESETS } from "../../src/domain/user-presets";
import { DEFAULT_SETTINGS } from "../../src/storage/local";
import type {
  AnnouncementOverrides,
  SequenceTemplate,
} from "../../src/domain/types";

const T0 = new Date(2026, 11, 24, 9, 30, 0).getTime();

const seqA: SequenceTemplate = {
  id: "seq-a",
  label: "리듬 A",
  builtIn: false,
  steps: [
    { id: "s1", presetId: "group5", label: "모둠 5분", minutes: 5, kind: "focus" },
  ],
};

const seqB: SequenceTemplate = {
  id: "seq-b",
  label: "리듬 B",
  builtIn: false,
  steps: [
    { id: "s2", presetId: "custom", label: "답안 확인", minutes: 3, kind: "focus" },
  ],
};

function success<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error("expected ok import");
  return result as Extract<T, { ok: true }>;
}

describe("announcement overrides", () => {
  it("round-trips a valid override object and strips surrounding whitespace", () => {
    const result = sanitizeAnnouncementOverrides({
      group5: { start: "  모둠 활동을 시작합니다!  ", finish: "정리해 주세요." },
      exam20: { start: "평가 시작" },
      custom: { start: "무시" },
      bogus: { start: "무시" },
    });
    expect(result).toEqual({
      group5: { start: "모둠 활동을 시작합니다!", finish: "정리해 주세요." },
      exam20: { start: "평가 시작" },
      custom: { start: "무시" },
    });
  });

  it("drops blank, overlong, and default-equal fields", () => {
    const result = sanitizeAnnouncementOverrides({
      presentation3: { start: "   ", finish: "가".repeat(61) },
      group5: {
        start: "모둠 활동을 시작합니다. 5분 있습니다.",
        finish: "모둠 활동 시간이 끝났어요.",
      },
      cleanup2: { start: "가".repeat(60), finish: "나".repeat(60) },
    });
    expect(result).toEqual({
      group5: { finish: "모둠 활동 시간이 끝났어요." },
      cleanup2: { start: "가".repeat(60), finish: "나".repeat(60) },
    });
    expect(sanitizeAnnouncementOverrides(null)).toEqual({});
    expect(sanitizeAnnouncementOverrides([])).toEqual({});
    expect(sanitizeAnnouncementOverrides({ group5: "nope" })).toEqual({});
  });

  it("reports effective templates and merges/clones safely", () => {
    expect(getEffectiveAnnouncementTemplate("group5", "start", {})).toBe(
      "모둠 활동을 시작합니다. 5분 있습니다.",
    );
    expect(
      getEffectiveAnnouncementTemplate("group5", "start", {
        group5: { start: "{분}분 모둠!" },
      }),
    ).toBe("{분}분 모둠!");

    const base: AnnouncementOverrides = {
      group5: { start: "A", finish: "B" },
      cleanup2: { start: "C" },
    };
    const clone = cloneAnnouncementOverrides(base);
    clone.group5!.start = "바뀜";
    expect(base.group5!.start).toBe("A");

    const merged = mergeAnnouncementOverrides(base, {
      group5: { finish: "새 종료" },
      exam20: { start: "시험" },
    });
    // imported preset overrides replace the whole preset entry
    expect(merged).toEqual({
      group5: { finish: "새 종료" },
      cleanup2: { start: "C" },
      exam20: { start: "시험" },
    });
    expect(base.group5).toEqual({ start: "A", finish: "B" });
  });
});

describe("library export", () => {
  it("builds a versioned payload with only user sequences and overrides", () => {
    const exported = buildLibraryExport(
      { group5: { start: "시작!" } },
      [seqA, seqB],
      T0,
    );
    expect(exported).toEqual({
      format: LIBRARY_EXPORT_FORMAT,
      version: LIBRARY_EXPORT_VERSION,
      exportedAt: new Date(T0).toISOString(),
      announcements: { group5: { start: "시작!" } },
      sequences: [seqA, seqB],
      presets: [],
      milestones: [],
    });
    expect(libraryFilename(T0)).toBe("talking-timer-library-20261224.json");
    const json = serializeLibraryExport({}, [seqA], T0);
    expect(JSON.parse(json)).toMatchObject({
      format: "talking-timer-library",
      version: 3,
    });
  });

  it("includes presets, milestones, and settings in a full backup", () => {
    const exported = buildLibraryExport({}, [seqA], T0, {
      presets: [{ id: "user-abc", label: "받아쓰기", minutes: 10, kind: "focus" }],
      milestones: [{ id: "ms-1", secondsBeforeEnd: 180, text: "3분 남았습니다." }],
      settings: {
        ...DEFAULT_SETTINGS,
        theme: "dark",
        displaySize: "large",
      },
    });
    expect(exported.version).toBe(3);
    expect(exported.presets).toHaveLength(1);
    expect(exported.milestones).toHaveLength(1);
    expect(exported.settings?.theme).toBe("dark");
    expect(exported.settings?.displaySize).toBe("large");

    const parsed = success(parseLibraryJson(JSON.stringify(exported), []));
    expect(parsed.importedSettings).toBe(true);
    expect(parsed.settings).toEqual(exported.settings);
    expect(parsed.presets).toEqual(exported.presets);
    expect(parsed.milestones).toEqual(exported.milestones);
    expect(parsed.importedPresetCount).toBe(1);
    expect(parsed.importedMilestoneCount).toBe(1);
    expect(parsed.sourceVersion).toBe(3);
  });

  it("round-trips export → parse/merge", () => {
    const json = serializeLibraryExport(
      { group5: { start: "시작!", finish: "끝!" } },
      [seqA, seqB],
      T0,
    );
    const result = success(parseLibraryJson(json, []));
    expect(result.overrides).toEqual({
      group5: { start: "시작!", finish: "끝!" },
    });
    expect(result.sequences).toEqual([seqA, seqB]);
    expect(result.importedAnnouncementCount).toBe(1);
    expect(result.importedSequenceCount).toBe(2);
  });
});

describe("library import validation", () => {
  const validPayload = {
    format: LIBRARY_EXPORT_FORMAT,
    version: LIBRARY_EXPORT_VERSION,
    exportedAt: new Date(T0).toISOString(),
    announcements: { group5: { start: "새 시작" } },
    sequences: [seqA],
  };

  it("reports exact error messages for bad files", () => {
    const expectError = (result: ReturnType<typeof parseLibraryJson>, code: string) => {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe(code);
        expect(result.message).toBe(
          LIBRARY_IMPORT_ERROR_MESSAGES[code as keyof typeof LIBRARY_IMPORT_ERROR_MESSAGES],
        );
      }
    };

    expectError(parseLibraryJson("{not json", []), "json");
    expectError(parseLibraryJson("[]", []), "format");
    expectError(
      parseLibraryJson(JSON.stringify({ ...validPayload, format: "other" }), []),
      "format",
    );
    expectError(
      parseLibraryJson(JSON.stringify({ ...validPayload, version: 1 }), []),
      "version",
    );
    expectError(
      parseLibraryJson(JSON.stringify({ ...validPayload, version: 4 }), []),
      "version",
    );
    // Version 2 files (announcements + sequences only) are still supported.
    const legacy = success(
      parseLibraryJson(
        JSON.stringify({
          format: LIBRARY_EXPORT_FORMAT,
          version: 2,
          announcements: { group5: { start: "옛 파일" } },
          sequences: [seqA],
        }),
        [],
      ),
    );
    expect(legacy.sourceVersion).toBe(2);
    expect(legacy.overrides).toEqual({ group5: { start: "옛 파일" } });
    expect(legacy.presets).toEqual([]);
    expect(legacy.milestones).toEqual([]);
    expect(legacy.importedSettings).toBe(false);
    expectError(
      parseLibraryJson(
        JSON.stringify({ ...validPayload, announcements: {}, sequences: [] }),
        [],
      ),
      "empty",
    );
    expectError(
      parseLibraryJson(
        JSON.stringify({
          ...validPayload,
          announcements: {},
          sequences: [{ id: "bad", label: "", steps: [] }],
        }),
        [],
      ),
      "empty",
    );
    expectError(
      parseLibraryJson(
        JSON.stringify({
          ...validPayload,
          announcements: {},
          sequences: [{ ...seqA, builtIn: true }],
        }),
        [],
      ),
      "empty",
    );
    // valid overrides count even when all sequence entries are filtered out
    expect(
      success(
        parseLibraryJson(
          JSON.stringify({
            ...validPayload,
            sequences: [{ ...seqA, steps: [] }],
          }),
          [],
        ),
      ),
    ).toMatchObject({ importedSequenceCount: 0, importedAnnouncementCount: 1 });
  });

  it("rejects files larger than 256KB before parsing", () => {
    const huge = " ".repeat(MAX_LIBRARY_FILE_BYTES + 1);
    const result = parseLibraryJson(huge, []);
    expect(result).toMatchObject({ ok: false, code: "size" });
  });

  it("rejects when merging would exceed 20 user sequences", () => {
    const existing: SequenceTemplate[] = Array.from(
      { length: MAX_USER_SEQUENCES - 1 },
      (_, i) => ({
        id: `seq-existing-${i}`,
        label: `기존 ${i}`,
        builtIn: false,
        steps: [
          {
            id: `s-${i}`,
            presetId: "presentation3",
            label: "발표 3분",
            minutes: 3,
            kind: "focus",
          },
        ],
      }),
    );
    const result = validateAndMergeLibraryImport(
      {
        ...validPayload,
        announcements: {},
        sequences: [seqA, seqB],
      },
      existing,
    );
    expect(result).toMatchObject({ ok: false, code: "limit" });
  });

  it("merges by id: replaces matching sequences, appends new ones, replaces preset overrides", () => {
    const existing: SequenceTemplate[] = [
      seqA,
      {
        id: "seq-keep",
        label: "유지",
        builtIn: false,
        steps: [
          {
            id: "keep-step",
            presetId: "break10",
            label: "쉬는 시간 10분",
            minutes: 10,
            kind: "break",
          },
        ],
      },
    ];
    const existingOverrides: AnnouncementOverrides = {
      group5: { start: "옛 시작", finish: "옛 끝" },
      exam20: { start: "유지되는 시험" },
    };

    const result = success(
      validateAndMergeLibraryImport(
        {
          ...validPayload,
          sequences: [{ ...seqA, label: "바뀐 리듬 A" }, seqB],
        },
        existing,
      ),
    );
    expect(result.sequences.map((item) => item.id)).toEqual([
      "seq-a",
      "seq-keep",
      "seq-b",
    ]);
    expect(result.sequences[0]?.label).toBe("바뀐 리듬 A");
    expect(result.sequences[1]?.label).toBe("유지");
    expect(existing[0]?.label).toBe("리듬 A");

    const mergedOverrides = mergeAnnouncementOverrides(
      existingOverrides,
      result.overrides,
    );
    // group5 override replaced as a whole (old finish disappears), exam20 kept
    expect(mergedOverrides).toEqual({
      group5: { start: "새 시작" },
      exam20: { start: "유지되는 시험" },
    });
  });

  it("filters broken entries inside an otherwise valid file", () => {
    const result = success(
      validateAndMergeLibraryImport(
        {
          ...validPayload,
          announcements: { group5: { start: "   " }, exam20: { finish: "새 종료" } },
          sequences: [seqA, { broken: true }, { ...seqB, label: "" }],
        },
        [],
      ),
    );
    expect(result.importedAnnouncementCount).toBe(1);
    expect(result.importedSequenceCount).toBe(1);
    expect(result.sequences).toEqual([seqA]);
    expect(result.overrides).toEqual({ exam20: { finish: "새 종료" } });
  });

  it("rejects imports that would exceed preset or extra milestone limits", () => {
    const presets = Array.from({ length: MAX_USER_PRESETS }, (_, i) => ({
      id: `user-existing-${i}`,
      label: `기존 ${i}`,
      minutes: 5,
      kind: "focus" as const,
    }));
    const tooManyPresets = validateAndMergeLibraryImport(
      { ...validPayload, announcements: {}, sequences: [], presets: [{ id: "user-new", label: "새것", minutes: 3, kind: "focus" }] },
      [],
      presets,
    );
    expect(tooManyPresets).toMatchObject({ ok: false, code: "preset-limit" });

    const milestones = Array.from({ length: MAX_EXTRA_MILESTONES }, (_, i) => ({
      id: `ms-${i}`,
      secondsBeforeEnd: 60 + i,
      text: `${i}초 남았습니다.`,
    }));
    const tooManyMilestones = validateAndMergeLibraryImport(
      { ...validPayload, announcements: {}, sequences: [], milestones: [{ id: "ms-new", secondsBeforeEnd: 30, text: "30초 남았습니다." }] },
      [],
      [],
      milestones,
    );
    expect(tooManyMilestones).toMatchObject({ ok: false, code: "milestone-limit" });
  });
});

describe("serverless share codes", () => {
  it("round-trips a shared library without settings", () => {
    const code = encodeShareCode(
      { group5: { min1: "곧 끝나요!" } },
      [seqA],
      [{ id: "user-share1", label: "공유 프리셋", minutes: 7, kind: "break" }],
      [{ id: "ms-share", secondsBeforeEnd: 120, text: "2분 남았습니다." }],
      T0,
    );
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    const decoded = decodeShareCode(code);
    expect(decoded).toContain("talking-timer-library");
    expect(decoded).not.toContain("settings");

    const result = success(parseShareCode(code, []));
    expect(result.overrides).toEqual({ group5: { min1: "곧 끝나요!" } });
    expect(result.sequences).toEqual([seqA]);
    expect(result.presets).toHaveLength(1);
    expect(result.milestones).toHaveLength(1);
    expect(result.settings).toBeUndefined();
  });

  it("rejects malformed share codes", () => {
    expect(decodeShareCode("")).toBeNull();
    expect(decodeShareCode("not valid code!")).toBeNull();
    expect(decodeShareCode("a".repeat(MAX_SHARE_CODE_LENGTH + 1))).toBeNull();
    expect(parseShareCode("!!!", [])).toMatchObject({ ok: false, code: "format" });
    // Valid base64url that is not JSON
    expect(parseShareCode("bm90LWpzb24", [])).toMatchObject({ ok: false, code: "json" });
  });

  it("formats a readable import confirmation summary", () => {
    const result = success(
      parseLibraryJson(
        serializeLibraryExport(
          { group5: { start: "시작" } },
          [seqA],
          T0,
          { presets: [{ id: "user-a", label: "A", minutes: 3, kind: "focus" }], settings: { ...DEFAULT_SETTINGS } },
        ),
        [],
      ),
    );
    const summary = formatImportSummary(result);
    expect(summary).toContain("설정");
    expect(summary).toContain("문구 1개");
    expect(summary).toContain("나만의 프리셋 1개");
    expect(summary).toContain("수업 리듬 1개");
  });
});
