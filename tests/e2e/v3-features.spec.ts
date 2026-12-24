import {
  START_TIME,
  endLastSpeech,
  expect,
  preparePage,
  readAudio,
  readSpeech,
  seedSettings,
  setDocumentVisibility,
  test,
} from "./helpers";

const PRESETS_KEY = "talking-timer:v2:presets";

test.describe("타이머 시간 조절과 종료 후 연장", () => {
  test("+5분·−1분(버튼·단축키·일시정지)과 종료 후 1분 더·5분 더가 동작한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/");
    await page.clock.pauseAt(START_TIME + 60_000);
    await page.getByRole("button", { name: "발표 3분 시작" }).click();
    await expect(page.locator("#timer-time")).toHaveText("03:00");

    await page.locator("#add-five-btn").click();
    await expect(page.locator("#timer-time")).toHaveText("08:00");
    await expect(page.locator("#ledger-planned")).toHaveText("08:00");

    await page.locator("#sub-minute-btn").click();
    await expect(page.locator("#timer-time")).toHaveText("07:00");
    // Cutting a minute never changes the planned total.
    await expect(page.locator("#ledger-planned")).toHaveText("08:00");
    await expect(page.locator("[data-toast]")).toHaveText("1분 줄였어요.");

    await page.keyboard.press("-");
    await expect(page.locator("#timer-time")).toHaveText("06:00");

    await page.getByRole("button", { name: "일시정지" }).click();
    await page.locator("#sub-minute-btn").click();
    await expect(page.locator("#timer-time")).toHaveText("05:00");
    await page.clock.fastForward(30_000);
    await expect(page.locator("#timer-time")).toHaveText("05:00");
    await page.getByRole("button", { name: "계속하기" }).click();

    // Leave this timer and finish a short one to try the finish extensions.
    await page.getByRole("button", { name: "그만두기" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "그만두기" }).click();
    await expect(page).toHaveURL(/#\/home$/);

    await page.getByRole("button", { name: "정리 2분 시작" }).click();
    await page.clock.fastForward(120_000);
    await expect(page.locator("#finish-headline")).toBeVisible();
    await expect(page.locator("#extend-1-btn")).toBeVisible();
    await expect(page.locator("#extend-5-btn")).toBeVisible();

    await page.locator("#extend-1-btn").click();
    await expect(page.locator("#timer-time")).toHaveText("01:00");
    await expect(page.locator("#caption-text")).toHaveText("1분 더 드립니다.");
    await expect(page.locator("#finish-headline")).toBeHidden();
    expect((await readSpeech(page)).spoken.at(-1)).toBe("1분 더 드립니다.");
    await page.clock.fastForward(60_000);
    await expect(page.locator("#finish-headline")).toBeVisible();

    await page.locator("#extend-5-btn").click();
    await expect(page.locator("#timer-time")).toHaveText("05:00");
    await expect(page.locator("#caption-text")).toHaveText("5분 더 드립니다.");
    // Guidance works again on the extended run (1-minute notice at 01:00).
    await page.clock.fastForward(240_000);
    await expect(page.locator("#timer-time")).toHaveText("01:00");
    await expect(page.locator("#caption-text")).toHaveText("1분 남았습니다.");
    await page.clock.fastForward(60_000);
    await expect(page.locator("#finish-headline")).toBeVisible();
  });
});

