import { readFile } from "node:fs/promises";
import { expect, preparePage, readSpeech, test } from "./helpers";

const OVERRIDES_KEY = "talking-timer:v2:announcements";
const SEQUENCES_KEY = "talking-timer:v2:sequences";

test.describe("프리셋 문구 편집", () => {
  test("문구를 검증·저장·적용하고 {분}을 한국어 수사로 바꾸며 기본값으로 되돌린다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/#/settings");

    const presetSelect = page.locator("#announcement-preset-select");
    const start = page.locator("#announcement-start");
    const finish = page.locator("#announcement-finish");
    const startPreview = page.locator("#announcement-start-preview");
    const startError = page.locator("#announcement-start-error");
    const status = page.locator("#announcement-status");

    await expect(presetSelect).toHaveValue("presentation3");
    await expect(start).toHaveValue("3분 발표를 시작합니다.");
    await expect(finish).toHaveValue(
      "시간이 끝났습니다. 발표를 마쳐 주세요.",
    );
    await expect(startPreview).toHaveText(
      "미리보기: “3분 발표를 시작합니다.”",
    );
    await expect(page.locator("#announcement-start-count")).toHaveText("13/60");

    // Empty text is rejected on change and keeps the previous saved value.
    await start.fill("");
    await start.blur();
    await expect(startError).toBeVisible();
    await expect(startError).toHaveText(
      "문구를 입력해 주세요. 기본 문구로 되돌리려면 ‘기본 문구로’를 누르세요.",
    );
    await expect(start).toHaveAttribute("aria-invalid", "true");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), OVERRIDES_KEY),
    ).toBeNull();

    // Typing clears the error; blur commits.
    await start.fill("{분}분 발표, 시작합니다!");
    await expect(startError).toBeHidden();
    await expect(startPreview).toHaveText("미리보기: “삼분 발표, 시작합니다!”");
    await start.blur();
    await expect(status).toHaveText("저장됨");
    await expect(page.locator("#announcement-start-count")).toHaveText("15/60");

    // Over 60 characters is rejected even if set programmatically.
    await start.evaluate((element) => {
      const input = element as HTMLInputElement;
      input.value = "가".repeat(61);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await expect(startError).toHaveText("문구는 60자까지 입력할 수 있어요.");
    await expect(start).toHaveAttribute("aria-invalid", "true");

    // Restore a valid start + custom finish and check persisted overrides.
    await start.fill("{분}분 발표, 시작합니다!");
    await start.blur();
    await finish.fill("발표를 마쳐 주세요. 수고했어요.");
    await finish.blur();
    await expect(status).toHaveText("저장됨");
    await expect(finish).toHaveValue("발표를 마쳐 주세요. 수고했어요.");
    let stored = await page.evaluate((key) => {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    }, OVERRIDES_KEY);
    expect(stored).toEqual({
      presentation3: {
        start: "{분}분 발표, 시작합니다!",
        finish: "발표를 마쳐 주세요. 수고했어요.",
      },
    });

    // "기본 문구로" restores this preset only.
    await page.locator("#announcement-reset-btn").click();
    await expect(start).toHaveValue("3분 발표를 시작합니다.");
    await expect(finish).toHaveValue(
      "시간이 끝났습니다. 발표를 마쳐 주세요.",
    );
    await expect(status).toHaveText("기본 문구로 되돌렸어요.");
    expect(
      await page.evaluate((key) => {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
      }, OVERRIDES_KEY),
    ).toEqual({});

    // Editing the same text as the default stores nothing; reverting to the
    // default text removes a previously stored override for that field.
    await start.fill("{분}분 발표, 시작합니다!");
    await start.blur();
    await finish.fill("발표를 마쳐 주세요. 수고했어요.");
    await finish.blur();
    await start.fill("3분 발표를 시작합니다.");
    await start.blur();
    await expect(status).toHaveText("기본 문구를 쓰고 있어요.");
    stored = await page.evaluate((key) => {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    }, OVERRIDES_KEY);
    expect(stored).toEqual({
      presentation3: { finish: "발표를 마쳐 주세요. 수고했어요." },
    });
    await start.fill("{분}분 발표, 시작합니다!");
    await start.blur();

    // Edit another preset; switching back keeps per-preset values separate.
    await presetSelect.selectOption("group5");
    await expect(start).toHaveValue("모둠 활동을 시작합니다. 5분 있습니다.");
    await start.fill("{분}분 모둠 시작!");
    await start.blur();
    await expect(startPreview).toHaveText("미리보기: “오분 모둠 시작!”");
    await presetSelect.selectOption("presentation3");
    await expect(start).toHaveValue("{분}분 발표, 시작합니다!");
    await expect(finish).toHaveValue("발표를 마쳐 주세요. 수고했어요.");

    // Reload keeps the overrides in localStorage and in the editor.
    await page.reload();
    await expect(page.locator("#announcement-start")).toHaveValue(
      "{분}분 발표, 시작합니다!",
    );
    await expect(page.locator("#announcement-finish")).toHaveValue(
      "발표를 마쳐 주세요. 수고했어요.",
    );

    // The edited start/finish are used for captions and TTS.
    await page.getByRole("button", { name: "뒤로" }).click();
    await page.getByRole("button", { name: "발표 3분 시작" }).click();
    await expect(page.locator("#caption-text")).toHaveText(
      "삼분 발표, 시작합니다!",
    );
    expect((await readSpeech(page)).spoken).toEqual(["삼분 발표, 시작합니다!"]);
    await page.clock.fastForward(120_000);
    await expect(page.locator("#caption-text")).toHaveText("1분 남았습니다.");
    await page.clock.fastForward(60_000);
    await expect(page.locator("#caption-text")).toHaveText(
      "발표를 마쳐 주세요. 수고했어요.",
    );
    expect((await readSpeech(page)).spoken).toEqual([
      "삼분 발표, 시작합니다!",
      "1분 남았습니다.",
      "발표를 마쳐 주세요. 수고했어요.",
    ]);

    // A sequence's built-in step also uses the overridden start sentence.
    await page.getByRole("button", { name: "홈으로" }).click();
    await page.locator("#board-mode-sequences").click();
    await page
      .locator('[data-sequence-card="builtin-group-present-cleanup"]')
      .getByRole("button", { name: /시작/ })
      .click();
    await expect(page.locator("#caption-text")).toHaveText("오분 모둠 시작!");
    expect((await readSpeech(page)).spoken.at(-1)).toBe("오분 모둠 시작!");
  });

  test("한국어 음성이 없는 기기에서도 문구 편집·저장은 동작한다", async ({ page }) => {
    await preparePage(page, { speech: "empty", audio: false, clock: true });
    await page.goto("/#/settings");
    await page.clock.fastForward(1000);
    await expect(page.locator("[data-voice-notice]")).toBeVisible();
    await page.locator("#announcement-start").fill("시작합니다.");
    await page.locator("#announcement-start").blur();
    await expect(page.locator("#announcement-status")).toHaveText("저장됨");
    await expect(page.locator("[data-voice-notice]")).toBeVisible();
  });
});

