import { describe, expect, it } from "vitest";
import {
  LIBRARY_EXPORT_FORMAT,
  LIBRARY_EXPORT_VERSION,
  LIBRARY_IMPORT_ERROR_MESSAGES,
  MAX_LIBRARY_FILE_BYTES,
  buildLibraryExport,
  cloneAnnouncementOverrides,
  getEffectiveAnnouncementTemplate,
  libraryFilename,
  mergeAnnouncementOverrides,
  parseLibraryJson,
  sanitizeAnnouncementOverrides,
  serializeLibraryExport,
  validateAndMergeLibraryImport,
} from "../../src/domain/library";
import { MAX_USER_SEQUENCES } from "../../src/domain/sequences";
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
    });
    expect(libraryFilename(T0)).toBe("talking-timer-library-20261224.json");
    const json = serializeLibraryExport({}, [seqA], T0);
    expect(JSON.parse(json)).toMatchObject({
      format: "talking-timer-library",
      version: 2,
    });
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
      parseLibraryJson(JSON.stringify({ ...validPayload, version: 3 }), []),
      "version",
    );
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
});