test.describe("수업 리듬 전체 시간·반복·완료 요약", () => {
  test("단계 반복과 전체 남은 시간, 이전 단계, 단계별 완료 요약이 동작한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/");
    await page.locator("#board-mode-sequences").click();
    await page.locator("#new-sequence-btn").click();
    const dialog = page.locator("dialog.sequence-editor-dialog");
    await dialog.locator("#seq-name").fill("반복 리듬");
    // Repeat validation first.
    await dialog.locator("#seq-add-repeat").fill("13");
    await dialog.locator("#seq-add-step").click();
    await expect(dialog.locator("#seq-add-error")).toHaveText(
      "반복은 1~12 사이의 정수로 입력해 주세요.",
    );
    await expect(dialog.locator(".seq-step")).toHaveCount(0);

    await dialog.locator("#seq-add-repeat").fill("2");
    await dialog.locator("#seq-add-preset").selectOption("group5");
    await dialog.locator("#seq-add-step").click();
    await expect(dialog.locator(".seq-step")).toHaveCount(1);
    await expect(dialog.locator(".seq-step").first()).toContainText("2번 반복");
    // The repeat input resets to 1 after adding.
    await expect(dialog.locator("#seq-add-repeat")).toHaveValue("1");

    await dialog.locator("#seq-add-preset").selectOption("cleanup2");
    await dialog.locator("#seq-add-step").click();
    await expect(dialog.locator(".seq-step")).toHaveCount(2);
    await dialog.locator("#seq-save").click();
    await expect(dialog).toBeHidden();

    const card = page.locator(".sequence-card").filter({ hasText: "반복 리듬" });
    await expect(card).toContainText("모둠 5분 ×2 → 정리 2분");
    await expect(card).toContainText("2단계 · 총 12분");
    await card.getByRole("button", { name: /시작/ }).click();

    await expect(page.locator("#timer-kicker")).toHaveText(
      "수업 리듬 · 반복 리듬 · 1/2 단계 · 반복 1/2",
    );
    await expect(page.locator("#sequence-total")).toContainText(
      "전체 남은 시간 12:00",
    );
    await expect(page.locator("#sequence-total")).toContainText("종료 예정 14:12");

    // "]" skips to the next repeat of the same step.
    await page.keyboard.press("]");
    await expect(page.locator("#timer-kicker")).toHaveText(
      "수업 리듬 · 반복 리듬 · 1/2 단계 · 반복 2/2",
    );
    await expect(page.locator("#timer-time")).toHaveText("05:00");
    await expect(page.locator("#sequence-total")).toContainText(
      "전체 남은 시간 07:00",
    );
    await expect(page.locator("#prev-step-btn")).toBeVisible();

    // "[" goes back to the previous repeat after confirmation.
    await page.keyboard.press("[");
    const confirm = page.getByRole("dialog");
    await expect(page.locator("#confirm-dialog-title")).toHaveText(
      "이전 단계를 처음부터 다시 시작할까요?",
    );
    await expect(page.locator("#confirm-dialog-message")).toContainText(
      "1/2번째 반복",
    );
    await confirm.getByRole("button", { name: "이전 단계" }).click();
    await expect(page.locator("#timer-kicker")).toHaveText(
      "수업 리듬 · 반복 리듬 · 1/2 단계 · 반복 1/2",
    );
    await expect(page.locator("#timer-time")).toHaveText("05:00");

    // First repeat finishes naturally → interstitial for the second repeat.
    await page.clock.fastForward(300_000);
    await expect(
      page.getByRole("heading", { name: "다음: 모둠 5분" }),
    ).toBeVisible();
    await expect(page.locator("#sequence-total")).toContainText(
      /전체 남은 시간 07:0\d/,
    );
    await expect(page.locator("#interstitial-countdown")).toHaveText(
      "3초 뒤 자동으로 시작합니다.",
    );
    await page.clock.fastForward(3_000);
    await expect(page.locator("#timer-kicker")).toHaveText(
      "수업 리듬 · 반복 리듬 · 1/2 단계 · 반복 2/2",
    );
    await expect(page.locator("#timer-time")).toHaveText("05:00");

    // Second repeat finishes → next step starts via 바로 시작.
    await page.clock.fastForward(300_000);
    await expect(
      page.getByRole("heading", { name: "다음: 정리 2분" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "바로 시작" }).click();
    await expect(page.locator("#timer-kicker")).toHaveText(
      "수업 리듬 · 반복 리듬 · 2/2 단계",
    );
    await expect(page.locator("#timer-time")).toHaveText("02:00");

    await page.clock.fastForward(120_000);
    await expect(
      page.getByRole("heading", { name: "수업 리듬을 마쳤어요!" }),
    ).toBeVisible();

    const summary = page.locator("#finish-summary");
    await expect(summary).toBeVisible();
    await expect(summary.locator(".finish-summary__row")).toHaveCount(3);
    await expect(summary).toContainText("모둠 5분 (1/2)");
    await expect(summary).toContainText("모둠 5분 (2/2)");
    await expect(summary).toContainText("정리 2분");
    await expect(summary).toContainText("총 실제 12분 · 계획 12분");
  });

  test("수동 대기(0초)에서는 단계가 끝나도 저절로 넘어가지 않고 ‘바로 시작’을 기다린다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: false, clock: true });
    await seedSettings(page, { sequenceTransitionSeconds: 0, wakeLock: false });
    await page.goto("/#/settings");
    await expect(page.getByLabel("수업 리듬 다음 단계 대기")).toHaveValue("0");
    await page.getByRole("button", { name: "뒤로" }).click();
    await page.locator("#board-mode-sequences").click();
    await page
      .locator('[data-sequence-card="builtin-exam-cleanup"]')
      .getByRole("button", { name: /시작/ })
      .click();
    await expect(page.locator("#timer-time")).toHaveText("20:00");

    await page.clock.fastForward(20 * 60_000);
    await expect(
      page.getByRole("heading", { name: "다음: 정리 2분" }),
    ).toBeVisible();
    await expect(page.locator("#interstitial-countdown")).toHaveText(
      "준비되면 ‘바로 시작’을 누르세요.",
    );
    await page.clock.fastForward(30_000);
    // Still parked on stage 1 — no automatic start.
    await expect(page.locator("#timer-preset-label")).toHaveText("지필 20분");
    await expect(page.locator("#timer-status-text")).toHaveText("다음 단계");

    await page.getByRole("button", { name: "바로 시작" }).click();
    await expect(page.locator("#timer-preset-label")).toHaveText("정리 2분");
    await expect(page.locator("#timer-time")).toHaveText("02:00");
  });

  test("편집 모달에서 드래그로 단계 순서를 바꾼다", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "HTML5 drag-and-drop is exercised on Chromium");
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/");
    await page.locator("#board-mode-sequences").click();
    await page.locator("#new-sequence-btn").click();
    const dialog = page.locator("dialog.sequence-editor-dialog");
    await dialog.locator("#seq-name").fill("드래그 리듬");
    await dialog.locator("#seq-add-step").click(); // 발표 3분
    await dialog.locator("#seq-add-preset").selectOption("group5");
    await dialog.locator("#seq-add-step").click(); // 모둠 5분
    await dialog.locator("#seq-add-preset").selectOption("cleanup2");
    await dialog.locator("#seq-add-step").click(); // 정리 2분
    await expect(dialog.locator(".seq-step")).toHaveCount(3);
    await expect(dialog.locator(".seq-step").nth(0)).toContainText("발표 3분");

    // Drag the third step (정리 2분) onto the first row.
    await dialog
      .locator(".seq-step")
      .nth(2)
      .dragTo(dialog.locator(".seq-step").nth(0));
    await expect(dialog.locator(".seq-step").nth(0)).toContainText("정리 2분");
    await expect(dialog.locator(".seq-step").nth(1)).toContainText("발표 3분");
    await expect(dialog.locator(".seq-step").nth(2)).toContainText("모둠 5분");

    await dialog.locator("#seq-save").click();
    await expect(dialog).toBeHidden();
    const card = page.locator(".sequence-card").filter({ hasText: "드래그 리듬" });
    await expect(card).toContainText("정리 2분 → 발표 3분 → 모둠 5분");
  });
});

