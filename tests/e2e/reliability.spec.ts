import {
  START_TIME,
  expect,
  preparePage,
  readAudio,
  readSpeech,
  test,
} from "./helpers";

test.describe("미리 듣기와 음성 선택", () => {
  test("음성 미리 듣기는 선택한 속도를 쓰고 시험 모드에서도 재생된다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/#/settings");

    await page.getByLabel("음성 속도").selectOption({ label: "1.2x" });
    await page.locator("#preview-voice-btn").click();
    let speech = await readSpeech(page);
    expect(speech.spoken).toEqual([
      "음성 안내 미리 듣기입니다. 3분 발표를 시작합니다. 1분 남았습니다.",
    ]);
    expect(speech.last).toMatchObject({
      rate: 1.2,
      pitch: 1,
      volume: 1,
      voice: "테스트 한국어 음성",
      lang: "ko-KR",
    });

    // Preview buttons are explicit tests, so they still work in exam mode.
    await page.getByRole("switch", { name: "시험 모드" }).check();
    await page.locator("#preview-voice-btn").click();
    speech = await readSpeech(page);
    expect(speech.spoken).toHaveLength(2);
    expect(speech.last?.rate).toBe(1.2);
  });

  test("한국어 음성이 없으면 미리 듣기 대신 안내 토스트를 보여 준다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "empty", audio: false, clock: true });
    await page.goto("/#/settings");
    await page.clock.fastForward(1000);
    await page.locator("#preview-voice-btn").click();
    await expect(page.locator("[data-toast]")).toHaveText(
      "한국어 음성이 없어 미리 들을 수 없어요.",
    );
    expect((await readSpeech(page)).spoken).toEqual([]);
  });

  test("한국어 음성 목록을 정렬해 보여 주고 선택한 음성을 안내와 미리 듣기에 쓴다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "multi", audio: false });
    await page.goto("/#/settings");

    const select = page.locator("#set-preferredVoice");
    await expect(select).toBeVisible();
    const labels = await select.locator("option").allTextContents();
    expect(labels).toEqual([
      "자동 (기기에 저장된 음성 우선)",
      "기기에 저장된 한국어 음성 · 기기에 저장됨",
      "온라인 한국어 음성 · 온라인",
    ]);
    await expect(select).toHaveValue("");

    await select.selectOption({ label: "온라인 한국어 음성 · 온라인" });
    await page.locator("#preview-voice-btn").click();
    expect((await readSpeech(page)).last).toMatchObject({
      voice: "온라인 한국어 음성",
      voiceURI: "ko-online",
    });

    // The preference survives a reload.
    await page.reload();
    await expect(page.locator("#set-preferredVoice")).toHaveValue("ko-online");

    // Back from a direct-loaded settings URL, then start a timer.
    await page.getByRole("button", { name: "뒤로" }).click();
    await page.getByRole("button", { name: "발표 3분 시작" }).click();
    const speech = await readSpeech(page);
    expect(speech.last).toMatchObject({
      text: "3분 발표를 시작합니다.",
      voice: "온라인 한국어 음성",
      voiceURI: "ko-online",
    });
  });

  test("차임 미리 듣기는 선택한 패턴(세 번)을 따르고 종료 차임에도 적용된다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/#/settings");

    await page.getByLabel("차임 패턴").selectOption({ label: "세 번" });
    await page.locator("#preview-chime-btn").click();
    await expect
      .poll(async () => (await readAudio(page)).oscillatorsStarted)
      .toBe(6);

    await page.getByRole("button", { name: "뒤로" }).click();
    await page.getByRole("button", { name: "정리 2분 시작" }).click();
    await page.clock.fastForward(120_000);
    await expect(page.locator("#finish-headline")).toBeVisible();
    expect((await readAudio(page)).oscillatorsStarted).toBe(12);
  });

  test("집중 소리 미리 듣기는 4초 뒤 스스로 멈추고, 무음은 안내만 한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/#/settings");

    await page.getByLabel("집중 소리", { exact: true }).selectOption({ label: "빗소리" });
    await page.locator("#preview-focus-btn").click();
    await expect
      .poll(async () => (await readAudio(page)).bufferStarts)
      .toBe(1);
    // Rain also starts its single slow LFO.
    expect((await readAudio(page)).oscillatorsStarted).toBe(1);

    await page.clock.fastForward(4_100);
    await expect
      .poll(async () => (await readAudio(page)).bufferStops)
      .toBe(1);

    await page.getByLabel("집중 소리", { exact: true }).selectOption({ label: "무음" });
    await page.locator("#preview-focus-btn").click();
    await expect(page.locator("[data-toast]")).toHaveText(
      "무음은 미리 들을 소리가 없어요.",
    );
    expect((await readAudio(page)).bufferStarts).toBe(1);
  });
});

