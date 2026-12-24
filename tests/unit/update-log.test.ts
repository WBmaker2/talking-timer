import { describe, expect, it } from "vitest";
import { parseUpdateLog } from "../../src/ui/update-log";

describe("parseUpdateLog", () => {
  it("parses dated sections, bullets, and nested sub-bullets", () => {
    const markdown = `# 업데이트 내역

## 2026-12-25

- 두 번째 날 항목
  - 세부 내용 하나
  - 세부 내용 둘

## 2026-12-24

- 첫날 항목
  - 첫 세부 내용
`;
    expect(parseUpdateLog(markdown)).toEqual([
      {
        date: "2026-12-25",
        items: [
          {
            text: "두 번째 날 항목",
            subitems: ["세부 내용 하나", "세부 내용 둘"],
          },
        ],
      },
      {
        date: "2026-12-24",
        items: [{ text: "첫날 항목", subitems: ["첫 세부 내용"] }],
      },
    ]);
  });

  it("ignores text before the first heading, blank lines, and bad dates", () => {
    const markdown = `intro text
- ignored bullet

## not-a-date
- ignored

## 2026-12-24
- kept
continuation line
`;
    expect(parseUpdateLog(markdown)).toEqual([
      { date: "2026-12-24", items: [{ text: "kept", subitems: [] }] },
    ]);
  });

  it("handles CRLF input and empty documents", () => {
    expect(parseUpdateLog("")).toEqual([]);
    expect(parseUpdateLog("## 2026-12-24\r\n- 항목\r\n  - 세부\r\n")).toEqual([
      { date: "2026-12-24", items: [{ text: "항목", subitems: ["세부"] }] },
    ]);
  });
});