test.describe("나만의 프리셋", () => {
  test("만들기·검증·순서 변경·홈 타일·최근 사용·편집·삭제가 동작한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: false, clock: true });
    await page.goto("/#/settings");

    await page.locator("#new-preset-btn").click();
    const dialog = page.locator("dialog.preset-editor-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("#preset-editor-title")).toHaveText("프리셋 만들기");

    // Empty name is rejected.
    await dialog.locator("#preset-save").click();
    await expect(dialog.locator("#preset-name-error")).toHaveText(
      "프리셋 이름은 1~20자로 입력해 주세요.",
    );
    // Out-of-range minutes are rejected.
    await dialog.locator("#preset-name").fill("받아쓰기");
    await dialog.locator("#preset-minutes").fill("181");
    await dialog.locator("#preset-save").click();
    await expect(dialog.locator("#preset-minutes-error")).toHaveText(
      "시간은 1~180 사이의 정수로 입력해 주세요.",
    );
    await dialog.locator("#preset-minutes").fill("10");
    await dialog.locator("#preset-save").click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("[data-toast]")).toHaveText("프리셋을 저장했어요.");
    await expect(page.locator("#user-preset-list .preset-row")).toHaveCount(1);
    await expect(page.locator("#user-preset-count")).toHaveText("내 프리셋 1/12");

    // Second preset (break kind), then reorder it above the first.
    await page.locator("#new-preset-btn").click();
    await dialog.locator("#preset-name").fill("단어 시험");
    await dialog.locator("#preset-minutes").fill("7");
    await dialog.locator("#preset-kind").selectOption("break");
    await dialog.locator("#preset-save").click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("#user-preset-list .preset-row")).toHaveCount(2);
    await expect(page.locator("#user-preset-list")).toContainText("7분 · 휴식");

    await page.getByRole("button", { name: "단어 시험 위로 이동" }).click();
    await expect(page.locator("#user-preset-list .preset-row").first()).toContainText(
      "단어 시험",
    );
    // The moved row is now first, so its "up" button is hidden and focus lands on "down".
    await expect(page.getByRole("button", { name: "단어 시험 아래로 이동" })).toBeFocused();

    // Home tiles: built-ins 01–05, user presets 06–07, custom last (08).
    await page.getByRole("button", { name: "뒤로" }).click();
    await expect(page).toHaveURL(/#\/home$/);
    const wordTile = page.locator("[data-user-preset-id]").filter({ hasText: "단어 시험" });
    await expect(wordTile).toBeVisible();
    await expect(page.locator("#custom-form .tile-index")).toHaveText("08");

    await wordTile.click();
    await expect(page.locator("#timer-preset-label")).toHaveText("단어 시험");
    await expect(page.locator("#timer-time")).toHaveText("07:00");
    await expect(page.locator("#timer-status-detail")).toHaveText("휴식 타이머");
    await expect(page.locator("#caption-text")).toHaveText(
      "칠분 타이머를 시작합니다.",
    );

    // Abandon → recent chip keeps the preset label; reload persists everything.
    await page.getByRole("button", { name: "그만두기" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "그만두기" }).click();
    const chip = page.getByRole("button", { name: "최근 사용: 단어 시험 시작" });
    await expect(chip).toBeVisible();
    await page.reload();
    await expect(page.locator("[data-user-preset-id]")).toHaveCount(2);
    await chip.click();
    await expect(page.locator("#timer-preset-label")).toHaveText("단어 시험");
    await expect(page.locator("#timer-time")).toHaveText("07:00");

    // Home Space quick-starts the most recent preset (the user preset).
    await page.getByRole("button", { name: "그만두기" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "그만두기" }).click();
    await expect(page).toHaveURL(/#\/home$/);
    await page.keyboard.press("Space");
    await expect(page.locator("#timer-preset-label")).toHaveText("단어 시험");

    // Edit and delete from Settings.
    await page.locator("#timer-settings-btn").click();
    await page.getByRole("button", { name: "단어 시험 편집" }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("#preset-editor-title")).toHaveText("프리셋 편집");
    await dialog.locator("#preset-name").fill("단어 시험 2");
    await dialog.locator("#preset-save").click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("#user-preset-list")).toContainText("단어 시험 2");

    await page.getByRole("button", { name: "받아쓰기 삭제" }).click();
    const confirm = page.getByRole("dialog");
    await expect(page.locator("#confirm-dialog-title")).toHaveText(
      "프리셋을 삭제할까요?",
    );
    await expect(page.locator("#confirm-dialog-message")).toContainText("받아쓰기");
    await confirm.getByRole("button", { name: "삭제" }).click();
    await expect(confirm).toBeHidden();
    await expect(page.locator("#user-preset-list .preset-row")).toHaveCount(1);
    const stored = await page.evaluate((key) => {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : [];
    }, PRESETS_KEY);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ label: "단어 시험 2", minutes: 7, kind: "break" });
  });
});