test.describe("JSON 내보내기·가져오기", () => {
  const seedAnnouncements = {
    presentation3: {
      start: "{분}분 발표, 시작합니다!",
      finish: "발표를 마쳐 주세요. 수고했어요.",
    },
  };
  const seedSequences = [
    {
      id: "seq-exported",
      label: "가져온 리듬",
      builtIn: false,
      steps: [
        {
          id: "export-step-1",
          presetId: "group5",
          label: "모둠 5분",
          minutes: 5,
          kind: "focus",
        },
        {
          id: "export-step-2",
          presetId: "cleanup2",
          label: "정리 2분",
          minutes: 2,
          kind: "focus",
        },
      ],
    },
  ];

  test("내보낸 파일을 그대로 다시 가져와 문구와 사용자 리듬을 복원한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/#/settings");
    await page.evaluate(
      ({
        overrides,
        sequences,
        announcementsKey,
        sequencesKey,
      }: {
        overrides: unknown;
        sequences: unknown;
        announcementsKey: string;
        sequencesKey: string;
      }) => {
        localStorage.setItem(announcementsKey, JSON.stringify(overrides));
        localStorage.setItem(sequencesKey, JSON.stringify(sequences));
      },
      {
        overrides: seedAnnouncements,
        sequences: seedSequences,
        announcementsKey: OVERRIDES_KEY,
        sequencesKey: SEQUENCES_KEY,
      },
    );
    await page.reload();
    await expect(page.locator("#announcement-start")).toHaveValue(
      "{분}분 발표, 시작합니다!",
    );

    const downloadPromise = page.waitForEvent("download");
    await page.locator("#export-library-btn").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(
      /^talking-timer-library-\d{8}\.json$/,
    );
    const filePath = await download.path();
    expect(filePath).toBeTruthy();
    const exportedText = await readFile(filePath as string, "utf8");
    const parsed = JSON.parse(exportedText);
    expect(parsed).toMatchObject({
      format: "talking-timer-library",
      version: 3,
      announcements: seedAnnouncements,
      sequences: seedSequences,
    });
    expect(typeof parsed.exportedAt).toBe("string");
    expect(parsed.settings).toBeTruthy();
    await expect(page.locator("#library-message")).toHaveText(
      "JSON 파일을 내려받았어요.",
    );

    // Clear local library data (leave settings) and reload the settings view.
    await page.evaluate(
      ({ announcementsKey, sequencesKey }) => {
        localStorage.removeItem(announcementsKey);
        localStorage.removeItem(sequencesKey);
      },
      { announcementsKey: OVERRIDES_KEY, sequencesKey: SEQUENCES_KEY },
    );
    await page.reload();
    await expect(page.locator("#announcement-start")).toHaveValue(
      "3분 발표를 시작합니다.",
    );

    // Import the downloaded file.
    await page.locator("#import-library-input").setInputFiles({
      name: "talking-timer-library.json",
      mimeType: "application/json",
      buffer: Buffer.from(exportedText, "utf8"),
    });
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(page.locator("#confirm-dialog-title")).toHaveText("가져올까요?");
    await expect(page.locator("#confirm-dialog-message")).toHaveText(
      "설정, 문구 1개, 수업 리듬 1개를 가져옵니다. 같은 문구는 덮어쓰고, 같은 ID의 항목은 바꿔요.",
    );
    await dialog.getByRole("button", { name: "가져오기" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("[data-toast]")).toHaveText("가져왔어요.");
    await expect(page.locator("#library-message")).toHaveText("가져왔어요.");
    await expect(page.locator("#announcement-start")).toHaveValue(
      "{분}분 발표, 시작합니다!",
    );
    await expect(page.locator("#announcement-finish")).toHaveValue(
      "발표를 마쳐 주세요. 수고했어요.",
    );
    await expect(page.locator("#announcement-status")).toHaveText(
      "가져온 문구를 반영했어요.",
    );

    const sequences = await page.evaluate((key) => {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : [];
    }, SEQUENCES_KEY);
    expect(sequences).toEqual(seedSequences);

    // The imported rhythm shows up on Home.
    await page.getByRole("button", { name: "뒤로" }).click();
    await page.locator("#board-mode-sequences").click();
    const card = page.locator(".sequence-card").filter({ hasText: "가져온 리듬" });
    await expect(card).toBeVisible();
    await expect(card).toContainText("모둠 5분 → 정리 2분");
    await expect(card).toContainText("2단계 · 총 7분");

    // Importing the same file again overwrites in place (no duplicate card).
    await page.locator("#home-settings-btn").click();
    await page.locator("#import-library-input").setInputFiles({
      name: "talking-timer-library.json",
      mimeType: "application/json",
      buffer: Buffer.from(exportedText, "utf8"),
    });
    await dialog.getByRole("button", { name: "가져오기" }).click();
    await expect(dialog).toBeHidden();
    await page.getByRole("button", { name: "뒤로" }).click();
    await page.locator("#board-mode-sequences").click();
    await expect(
      page.locator(".sequence-card").filter({ hasText: "가져온 리듬" }),
    ).toHaveCount(1);
  });

  test("손상된 JSON, 다른 형식·버전, 빈 파일, 큰 파일은 이유를 알려 주고 거부한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/#/settings");

    const message = page.locator("#library-message");
    const dialog = page.getByRole("dialog");
    const upload = async (name: string, content: string) => {
      await page.locator("#import-library-input").setInputFiles({
        name,
        mimeType: "application/json",
        buffer: Buffer.from(content, "utf8"),
      });
    };

    await upload("broken.json", "{not json");
    await expect(message).toHaveText("JSON 파일을 읽을 수 없어요.");
    await expect(message).toHaveClass(/settings-message--error/);
    await expect(dialog).toBeHidden();

    await upload(
      "other.json",
      JSON.stringify({ format: "other-app", version: 2, announcements: {}, sequences: [] }),
    );
    await expect(message).toHaveText(
      "말하는 교실 타이머에서 내보낸 파일이 아니에요.",
    );

    await upload(
      "old.json",
      JSON.stringify({
        format: "talking-timer-library",
        version: 1,
        announcements: {},
        sequences: [],
      }),
    );
    await expect(message).toHaveText(
      "지원하지 않는 파일 버전이에요. (v2·v3 지원)",
    );

    await upload(
      "empty.json",
      JSON.stringify({
        format: "talking-timer-library",
        version: 2,
        announcements: {},
        sequences: [],
      }),
    );
    await expect(message).toHaveText(
      "가져올 수 있는 내용이 없어요.",
    );

    await upload("huge.json", " ".repeat(256 * 1024 + 10));
    await expect(message).toHaveText(
      "파일이 너무 커요. 256KB 이하의 JSON 파일만 가져올 수 있어요.",
    );
    await expect(dialog).toBeHidden();
    // Nothing was written by failed imports.
    expect(
      await page.evaluate((key) => localStorage.getItem(key), SEQUENCES_KEY),
    ).toBeNull();
    expect(
      await page.evaluate((key) => localStorage.getItem(key), OVERRIDES_KEY),
    ).toBeNull();
  });

  test("가져오기 확인 모달에서 취소하면 기존 데이터를 바꾸지 않는다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/#/settings");
    await page.locator("#import-library-input").setInputFiles({
      name: "library.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          format: "talking-timer-library",
          version: 2,
          announcements: { group5: { start: "가져온 시작" } },
          sequences: [],
        }),
        "utf8",
      ),
    });
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(page.locator("#confirm-dialog-message")).toHaveText(
      "문구 1개를 가져옵니다. 같은 문구는 덮어쓰고, 같은 ID의 항목은 바꿔요.",
    );
    await dialog.getByRole("button", { name: "취소" }).click();
    await expect(dialog).toBeHidden();
    expect(
      await page.evaluate((key) => localStorage.getItem(key), OVERRIDES_KEY),
    ).toBeNull();
    await expect(page.locator("#announcement-start")).toHaveValue(
      "3분 발표를 시작합니다.",
    );
  });
});