test.describe("남은 시간 듣기", () => {
  test("버튼과 T 단축키로 진행·일시정지·종료 상태를 자막과 음성으로 안내한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: false, clock: true });
    await page.goto("/");
    await page.clock.pauseAt(START_TIME + 60_000);
    await page.getByRole("button", { name: "모둠 5분 시작" }).click();
    await expect(page.locator("#timer-time")).toHaveText("05:00");

    await page.locator("#listen-btn").click();
    await expect(page.locator("#caption-text")).toHaveText(
      "모둠 5분, 5분 남았습니다.",
    );
    expect((await readSpeech(page)).spoken.at(-1)).toBe(
      "모둠 5분, 5분 남았습니다.",
    );

    await page.clock.fastForward(60_000);
    await expect(page.locator("#timer-time")).toHaveText("04:00");
    await page.getByRole("button", { name: "일시정지" }).click();
    await page.keyboard.press("t");
    await expect(page.locator("#caption-text")).toHaveText(
      "일시정지됨. 모둠 5분, 4분 남았습니다.",
    );
    expect((await readSpeech(page)).spoken.at(-1)).toBe(
      "일시정지됨. 모둠 5분, 4분 남았습니다.",
    );

    await page.getByRole("button", { name: "계속하기" }).click();
    await page.clock.fastForward(240_000);
    await expect(page.locator("#finish-headline")).toBeVisible();
    await page.locator("#listen-btn").click();
    await expect(page.locator("#caption-text")).toHaveText(
      "모둠 활동 시간이 끝났습니다.",
    );
    expect((await readSpeech(page)).spoken.at(-1)).toBe(
      "모둠 활동 시간이 끝났습니다.",
    );
  });

  test("시험 모드에서는 남은 시간 듣기도 자막으로만 표시한다", async ({ page }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/");
    await page.getByRole("button", { name: "설정" }).click();
    await page.getByRole("switch", { name: "시험 모드" }).check();
    await page.getByRole("button", { name: "뒤로" }).click();
    await page.getByRole("button", { name: "정리 2분 시작" }).click();
    await page.locator("#listen-btn").click();
    await expect(page.locator("#caption-text")).toContainText("남았습니다.");
    expect((await readSpeech(page)).spoken).toEqual([]);
  });
});

test.describe("키보드 단축키 도움말", () => {
  test("?와 버튼으로 열고 Esc로 닫으면 포커스가 돌아오며, 입력칸에서는 열리지 않는다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/");

    await page.keyboard.press("?");
    const dialog = page.getByRole("dialog", { name: "키보드 단축키" });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".shortcut-dialog__x")).toBeFocused();
    await expect(dialog.getByText("남은 시간 듣기 (타이머 화면)")).toBeVisible();
    await expect(dialog.getByText("홈에서 빠른 시작")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    const trigger = page.locator("#open-shortcuts-btn");
    await trigger.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();

    // Typing inside an input never opens the help dialog.
    const input = page.locator("#custom-minutes");
    await input.focus();
    await page.keyboard.press("?");
    await expect(dialog).toBeHidden();

    // The Settings app-info section has its own shortcut button.
    await page.locator("#home-settings-btn").click();
    await page.locator("#settings-shortcuts-btn").click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.locator("#settings-shortcuts-btn")).toBeFocused();
  });
});

test.describe("앱 정보·설치·PWA 바로가기", () => {
  test("앱 정보에 버전·배포 주소·기능 지원 현황을 보여 주고 설치 버튼을 연결한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "multi", audio: false });
    await page.goto("/#/settings");

    await expect(page.locator("#app-version")).toHaveText("v2.0.0");
    await expect(page.locator(".app-link")).toHaveAttribute(
      "href",
      "https://wbmaker2.github.io/talking-timer/",
    );
    await expect(page.locator("#app-mode")).toHaveText("브라우저 탭");
    await expect(page.locator("#app-voice-support")).toHaveText(
      "사용 가능 (한국어 음성 2개)",
    );
    await expect(page.locator("#app-wake-support")).toHaveText("지원됨");
    await expect(page.locator("#app-fullscreen-support")).toHaveText("지원됨");
    await expect(page.locator("#app-offline-support")).toHaveText("지원됨");
    await expect(page.locator("#install-app-btn")).toBeHidden();

    // Simulate Chromium's beforeinstallprompt event.
    await page.evaluate(() => {
      const event = new Event("beforeinstallprompt") as Event & {
        prompt: () => Promise<void>;
        userChoice: Promise<{ outcome: "accepted"; platform: string }>;
      };
      event.prompt = async () => {
        (window as unknown as { __installPrompted: number }).__installPrompted += 1;
      };
      event.userChoice = Promise.resolve({ outcome: "accepted", platform: "web" });
      (window as unknown as { __installPrompted: number }).__installPrompted = 0;
      window.dispatchEvent(event);
    });

    const installButton = page.locator("#install-app-btn");
    await expect(installButton).toBeVisible();
    await expect(page.locator("#install-help")).toContainText(
      "홈 화면에서 바로 열 수 있고",
    );
    await installButton.click();
    await expect(page.locator("[data-toast]")).toHaveText(
      "홈 화면에 앱을 설치했어요.",
    );
    expect(
      await page.evaluate(
        () => (window as unknown as { __installPrompted: number }).__installPrompted,
      ),
    ).toBe(1);
    await expect(installButton).toBeHidden();
  });

  test("preset 쿼리는 해당 타일로 포커스를 옮기고 view=sequences는 수업 리듬 패널을 연다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/?preset=group5#/home");
    await expect(page.locator("#home-title")).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => document.activeElement?.getAttribute("data-preset-id")),
      )
      .toBe("group5");
    expect(new URL(page.url()).search).toBe("");
    await expect(page.locator("#timer-panel")).toBeVisible();

    await page.goto("/?view=sequences#/home");
    await expect(page.locator("#sequences-panel")).toBeVisible();
    await expect(page.locator("#presets-title")).toHaveText("수업 리듬");
    await expect(page.locator("#board-mode-sequences")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(new URL(page.url()).search).toBe("");
  });
});