test.describe("문구 5종과 추가 알림 시점", () => {
  test("5분·1분·10초 전 문구와 사용자 지정 문구, 임의 알림 시점을 편집·적용한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/#/settings");

    // Override the 1-minute sentence of a built-in preset.
    await page.locator("#announcement-preset-select").selectOption("presentation3");
    await page.locator("#announcement-min1").fill("1분 남았어요! 마무리!");
    await page.locator("#announcement-min1").blur();
    await expect(page.locator("#announcement-status")).toHaveText("저장됨");
    await expect(page.locator("#announcement-min1-preview")).toHaveText(
      "미리보기: “1분 남았어요! 마무리!”",
    );
    await expect(page.locator("#announcement-min1-count")).toHaveText("13/60");

    // Custom timer sentences are editable too and apply to user presets.
    await page.locator("#announcement-preset-select").selectOption("custom");
    await expect(page.locator("#announcement-start")).toHaveValue(
      "{분}분 타이머를 시작합니다.",
    );
    await page.locator("#announcement-start").fill("{분}분 집중 시작!");
    await page.locator("#announcement-start").blur();
    await expect(page.locator("#announcement-start-preview")).toHaveText(
      "미리보기: “이십오분 집중 시작!”",
    );

    let stored = await page.evaluate(() => {
      const raw = localStorage.getItem("talking-timer:v2:announcements");
      return raw ? JSON.parse(raw) : {};
    });
    expect(stored).toEqual({
      presentation3: { min1: "1분 남았어요! 마무리!" },
      custom: { start: "{분}분 집중 시작!" },
    });

    // Extra milestone: 3 minutes before the end with custom text.
    const amount = page.locator("#milestone-amount");
    const unit = page.locator("#milestone-unit");
    const text = page.locator("#milestone-text");
    const addButton = page.locator("#milestone-add-btn");
    const addMilestone = async (value: string, unitValue: "min" | "sec", label?: string) => {
      await amount.fill(value);
      await unit.selectOption(unitValue);
      await text.fill(label ?? "");
      await addButton.click();
    };

    await addMilestone("3", "min", "3분 남았습니다. 마무리!");
    await expect(page.locator("#milestone-list .milestone-row")).toHaveCount(1);
    await expect(page.locator("#milestone-list")).toContainText("3분 전");
    await expect(page.locator("#milestone-list")).toContainText(
      "3분 남았습니다. 마무리!",
    );

    await addMilestone("30", "sec");
    await expect(page.locator("#milestone-list .milestone-row")).toHaveCount(2);
    await expect(page.locator("#milestone-list")).toContainText("30초 전");
    await expect(page.locator("#milestone-list")).toContainText(
      "30초 남았습니다.",
    );

    // Validation: out-of-range offsets are rejected.
    await amount.fill("0");
    await unit.selectOption("sec");
    await addButton.click();
    await expect(page.locator("#milestone-error")).toHaveText(
      "알림 시점은 5초에서 60분 사이로 정해 주세요.",
    );
    await expect(page.locator("#milestone-list .milestone-row")).toHaveCount(2);

    // Delete the 30-second milestone and re-add it.
    await page.getByRole("button", { name: "30초 전 알림 삭제" }).click();
    await expect(page.locator("#milestone-list .milestone-row")).toHaveCount(1);
    await expect(page.locator("[data-toast]")).toHaveText("알림 시점을 삭제했어요.");
    await addMilestone("30", "sec");
    await expect(page.locator("#milestone-list .milestone-row")).toHaveCount(2);

    // Run 모둠 5분 and check every extra milestone and the overridden caption.
    await page.getByRole("button", { name: "뒤로" }).click();
    await page.getByRole("button", { name: "모둠 5분 시작" }).click();
    await expect(page.locator("#caption-text")).toHaveText(
      "모둠 활동을 시작합니다. 5분 있습니다.",
    );

    await page.clock.fastForward(120_000); // 3 minutes left
    await expect(page.locator("#caption-text")).toHaveText(
      "3분 남았습니다. 마무리!",
    );
    await page.clock.fastForward(60_000); // 2 minutes left → nothing due
    await page.clock.fastForward(60_000); // 1 minute left
    await expect(page.locator("#caption-text")).toHaveText(
      "1분 남았습니다. 정리할 준비를 해 주세요.",
    );
    await page.clock.fastForward(30_000); // 30 seconds left
    await expect(page.locator("#caption-text")).toHaveText("30초 남았습니다.");
    await page.clock.fastForward(30_000); // finish
    await expect(page.locator("#caption-text")).toHaveText(
      "모둠 활동 시간이 끝났습니다.",
    );
    expect((await readSpeech(page)).spoken).toEqual([
      "모둠 활동을 시작합니다. 5분 있습니다.",
      "3분 남았습니다. 마무리!",
      "1분 남았습니다. 정리할 준비를 해 주세요.",
      "30초 남았습니다.",
      "모둠 활동 시간이 끝났습니다.",
    ]);

    // The overridden 1-minute sentence of 발표 3분 is used too.
    await page.getByRole("button", { name: "홈으로" }).click();
    await page.getByRole("button", { name: "발표 3분 시작" }).click();
    await page.clock.fastForward(120_000);
    await expect(page.locator("#caption-text")).toHaveText("1분 남았어요! 마무리!");
    expect((await readSpeech(page)).spoken.at(-1)).toBe("1분 남았어요! 마무리!");

    // Custom start override applies to the user-defined custom timer.
    await page.getByRole("button", { name: "그만두기" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "그만두기" }).click();
    await page.locator("#custom-minutes").fill("25");
    await page.locator("#custom-form").getByRole("button", { name: "시작" }).click();
    await expect(page.locator("#caption-text")).toHaveText("이십오분 집중 시작!");
  });
});

