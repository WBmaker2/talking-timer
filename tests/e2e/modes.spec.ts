import {
  START_TIME,
  expect,
  preparePage,
  readAudio,
  readSpeech,
  seedSettings,
  setDocumentVisibility,
  test,
} from "./helpers";

test.describe("칠판 테마", () => {
  test("칠판 테마를 선택하면 저장되고 새로고침 후에도 유지된다", async ({ page }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/#/settings");

    await page.getByLabel("화면 테마").selectOption({ label: "칠판" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "chalkboard");
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
      "content",
      "#0C2A20",
    );
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      "rgb(12, 42, 32)",
    );

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "chalkboard");
    await expect(page.getByLabel("화면 테마")).toHaveValue("chalkboard");
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      "rgb(12, 42, 32)",
    );

    await page.getByRole("button", { name: "뒤로" }).click();
    await expect(page.locator("#home-title")).toBeVisible();
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      "rgb(12, 42, 32)",
    );
    const tile = page.getByRole("button", { name: "발표 3분 시작" });
    await expect(tile).toBeVisible();
    await expect(tile).toHaveCSS("color", "rgb(245, 242, 232)");
  });
});

test.describe("시험 모드", () => {
  test("음성·차임·집중 소리를 모두 막고 숫자·자막만으로 진행한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/#/settings");

    // Focus sound is configured on purpose to prove exam mode suppresses it.
    await page.getByLabel("집중 소리", { exact: true }).selectOption({ label: "핑크" });
    await page.getByRole("switch", { name: "시험 모드" }).check();
    await page.getByRole("button", { name: "뒤로" }).click();
    await expect(page.locator("#home-voice-state")).toHaveText("시험 모드 (무음)");

    await page.getByRole("button", { name: "모둠 5분 시작" }).click();
    await expect(page.locator("#caption-text")).toHaveText(
      "모둠 활동을 시작합니다. 5분 있습니다.",
    );
    await expect(page.locator("#timer-status-detail")).toHaveText(
      "소리 없이 진행",
    );
    await expect(page.locator("#exam-badge")).toBeVisible();
    await expect(page.locator("#exam-badge")).toHaveText("시험 모드");
    await expect(page.locator("#mute-btn")).toBeHidden();
    await expect(page.locator(".timer-ledger")).toBeHidden();
    await expect(page.locator(".shortcut-strip")).toBeHidden();
    const fontSize = await page
      .locator("#timer-time")
      .evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
    expect(fontSize).toBeGreaterThanOrEqual(250);

    let speech = await readSpeech(page);
    expect(speech.spoken).toEqual([]);
    let audio = await readAudio(page);
    expect(audio.bufferSourcesCreated).toBe(0);
    expect(audio.oscillatorsStarted).toBe(0);

    // Manual listen stays caption-only; M explains why it cannot toggle sound.
    await page.locator("#listen-btn").click();
    await expect(page.locator("#caption-text")).toHaveText(
      "모둠 5분, 5분 남았습니다.",
    );
    speech = await readSpeech(page);
    expect(speech.spoken).toEqual([]);
    await page.keyboard.press("m");
    await expect(page.locator("[data-toast]")).toHaveText(
      "시험 모드에서는 소리가 꺼져 있어요. 설정에서 시험 모드를 끄세요.",
    );

    await page.clock.fastForward(240_000);
    await expect(page.locator("#caption-text")).toHaveText(
      "1분 남았습니다. 정리할 준비를 해 주세요.",
    );
    await page.clock.fastForward(60_000);
    await expect(page.locator("#finish-headline")).toBeVisible();
    await expect(page.locator("#caption-text")).toHaveText(
      "모둠 활동 시간이 끝났습니다.",
    );
    speech = await readSpeech(page);
    expect(speech.spoken).toEqual([]);
    audio = await readAudio(page);
    expect(audio.oscillatorsStarted).toBe(0);
    expect(audio.bufferSourcesCreated).toBe(0);
  });

  test("시험 모드에서도 수업 리듬은 소리 없이 자동으로 이어진다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await seedSettings(page, { examMode: true });
    await page.goto("/");
    await page.locator("#board-mode-sequences").click();
    await page
      .locator('[data-sequence-card="builtin-exam-cleanup"]')
      .getByRole("button", { name: /시작/ })
      .click();
    await expect(page.locator("#caption-text")).toHaveText(
      "평가를 시작합니다. 20분 있습니다.",
    );
    await page.clock.fastForward(20 * 60_000);
    await expect(
      page.getByRole("heading", { name: "다음: 정리 2분" }),
    ).toBeVisible();
    await expect(page.locator("#caption-text")).toHaveText(
      "평가 시간이 끝났습니다. 필기도구를 내려놓아 주세요.",
    );
    await page.clock.fastForward(3_000);
    await expect(page.locator("#timer-preset-label")).toHaveText("정리 2분");
    await expect(page.locator("#caption-text")).toHaveText(
      "정리 시간을 시작합니다. 2분 있습니다.",
    );
    expect((await readSpeech(page)).spoken).toEqual([]);
    expect((await readAudio(page)).oscillatorsStarted).toBe(0);
  });

  test("시험 모드를 끄면 실행 중인 타이머의 집중 소리와 음성이 다시 동작한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await seedSettings(page, {
      examMode: true,
      focusSound: "pink",
      focusVolume: 50,
      wakeLock: false,
    });
    await page.goto("/");
    await page.getByRole("button", { name: "모둠 5분 시작" }).click();
    await expect(page.locator("#exam-badge")).toBeVisible();
    expect((await readSpeech(page)).spoken).toEqual([]);
    expect((await readAudio(page)).bufferSourcesCreated).toBe(0);

    await page.locator("#timer-settings-btn").click();
    await page.getByRole("switch", { name: "시험 모드" }).uncheck();
    await page.getByRole("button", { name: "뒤로" }).click();
    await expect(page.locator("#timer-time")).toHaveText("05:00");
    await expect(page.locator("#exam-badge")).toBeHidden();
    await expect(page.locator("#mute-btn")).toBeVisible();
    await expect
      .poll(async () => (await readAudio(page)).bufferStarts)
      .toBeGreaterThanOrEqual(1);

    await page.locator("#listen-btn").click();
    await expect(page.locator("#caption-text")).toHaveText(
      "모둠 5분, 5분 남았습니다.",
    );
    expect((await readSpeech(page)).spoken.at(-1)).toBe(
      "모둠 5분, 5분 남았습니다.",
    );
  });
});