test.describe("채널별 볼륨·시스템 테마·큰 글자", () => {
  test("음성·차임 볼륨, 시스템 테마 따르기, 글자 크기와 리듬 대기 시간을 저장·적용한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/#/settings");

    const setRange = async (selector: string, value: number) => {
      await page.locator(selector).evaluate((element, nextValue) => {
        const input = element as HTMLInputElement;
        input.value = String(nextValue);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }, value);
    };

    await setRange("#set-speechVolume", 40);
    await expect(page.locator("#output-speechVolume")).toHaveText("40%");
    await page.locator("#preview-voice-btn").click();
    expect((await readSpeech(page)).last?.volume).toBeCloseTo(0.4, 5);

    await setRange("#set-chimeVolume", 30);
    await expect(page.locator("#output-chimeVolume")).toHaveText("30%");
    const saved = await page.evaluate(() => {
      const raw = localStorage.getItem("talking-timer:v2:settings");
      return raw ? JSON.parse(raw) : {};
    });
    expect(saved).toMatchObject({ speechVolume: 40, chimeVolume: 30 });

    // System theme following reacts to prefers-color-scheme changes.
    await page.emulateMedia({ colorScheme: "dark" });
    await page.getByRole("switch", { name: "시스템 테마 따르기" }).check();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.emulateMedia({ colorScheme: "light" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByRole("switch", { name: "시스템 테마 따르기" }).uncheck();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.emulateMedia({ colorScheme: "light" });

    // Large display + sequence transition setting persist across a reload.
    await page.getByLabel("글자 크기").selectOption("large");
    await expect(page.locator("html")).toHaveClass(/display-large/);
    await page.getByLabel("수업 리듬 다음 단계 대기").selectOption("5");
    await page.reload();
    await expect(page.getByLabel("글자 크기")).toHaveValue("large");
    await expect(page.getByLabel("수업 리듬 다음 단계 대기")).toHaveValue("5");
    await expect(page.locator("html")).toHaveClass(/display-large/);

    // The large option really makes the timer digits bigger.
    await page.getByRole("button", { name: "뒤로" }).click();
    await page.getByRole("button", { name: "모둠 5분 시작" }).click();
    await expect(page.locator("#timer-time")).toHaveText("05:00");
    const largeSize = await page
      .locator("#timer-time")
      .evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
    await page.locator("#timer-settings-btn").click();
    await page.getByLabel("글자 크기").selectOption("normal");
    await page.getByRole("button", { name: "뒤로" }).click();
    await expect(page.locator("#timer-time")).toHaveText("05:00");
    const normalSize = await page
      .locator("#timer-time")
      .evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
    expect(largeSize).toBeGreaterThan(normalSize);
  });
});

test.describe("차임 순서·집중 소리 더킹·TTS 실패 대응", () => {
  test("차임은 음성 안내가 끝난 뒤 울리고, 집중 소리는 안내 중에 작아졌다가 돌아온다", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const w = window as any;
      w.__gainRamps = [];
      const proto = w.AudioParam?.prototype;
      if (!proto || typeof proto.linearRampToValueAtTime !== "function") return;
      const original = proto.linearRampToValueAtTime;
      proto.linearRampToValueAtTime = function (
        this: unknown,
        value: number,
        time: number,
      ) {
        w.__gainRamps.push(value);
        return original.call(this, value, time);
      };
    });
    await preparePage(page, {
      speech: "ko",
      audio: true,
      clock: true,
      speechAutoEnd: false,
    });
    await seedSettings(page, { focusSound: "pink", focusVolume: 40, wakeLock: false });
    await page.goto("/");
    await page.getByRole("button", { name: "정리 2분 시작" }).click();
    await expect(page.locator("#timer-time")).toHaveText("02:00");

    const speech = await readSpeech(page);
    expect(speech.spoken).toEqual(["정리 시간을 시작합니다. 2분 있습니다."]);
    const baseGain = Math.pow(0.4, 1.4) * 0.4;
    const duckedGain = baseGain * 0.3;
    const readRamps = async (): Promise<number[]> =>
      page.evaluate(() => (window as any).__gainRamps as number[]);

    let ramps = await readRamps();
    expect(ramps.some((value) => Math.abs(value - duckedGain) < 0.001)).toBe(true);
    await endLastSpeech(page);
    ramps = await readRamps();
    expect(ramps.some((value) => Math.abs(value - baseGain) < 0.001)).toBe(true);

    // Finish: voice first, chime only after the sentence ends.
    await page.clock.fastForward(120_000);
    await expect(page.locator("#finish-headline")).toBeVisible();
    expect((await readSpeech(page)).spoken.at(-1)).toBe(
      "정리 시간이 끝났습니다.",
    );
    expect((await readAudio(page)).oscillatorsStarted).toBe(0);
    await endLastSpeech(page);
    await expect
      .poll(async () => (await readAudio(page)).oscillatorsStarted)
      .toBe(4);

    // Fallback: if the engine never reports the end, the chime still fires.
    await page.getByRole("button", { name: "다시 하기" }).click();
    await expect(page.locator("#timer-time")).toHaveText("02:00");
    await endLastSpeech(page); // finish the start sentence
    await page.clock.fastForward(120_000);
    await expect(page.locator("#finish-headline")).toBeVisible();
    expect((await readAudio(page)).oscillatorsStarted).toBe(4);
    await page.clock.fastForward(15_000);
    expect((await readAudio(page)).oscillatorsStarted).toBe(8);

    // Speech errors release the chime immediately.
    await page.getByRole("button", { name: "다시 하기" }).click();
    await expect(page.locator("#timer-time")).toHaveText("02:00");
    await page.evaluate(() => {
      (window as any).__speechRuntime?.lastUtterance?.onerror?.({ type: "error" });
    });
    await page.clock.fastForward(120_000);
    await expect(page.locator("#finish-headline")).toBeVisible();
    expect((await readAudio(page)).oscillatorsStarted).toBe(8);
    await page.evaluate(() => {
      (window as any).__speechRuntime?.lastUtterance?.onerror?.({ type: "error" });
    });
    expect((await readAudio(page)).oscillatorsStarted).toBe(12);
  });
});