test.describe("전체 화면 자동 시작·자동 홈 복귀·종료 포커스", () => {
  test("시작할 때 전체 화면 설정이 켜져 있으면 시작과 함께 전체 화면으로 들어간다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await seedSettings(page, { fullscreenOnStart: true, wakeLock: false });
    await page.goto("/");
    await page.getByRole("button", { name: "정리 2분 시작" }).click();
    await expect(page.locator("#timer-time")).toHaveText("02:00");
    await expect
      .poll(() => page.evaluate(() => Boolean(document.fullscreenElement)))
      .toBe(true);
    const button = page.locator("#fullscreen-btn");
    await expect(button).toHaveText("전체 화면 나가기");
    await button.click();
    await expect
      .poll(() => page.evaluate(() => Boolean(document.fullscreenElement)))
      .toBe(false);
    await expect(button).toHaveText("전체 화면");
  });

  test("종료 후 자동 홈 복귀는 10초 뒤 실행되고, 다시 하기로 취소할 수 있다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await seedSettings(page, { autoReturnSeconds: 10, wakeLock: false });
    await page.goto("/");
    await page.clock.pauseAt(START_TIME + 60_000);
    await page.getByRole("button", { name: "정리 2분 시작" }).click();
    await expect(page.locator("#timer-time")).toHaveText("02:00");

    // Put focus on the pause button, then resume so it stays focused there.
    // Programmatic focus keeps this deterministic on WebKit, where mouse
    // clicks do not focus buttons.
    await page.getByRole("button", { name: "일시정지" }).click();
    await page.getByRole("button", { name: "계속하기" }).click();
    await page.locator("#primary-time-btn").focus();
    await expect(page.locator("#primary-time-btn")).toBeFocused();

    await page.clock.fastForward(120_000);
    await expect(page.locator("#finish-headline")).toBeVisible();
    await expect(page.locator("#auto-return-note")).toHaveText(
      "10초 뒤 홈으로 돌아갑니다.",
    );
    // Focus moved from the now-hidden pause button to 다시 하기.
    await expect(page.locator("#restart-btn")).toBeFocused();

    await page.clock.fastForward(9_000);
    await expect(page.locator("#finish-headline")).toBeVisible();
    await expect(page).toHaveURL(/#\/timer$/);

    // 다시 하기 cancels the scheduled return and starts a fresh timer.
    await page.locator("#restart-btn").click();
    await expect(page.locator("#timer-time")).toHaveText("02:00");
    await expect(page.locator("#auto-return-note")).toBeHidden();
    await page.clock.fastForward(15_000);
    await expect(page).toHaveURL(/#\/timer$/);
    await expect(page.locator("#timer-time")).toHaveText("01:45");

    await page.clock.fastForward(105_000);
    await expect(page.locator("#finish-headline")).toBeVisible();
    await expect(page.locator("#auto-return-note")).toHaveText(
      "10초 뒤 홈으로 돌아갑니다.",
    );
    await page.clock.fastForward(10_000);
    await expect(page).toHaveURL(/#\/home$/);
    await expect(page.locator("#home-title")).toBeVisible();
    expect(
      await page.evaluate(() => localStorage.getItem("talking-timer:v2:active")),
    ).toBeNull();
    await expect(page.locator("#recent-list .recent-chip")).toHaveText("정리 2분");
  });

  test("시퀀스 대기 중에는 자동 홈 복귀가 실행되지 않는다", async ({ page }) => {
    await preparePage(page, { speech: "ko", audio: false, clock: true });
    await seedSettings(page, { autoReturnSeconds: 10, wakeLock: false });
    await page.goto("/");
    await page.clock.pauseAt(START_TIME + 60_000);
    await page.locator("#board-mode-sequences").click();
    await page
      .locator('[data-sequence-card="builtin-exam-cleanup"]')
      .getByRole("button", { name: /시작/ })
      .click();
    await expect(page.locator("#timer-time")).toHaveText("20:00");

    // Finish while hidden so the interstitial stays parked instead of auto-advancing.
    await setDocumentVisibility(page, "hidden");
    await page.clock.fastForward(20 * 60_000);
    await page.clock.fastForward(15_000);
    await expect(page).toHaveURL(/#\/timer$/);

    await setDocumentVisibility(page, "visible");
    await expect(page.locator("#timer-status-text")).toHaveText("다음 단계");
    await expect(page.locator("#interstitial-countdown")).toHaveText(
      "3초 뒤 자동으로 시작합니다.",
    );
    await expect(page).toHaveURL(/#\/timer$/);
    await page.clock.fastForward(3_000);
    await expect(page.locator("#timer-preset-label")).toHaveText("정리 2분");
  });
});