test.describe("백그라운드 종료 알림", () => {
  test("권한을 허용하면 숨겨진 탭에서 끝난 타이머를 브라우저 알림으로 알려준다", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const w = window as any;
      w.__notifications = [];
      class FakeNotification {
        static permission = "default";
        static requestPermission = async () => {
          FakeNotification.permission = "granted";
          return "granted";
        };
        onclick: (() => void) | null = null;
        constructor(title: string, options?: { body?: string }) {
          w.__notifications.push({ title, body: options?.body ?? "" });
        }
        close(): void {}
      }
      Object.defineProperty(w, "Notification", {
        value: FakeNotification,
        configurable: true,
        writable: true,
      });
    });
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/#/settings");
    const toggle = page.getByRole("switch", { name: "백그라운드 종료 알림" });
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await expect(toggle).toBeChecked();
    await expect(page.locator("#app-notify-support")).toHaveText(
      "지원됨 (권한 허용됨)",
    );

    await page.getByRole("button", { name: "뒤로" }).click();
    await page.getByRole("button", { name: "정리 2분 시작" }).click();
    await expect(page.locator("#timer-time")).toHaveText("02:00");
    await setDocumentVisibility(page, "hidden");
    await page.clock.fastForward(125_000);

    const notifications = await page.evaluate(
      () => (window as any).__notifications as Array<{ title: string; body: string }>,
    );
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      title: "말하는 교실 타이머",
      body: "정리 시간이 끝났습니다.",
    });
    await setDocumentVisibility(page, "visible");
    await expect(page.locator("#finish-headline")).toBeVisible();
  });

  test("알림 권한이 거부되면 스위치를 켜지 않고 안내한다", async ({ page }) => {
    await page.addInitScript(() => {
      class DeniedNotification {
        static permission = "denied";
        static requestPermission = async () => "denied";
        onclick: (() => void) | null = null;
        constructor() {}
        close(): void {}
      }
      Object.defineProperty(window, "Notification", {
        value: DeniedNotification,
        configurable: true,
        writable: true,
      });
    });
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/#/settings");
    const toggle = page.getByRole("switch", { name: "백그라운드 종료 알림" });
    // click() rather than check(): the switch reverts to off after denial.
    await toggle.click();
    await expect(page.locator("[data-toast]")).toHaveText(
      "알림 권한이 허용되지 않아요. 브라우저 설정에서 알림을 허용해 주세요.",
    );
    await expect(toggle).not.toBeChecked();
    await expect(page.locator("#app-notify-support")).toHaveText(
      "지원됨 (권한 차단됨)",
    );
  });
});

test.describe("화면 잠금(키오스크) 모드", () => {
  test("잠금 중에는 단축키가 막히고, 길게 눌러야 풀린다", async ({ page }) => {
    await preparePage(page, { speech: "ko", audio: false, clock: true });
    await page.goto("/");
    await page.getByRole("button", { name: "모둠 5분 시작" }).click();
    await expect(page.locator("#timer-time")).toHaveText("05:00");

    await page.locator("#lock-screen-btn").click();
    await expect(page.locator("#lock-overlay")).toBeVisible();
    await expect(page.locator("#unlock-screen-btn")).toBeFocused();
    await expect(page.locator(".topbar--timer")).toHaveAttribute("inert", "");
    await expect(page.locator(".timer-main")).toHaveAttribute("inert", "");

    // While locked every shortcut is ignored.
    await page.keyboard.press("Space");
    await page.keyboard.press("r");
    await page.keyboard.press("?");
    await page.keyboard.press("+");
    await expect(page.locator("#timer-status-text")).toHaveText("집중 중");
    await expect(page.locator("#timer-time")).toHaveText("05:00");
    await expect(page.locator("dialog.confirm-dialog")).not.toHaveAttribute("open", "");
    await expect(page.locator("dialog.shortcut-dialog")).not.toHaveAttribute("open", "");

    // Releasing early keeps the lock.
    const unlock = page.locator("#unlock-screen-btn");
    await unlock.hover();
    await page.mouse.down();
    await page.clock.fastForward(800);
    await page.mouse.up();
    await expect(page.locator("#lock-overlay")).toBeVisible();

    // Holding for 1.5 seconds unlocks and restores shortcuts.
    await page.mouse.down();
    await page.clock.fastForward(1_600);
    await page.mouse.up();
    await expect(page.locator("#lock-overlay")).toBeHidden();
    await expect(page.locator(".topbar--timer")).not.toHaveAttribute("inert", "");
    await page.keyboard.press("Space");
    await expect(page.locator("#timer-status-text")).toHaveText("일시정지됨");
  });
});

test.describe("멀티탭 동기화", () => {
  test("다른 탭에서 시작한 타이머를 따라가고, 조작하면 소유권을 가져온다", async ({
    page,
    context,
  }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/");
    const page2 = await context.newPage();
    await preparePage(page2, { speech: "ko", audio: false });
    await page2.goto("/");
    await expect(page2.locator("#home-title")).toBeVisible();

    await page.getByRole("button", { name: "정리 2분 시작" }).click();
    await expect(page.locator("#timer-time")).toHaveText("02:00");

    // The second tab follows to the timer but stays silent (follower).
    await expect(page2).toHaveURL(/#\/timer$/);
    await expect(page2.locator("#timer-preset-label")).toHaveText("정리 2분");
    await expect(page2.locator("#timer-time")).toHaveText(/^(02:00|01:59)$/);
    expect((await readSpeech(page2)).spoken).toEqual([]);
    await expect(page2.locator("[data-toast]")).toHaveText(
      "다른 탭에서 시작한 타이머를 이어받았어요.",
    );

    // Pausing in the follower claims ownership and syncs the original tab.
    await page2.getByRole("button", { name: "일시정지" }).click();
    await expect(page2.locator("#timer-status-text")).toHaveText("일시정지됨");
    await expect(page.locator("#timer-status-text")).toHaveText("일시정지됨");
    await expect(page.locator("#paused-badge")).toBeVisible();

    // Resuming from the second tab updates the first tab again.
    await page2.getByRole("button", { name: "계속하기" }).click();
    await expect(page2.locator("#timer-status-text")).toHaveText("집중 중");
    await expect(page.locator("#timer-status-text")).toHaveText("집중 중");

    // Abandoning in the first tab clears the session in both tabs.
    await page.getByRole("button", { name: "그만두기" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "그만두기" }).click();
    await expect(page).toHaveURL(/#\/home$/);
    await expect(page2).toHaveURL(/#\/home$/);
    await expect(page2.locator("#home-title")).toBeVisible();
    await page2.close();
  });
});
