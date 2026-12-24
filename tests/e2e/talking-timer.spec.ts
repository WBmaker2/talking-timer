import {
  START_TIME,
  countOccurrences,
  expect,
  preparePage,
  readAudio,
  readSpeech,
  setDocumentVisibility,
  test,
} from "./helpers";

const SETTINGS_KEY = "talking-timer:v2:settings";

test.describe("홈과 시작", () => {
  test("홈에서 프리셋을 누르면 바로 시작하고 시작 문구를 한국어 음성으로 읽는다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true });
    await page.goto("/");

    await expect(page).toHaveTitle("말하는 교실 타이머");
    await expect(page.locator("#home-title")).toHaveText("말하는 교실 타이머");
    for (const name of [
      "발표 3분 시작",
      "모둠 5분 시작",
      "지필 20분 시작",
      "쉬는 시간 10분 시작",
      "정리 2분 시작",
    ]) {
      await expect(page.getByRole("button", { name })).toBeVisible();
    }
    await expect(page.locator("#custom-minutes")).toHaveValue("25");

    await page.getByRole("button", { name: "발표 3분 시작" }).click();

    await expect(page).toHaveURL(/#\/timer$/);
    await expect(page.locator("#timer-preset-label")).toHaveText("발표 3분");
    await expect(page.locator("#timer-time")).toHaveText("03:00");
    await expect(page.locator("#timer-status-text")).toHaveText("집중 중");
    await expect(page.locator("#caption-text")).toHaveText(
      "3분 발표를 시작합니다.",
    );
    await expect(page.getByRole("timer")).toHaveAttribute("aria-live", "off");
    await expect(
      page.getByRole("progressbar", { name: "남은 시간 비율" }),
    ).toBeVisible();
    await expect(page.locator("#timer-time")).toHaveCSS(
      "font-variant-numeric",
      "tabular-nums",
    );

    const speech = await readSpeech(page);
    expect(speech.spoken).toEqual(["3분 발표를 시작합니다."]);
    expect(speech.last).toMatchObject({
      lang: "ko-KR",
      rate: 1,
      pitch: 1,
      volume: 1,
      voice: "테스트 한국어 음성",
    });
    // Speech is cancelled once before speaking so sentences never overlap.
    expect(speech.cancels.length).toBe(1);

    const audio = await readAudio(page);
    expect(audio.oscillatorsStarted).toBe(0);
  });

  test("쉬는 시간 프리셋은 휴식 상태로 표시된다", async ({ page }) => {
    await preparePage(page, { speech: "ko" });
    await page.goto("/");
    await page.getByRole("button", { name: "쉬는 시간 10분 시작" }).click();
    await expect(page.locator("#timer-time")).toHaveText("10:00");
    await expect(page.locator("#timer-status-text")).toHaveText("휴식 중");
    await expect(page.locator("#timer-status-detail")).toHaveText("휴식 타이머");
    await expect(page.locator("#timer-preset-label")).toHaveText("쉬는 시간 10분");
  });

  test("사용자 지정 시간을 검증하고 최근 사용에 추가한다", async ({ page }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/");

    const input = page.locator("#custom-minutes");
    const submit = page.locator("#custom-form").getByRole("button", {
      name: "시작",
    });
    const error = page.locator("#custom-error");

    await input.fill("0");
    await submit.click();
    await expect(error).toBeVisible();
    await expect(error).toHaveText("1에서 180 사이의 정수를 입력해 주세요.");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(page).toHaveURL(/#\/home$/);
    await expect(input).toBeFocused();

    await input.fill("181");
    await submit.click();
    await expect(error).toBeVisible();

    await input.fill("25.5");
    await submit.click();
    await expect(error).toBeVisible();

    await input.fill("25");
    await expect(error).toBeHidden();
    await submit.click();

    await expect(page).toHaveURL(/#\/timer$/);
    await expect(page.locator("#timer-preset-label")).toHaveText("25분 타이머");
    await expect(page.locator("#timer-time")).toHaveText("25:00");
    await expect(page.locator("#caption-text")).toHaveText(
      "이십오분 타이머를 시작합니다.",
    );
    expect((await readSpeech(page)).spoken).toEqual([
      "이십오분 타이머를 시작합니다.",
    ]);

    const saved = await page.evaluate((key) => {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    }, SETTINGS_KEY);
    expect(saved?.customMinutes).toBe(25);

    // Leave the running timer through the confirmation dialog.
    await page.getByRole("button", { name: "그만두기" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "그만두기" }).click();
    await expect(page).toHaveURL(/#\/home$/);

    const recent = page.locator("#recent-list .recent-chip");
    await expect(recent).toHaveCount(1);
    await expect(recent.first()).toHaveText("25분");
    await expect(recent.first()).toHaveAttribute(
      "aria-label",
      "최근 사용: 25분 시작",
    );
    await expect(page.locator("#custom-minutes")).toHaveValue("25");

    // Reloading keeps both the recent chip and the custom minute value.
    await page.reload();
    await expect(page.locator("#recent-list .recent-chip")).toHaveText("25분");
    await expect(page.locator("#custom-minutes")).toHaveValue("25");
  });
});

test.describe("카운트다운과 마일스톤", () => {
  test("가짜 시계: 3분 타이머의 1분 전 안내, 종료 문구, 차임, 종료 화면", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/");
    await page.getByRole("button", { name: "발표 3분 시작" }).click();
    await expect(page.locator("#timer-time")).toHaveText("03:00");

    await page.clock.fastForward(120_000);

    await expect(page.locator("#timer-time")).toHaveText("01:00");
    await expect(page.locator("#caption-text")).toHaveText("1분 남았습니다.");
    expect((await readSpeech(page)).spoken).toEqual([
      "3분 발표를 시작합니다.",
      "1분 남았습니다.",
    ]);
    expect((await readAudio(page)).oscillatorsStarted).toBe(0);
    await expect(page.locator("#progress-caption")).toHaveText("33% 남음");

    await page.clock.fastForward(60_000);

    await expect(page.locator("#timer-time")).toHaveText("00:00");
    await expect(
      page.getByRole("heading", { name: "시간이 끝났어요!" }),
    ).toBeVisible();
    await expect(page.locator("#timer-status-text")).toHaveText("종료");
    await expect(page.locator("#finish-headline")).toBeVisible();
    await expect(page.locator("#caption-text")).toHaveText(
      "시간이 끝났습니다. 발표를 마쳐 주세요.",
    );
    expect((await readSpeech(page)).spoken).toEqual([
      "3분 발표를 시작합니다.",
      "1분 남았습니다.",
      "시간이 끝났습니다. 발표를 마쳐 주세요.",
    ]);
    // One chime = two rising pairs = four scheduled sine tones.
    expect((await readAudio(page)).oscillatorsStarted).toBe(4);
    await expect(page.locator("#progress-caption")).toHaveText("0% 남음");

    await expect(page.getByRole("button", { name: "다시 하기" })).toBeVisible();
    await expect(page.getByRole("button", { name: "홈으로" })).toBeVisible();
    await expect(page.getByRole("button", { name: "일시정지" })).toHaveCount(0);
    await expect(page.locator("#timer-status-badge")).toHaveAttribute(
      "data-state",
      "finished",
    );

    // Nothing speaks or chimes again after finishing.
    await page.clock.fastForward(10_000);
    expect((await readSpeech(page)).spoken).toHaveLength(3);
    expect((await readAudio(page)).oscillatorsStarted).toBe(4);
  });

  test("지필 20분: 5분 전, 1분 전, 종료 안내가 차례로 나온다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/");
    await page.getByRole("button", { name: "지필 20분 시작" }).click();
    await expect(page.locator("#timer-time")).toHaveText("20:00");

    await page.clock.fastForward(15 * 60_000);
    await expect(page.locator("#timer-time")).toHaveText("05:00");
    await expect(page.locator("#caption-text")).toHaveText("5분 남았습니다.");
    expect((await readSpeech(page)).spoken).toEqual([
      "평가를 시작합니다. 20분 있습니다.",
      "5분 남았습니다.",
    ]);
    await expect(page.locator("#progress-caption")).toHaveText("25% 남음");

    await page.clock.fastForward(4 * 60_000);
    await expect(page.locator("#timer-time")).toHaveText("01:00");
    await expect(page.locator("#caption-text")).toHaveText(
      "1분 남았습니다. 답안을 확인해 주세요.",
    );

    await page.clock.fastForward(60_000);
    await expect(page.locator("#timer-time")).toHaveText("00:00");
    await expect(page.locator("#finish-headline")).toBeVisible();
    await expect(page.locator("#caption-text")).toHaveText(
      "평가 시간이 끝났습니다. 필기도구를 내려놓아 주세요.",
    );
    expect((await readSpeech(page)).spoken).toEqual([
      "평가를 시작합니다. 20분 있습니다.",
      "5분 남았습니다.",
      "1분 남았습니다. 답안을 확인해 주세요.",
      "평가 시간이 끝났습니다. 필기도구를 내려놓아 주세요.",
    ]);
    expect((await readAudio(page)).oscillatorsStarted).toBe(4);
  });

  test("모둠 5분과 정리 2분은 시작·1분 전·종료만 안내한다(5분 전 없음)", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/");
    await page.getByRole("button", { name: "모둠 5분 시작" }).click();
    await expect(page.locator("#caption-text")).toHaveText(
      "모둠 활동을 시작합니다. 5분 있습니다.",
    );

    await page.clock.fastForward(4 * 60_000);
    await expect(page.locator("#timer-time")).toHaveText("01:00");
    await expect(page.locator("#caption-text")).toHaveText(
      "1분 남았습니다. 정리할 준비를 해 주세요.",
    );
    expect((await readSpeech(page)).spoken).toEqual([
      "모둠 활동을 시작합니다. 5분 있습니다.",
      "1분 남았습니다. 정리할 준비를 해 주세요.",
    ]);

    await page.clock.fastForward(60_000);
    await expect(page.locator("#caption-text")).toHaveText(
      "모둠 활동 시간이 끝났습니다.",
    );
    expect((await readSpeech(page)).spoken).toEqual([
      "모둠 활동을 시작합니다. 5분 있습니다.",
      "1분 남았습니다. 정리할 준비를 해 주세요.",
      "모둠 활동 시간이 끝났습니다.",
    ]);
  });
});

test.describe("일시정지, 계속, 1분 연장", () => {
  test("일시정지 중에는 시간·음성·차임이 멈추고, 계속하면 정상 종료된다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/");
    await page.getByRole("button", { name: "발표 3분 시작" }).click();
    await page.clock.fastForward(30_000);
    await expect(page.locator("#timer-time")).toHaveText("02:30");

    await page.getByRole("button", { name: "일시정지" }).click();
    await expect(page.getByRole("button", { name: "계속하기" })).toBeVisible();
    await expect(page.locator("#paused-badge")).toBeVisible();
    await expect(page.locator("#timer-status-text")).toHaveText("일시정지됨");
    await expect(page.locator("#ledger-end")).toHaveText("일시정지");

    const spokenBefore = (await readSpeech(page)).spoken.length;
    const audioBefore = await readAudio(page);

    // 30 seconds pass while paused: nothing may change.
    await page.clock.fastForward(30_000);
    await expect(page.locator("#timer-time")).toHaveText("02:30");
    expect((await readSpeech(page)).spoken).toHaveLength(spokenBefore);
    expect((await readAudio(page)).oscillatorsStarted).toBe(
      audioBefore.oscillatorsStarted,
    );

    await page.getByRole("button", { name: "계속하기" }).click();
    await expect(page.getByRole("button", { name: "일시정지" })).toBeVisible();
    await expect(page.locator("#paused-badge")).toBeHidden();
    await expect(page.locator("#timer-time")).toHaveText("02:30");

    await page.clock.fastForward(90_000);
    await expect(page.locator("#timer-time")).toHaveText("01:00");
    await expect(page.locator("#caption-text")).toHaveText("1분 남았습니다.");

    await page.clock.fastForward(60_000);
    await expect(page.locator("#timer-time")).toHaveText("00:00");
    await expect(page.locator("#finish-headline")).toBeVisible();
    expect((await readSpeech(page)).spoken).toEqual([
      "3분 발표를 시작합니다.",
      "1분 남았습니다.",
      "시간이 끝났습니다. 발표를 마쳐 주세요.",
    ]);
    expect((await readAudio(page)).oscillatorsStarted).toBe(4);
  });

  test("+1분: 남은 시간이 60초 늘고 1분 전 안내를 다시 보낼 수 있다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/");
    await page.getByRole("button", { name: "발표 3분 시작" }).click();
    await page.clock.fastForward(120_000);
    await expect(page.locator("#timer-time")).toHaveText("01:00");
    await expect(page.locator("#caption-text")).toHaveText("1분 남았습니다.");

    await page.getByRole("button", { name: "+1분" }).click();
    await expect(page.locator("#timer-time")).toHaveText("02:00");
    await expect(page.locator("#ledger-planned")).toHaveText("04:00");
    await expect(page.locator("#progress-total")).toHaveText("총 04:00");

    await page.clock.fastForward(60_000);
    await expect(page.locator("#timer-time")).toHaveText("01:00");
    await expect(page.locator("#caption-text")).toHaveText("1분 남았습니다.");
    expect(
      countOccurrences((await readSpeech(page)).spoken, "1분 남았습니다."),
    ).toBe(2);

    // Paused +1분 also extends the frozen remaining time.
    await page.getByRole("button", { name: "일시정지" }).click();
    await expect(page.locator("#timer-time")).toHaveText("01:00");
    await page.getByRole("button", { name: "+1분" }).click();
    await expect(page.locator("#timer-time")).toHaveText("02:00");
    await page.clock.fastForward(30_000);
    await expect(page.locator("#timer-time")).toHaveText("02:00");

    await page.getByRole("button", { name: "계속하기" }).click();
    await page.clock.fastForward(120_000);
    await expect(page.locator("#finish-headline")).toBeVisible();
    expect((await readSpeech(page)).spoken.at(-1)).toBe(
      "시간이 끝났습니다. 발표를 마쳐 주세요.",
    );
  });

  test("종료 후 다시 하기는 같은 프리셋을 새로 시작한다", async ({ page }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/");
    await page.getByRole("button", { name: "정리 2분 시작" }).click();
    await page.clock.fastForward(120_000);
    await expect(page.locator("#finish-headline")).toBeVisible();

    await page.getByRole("button", { name: "다시 하기" }).click();
    await expect(page.locator("#timer-preset-label")).toHaveText("정리 2분");
    await expect(page.locator("#timer-time")).toHaveText("02:00");
    await expect(page.locator("#finish-headline")).toBeHidden();
    await expect(page.getByRole("button", { name: "일시정지" })).toBeVisible();
    expect((await readSpeech(page)).spoken.at(-1)).toBe(
      "정리 시간을 시작합니다. 2분 있습니다.",
    );

    await page.clock.fastForward(120_000);
    await expect(page.locator("#finish-headline")).toBeVisible();
    await page.getByRole("button", { name: "홈으로" }).click();
    await expect(page).toHaveURL(/#\/home$/);
    await expect(page.locator("#recent-list .recent-chip")).toHaveText(
      "정리 2분",
    );
  });
});

test.describe("음소거와 음성 없는 환경", () => {
  test("음소거하면 음성·차임을 내지 않지만 자막 배너와 종료 화면은 그대로 보여 준다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/");

    // M works from Home too, so mute can be on before the first announcement.
    await page.keyboard.press("m");
    await expect(page.locator("#home-voice-state")).toHaveText("음성 꺼짐");

    await page.getByRole("button", { name: "모둠 5분 시작" }).click();
    await expect(page.locator("#caption-text")).toHaveText(
      "모둠 활동을 시작합니다. 5분 있습니다.",
    );
    await expect(page.locator("#mute-btn")).toHaveAccessibleName("소리 켜기");
    expect((await readSpeech(page)).spoken).toEqual([]);

    await page.clock.fastForward(300_000);
    await expect(page.locator("#finish-headline")).toBeVisible();
    await expect(page.locator("#timer-status-text")).toHaveText("종료");
    await expect(page.locator("#caption-text")).toHaveText(
      "모둠 활동 시간이 끝났습니다.",
    );
    expect((await readSpeech(page)).spoken).toEqual([]);
    expect((await readAudio(page)).oscillatorsStarted).toBe(0);

    // Unmuting after the finish does not retroactively speak or chime.
    await page.getByRole("button", { name: "소리 켜기" }).click();
    await expect(page.locator("#mute-btn")).toHaveAccessibleName("음소거");
    expect((await readSpeech(page)).spoken).toEqual([]);
    expect((await readAudio(page)).oscillatorsStarted).toBe(0);
  });

  for (const mode of ["empty", "unsupported"] as const) {
    test(`한국어 음성이 없는 환경(${mode}): 안내 문구를 띄우고 차임·화면으로 동작한다`, async ({
      page,
    }) => {
      await preparePage(page, { speech: mode, audio: true, clock: true });
      await page.goto("/");
      if (mode === "empty") {
        // The app waits briefly for asynchronous voiceschanged before giving up.
        await page.clock.fastForward(1_000);
      }

      const notice = page.locator("[data-voice-notice]");
      await expect(notice).toBeVisible();
      await expect(notice).toHaveText(
        "이 기기에는 한국어 음성이 없어 차임과 화면으로 알려드려요.",
      );

      await page.getByRole("button", { name: "정리 2분 시작" }).click();
      await expect(page.locator("#caption-text")).toHaveText(
        "정리 시간을 시작합니다. 2분 있습니다.",
      );
      await expect(notice).toBeVisible();
      expect((await readSpeech(page)).spoken).toEqual([]);

      await page.clock.fastForward(120_000);
      await expect(page.locator("#finish-headline")).toBeVisible();
      await expect(page.locator("#caption-text")).toHaveText(
        "정리 시간이 끝났습니다.",
      );
      expect((await readSpeech(page)).spoken).toEqual([]);
      expect((await readAudio(page)).oscillatorsStarted).toBe(4);
    });
  }
});

test.describe("복구와 백그라운드", () => {
  test("새로고침 후 진행 중 타이머를 복구하고 백그라운드에서도 남은 시간이 정확하다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/");
    await page.clock.pauseAt(START_TIME + 60_000);
    await page.getByRole("button", { name: "지필 20분 시작" }).click();
    await page.clock.fastForward(120_000);
    await expect(page.locator("#timer-time")).toHaveText("18:00");
    expect((await readSpeech(page)).spoken).toEqual([
      "평가를 시작합니다. 20분 있습니다.",
    ]);

    await page.reload();
    await expect(page).toHaveURL(/#\/timer$/);
    await expect(page.locator("#timer-preset-label")).toHaveText("지필 20분");
    await expect(page.locator("#timer-time")).toHaveText("18:00");
    // Restoring does not replay the start announcement.
    expect((await readSpeech(page)).spoken).toEqual([]);

    // Hide the tab for three minutes without any ticks being delivered.
    await setDocumentVisibility(page, "hidden");
    await page.clock.fastForward(180_000);
    await setDocumentVisibility(page, "visible");
    await expect(page.locator("#timer-time")).toHaveText("15:00");
    await expect(page.locator("#timer-preset-label")).toHaveText("지필 20분");

    // Resuming live updates continues from the correct end time.
    await page.clock.fastForward(60_000);
    await expect(page.locator("#timer-time")).toHaveText("14:00");
  });

  test("탭이 숨겨진 동안 끝났다가 30초 안에 돌아오면 종료 음성과 차임을 한 번 시도한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/");
    await page.clock.pauseAt(START_TIME + 60_000);
    await page.getByRole("button", { name: "정리 2분 시작" }).click();

    await setDocumentVisibility(page, "hidden");
    await page.clock.fastForward(125_000); // 5 seconds after endsAt
    await setDocumentVisibility(page, "visible");

    await expect(page.locator("#finish-headline")).toBeVisible();
    await expect(page.locator("#timer-time")).toHaveText("00:00");
    await expect(page.locator("#caption-text")).toHaveText(
      "정리 시간이 끝났습니다.",
    );
    expect((await readSpeech(page)).spoken).toEqual([
      "정리 시간을 시작합니다. 2분 있습니다.",
      "정리 시간이 끝났습니다.",
    ]);
    expect((await readAudio(page)).oscillatorsStarted).toBe(4);
  });

  test("30초가 넘어 돌아오면 화면 표시만 하고 종료 음성·차임은 내지 않는다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/");
    await page.clock.pauseAt(START_TIME + 60_000);
    await page.getByRole("button", { name: "정리 2분 시작" }).click();

    await setDocumentVisibility(page, "hidden");
    await page.clock.fastForward(120_000 + 45_000); // 45 seconds after endsAt
    await setDocumentVisibility(page, "visible");

    await expect(page.locator("#finish-headline")).toBeVisible();
    await expect(page.locator("#timer-status-text")).toHaveText("종료");
    await expect(page.locator("#caption-text")).toHaveText(
      "정리 시간이 끝났습니다.",
    );
    expect((await readSpeech(page)).spoken).toEqual([
      "정리 시간을 시작합니다. 2분 있습니다.",
    ]);
    expect((await readAudio(page)).oscillatorsStarted).toBe(0);
  });

  test("끝난 지 1시간이 넘은 저장 상태는 홈으로 돌아간다", async ({ page }) => {
    await page.addInitScript(() => {
      const expired = Date.now() - 61 * 60_000;
      localStorage.setItem(
        "talking-timer:v2:active",
        JSON.stringify({
          presetId: "cleanup2",
          label: "정리 2분",
          kind: "focus",
          status: "finished",
          plannedMs: 120_000,
          startedAt: expired - 120_000,
          endsAt: null,
          remainingMs: null,
          finishedAt: expired,
          fired: ["start", "min1", "finish"],
        }),
      );
      localStorage.setItem(
        "talking-timer:v2:recent",
        JSON.stringify([
          { presetId: "cleanup2", minutes: 2, usedAt: expired - 120_000 },
        ]),
      );
    });
    await preparePage(page, { speech: "ko", audio: true });
    await page.goto("/#/timer");
    await expect(page).toHaveURL(/#\/home$/);
    await expect(page.locator("#home-title")).toBeVisible();
    await expect(page.locator("#recent-list .recent-chip")).toHaveText(
      "정리 2분",
    );
  });
});

test.describe("키보드 단축키", () => {
  test("Space, +, M, R, N이 동작하고 확인 모달은 Esc와 포커스 복귀를 지원한다", async ({
    page,
    browserName,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/");

    // The skip link moves focus to <main> without turning "#main-content" into
    // a route. macOS WebKit does not include links in the default Tab order,
    // so that engine focuses the link directly before pressing Enter.
    if (browserName === "webkit") {
      await page.locator("#skip-link").focus();
    } else {
      await page.keyboard.press("Tab");
    }
    await expect(page.locator("#skip-link")).toBeFocused();
    await expect(page.locator("#skip-link")).toBeInViewport();
    await page.keyboard.press("Enter");
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.id))
      .toBe("main-content");
    await expect(page).toHaveURL(/#\/home$/);

    // Space on Home starts the quick preset (발표 3분 on first run).
    await page.keyboard.press("Space");
    await expect(page).toHaveURL(/#\/timer$/);
    await expect(page.locator("#timer-preset-label")).toHaveText("발표 3분");
    await expect(page.locator("#timer-time")).toHaveText("03:00");
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.id))
      .toBe("main-content");

    // Space toggles pause/resume because focus is on <main>.
    await page.keyboard.press("Space");
    await expect(page.locator("#timer-status-text")).toHaveText("일시정지됨");
    await expect(page.getByRole("button", { name: "계속하기" })).toBeVisible();
    await page.keyboard.press("Space");
    await expect(page.locator("#timer-status-text")).toHaveText("집중 중");
    await expect(page.getByRole("button", { name: "일시정지" })).toBeVisible();

    // + adds one minute.
    await page.keyboard.press("+");
    await expect(page.locator("#timer-time")).toHaveText("04:00");
    await page.clock.fastForward(60_000);
    await expect(page.locator("#timer-time")).toHaveText("03:00");

    // M toggles mute.
    await page.keyboard.press("m");
    await expect(page.locator("#mute-btn")).toHaveAccessibleName("소리 켜기");
    await page.keyboard.press("m");
    await expect(page.locator("#mute-btn")).toHaveAccessibleName("음소거");

    // R opens the reset confirmation; focus starts on the safe action and is trapped.
    await page.keyboard.press("r");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(page.locator("#confirm-dialog-title")).toHaveText(
      "타이머를 그만둘까요?",
    );
    const cancel = dialog.getByRole("button", { name: "계속하기" });
    const confirm = dialog.getByRole("button", { name: "그만두기" });
    await expect(cancel).toBeFocused();

    await page.keyboard.press("Tab");
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(cancel).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(confirm).toBeFocused();

    // While the dialog is open, shortcuts are ignored.
    await page.keyboard.press("m");
    await page.keyboard.press("+");
    await expect(page.locator("#timer-time")).toHaveText("03:00");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.id))
      .toBe("main-content");
    await expect(page.locator("#timer-time")).toHaveText("03:00");

    // Confirming R stops the timer and returns home with a recent chip.
    await page.keyboard.press("r");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "그만두기" }).click();
    await expect(page).toHaveURL(/#\/home$/);
    await expect(
      page.getByRole("button", { name: "최근 사용: 발표 3분 시작" }),
    ).toBeVisible();

    // N moves focus through preset tiles; Space activates the focused tile natively.
    await page.keyboard.press("n");
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-preset-id")))
      .toBe("presentation3");
    await page.keyboard.press("n");
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-preset-id")))
      .toBe("group5");
    await page.keyboard.press("Space");
    await expect(page.locator("#timer-preset-label")).toHaveText("모둠 5분");
    await expect(page.locator("#timer-time")).toHaveText("05:00");

    // Return home via the dialog and check that typing in an input disables shortcuts.
    await page.keyboard.press("r");
    await dialog.getByRole("button", { name: "그만두기" }).click();
    await expect(page).toHaveURL(/#\/home$/);
    const input = page.locator("#custom-minutes");
    await input.focus();
    await input.fill("10");
    await page.keyboard.press("m");
    await page.keyboard.press("n");
    await page.keyboard.press("r");
    await expect(page).toHaveURL(/#\/home$/);
    await expect(page.locator("#home-voice-state")).toHaveText("음성 켜짐");
    await expect(input).toBeFocused();
  });
});

test.describe("설정", () => {
  test("설정이 저장·적용되고 초기화되며, 10초 안내와 집중 소리가 타이머에 반영된다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/");
    await page.getByRole("button", { name: "설정" }).click();
    await expect(page).toHaveURL(/#\/settings$/);
    await expect(page).toHaveTitle("설정 — 말하는 교실 타이머");
    await expect(page.getByRole("heading", { level: 1, name: "설정" })).toBeVisible();

    const theme = page.getByLabel("화면 테마");
    const rate = page.getByLabel("음성 속도");
    const announce10 = page.getByRole("switch", { name: "10초 전 안내" });
    const focusSound = page.getByLabel("집중 소리", { exact: true });
    const volume = page.locator("#set-focusVolume");
    const reducedMotion = page.getByRole("switch", { name: "모션 줄이기" });

    await expect(announce10).not.toBeChecked();
    await theme.selectOption({ label: "어둡게" });
    await rate.selectOption({ label: "1.2x" });
    await announce10.check();
    await focusSound.selectOption({ label: "핑크" });
    await volume.evaluate((element) => {
      const input = element as HTMLInputElement;
      input.value = "60";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await expect(page.locator("#output-focusVolume")).toHaveText("60%");
    await expect(volume).toHaveAttribute("aria-valuetext", "60퍼센트");
    await reducedMotion.check();

    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator("html")).toHaveClass(/reduce-motion/);
    await expect(
      page.locator('[data-state-for="announce10"]'),
    ).toHaveText("켜짐");

    // Reload keeps every setting and the route.
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator("html")).toHaveClass(/reduce-motion/);
    await expect(page.getByLabel("화면 테마")).toHaveValue("dark");
    await expect(page.getByLabel("음성 속도")).toHaveValue("1.2");
    await expect(page.getByRole("switch", { name: "10초 전 안내" })).toBeChecked();
    await expect(page.getByLabel("집중 소리", { exact: true })).toHaveValue("pink");
    await expect(page.locator("#set-focusVolume")).toHaveValue("60");
    await expect(page.locator("#output-focusVolume")).toHaveText("60%");

    // Back from a directly loaded settings route returns home.
    await page.getByRole("button", { name: "뒤로" }).click();
    await expect(page).toHaveURL(/#\/home$/);
    await page.getByRole("button", { name: "발표 3분 시작" }).click();
    await expect(page.locator("#timer-time")).toHaveText("03:00");

    const audioDuringTimer = await readAudio(page);
    expect(audioDuringTimer.bufferStarts).toBeGreaterThanOrEqual(1);

    await page.clock.fastForward(120_000);
    await expect(page.locator("#timer-time")).toHaveText("01:00");
    await expect(page.locator("#caption-text")).toHaveText("1분 남았습니다.");

    await page.clock.fastForward(50_000);
    await expect(page.locator("#timer-time")).toHaveText("00:10");
    await expect(page.locator("#caption-text")).toHaveText("10초 남았습니다.");
    const speech = await readSpeech(page);
    expect(speech.spoken).toEqual([
      "3분 발표를 시작합니다.",
      "1분 남았습니다.",
      "10초 남았습니다.",
    ]);
    expect(speech.last?.rate).toBe(1.2);

    await page.clock.fastForward(10_000);
    await expect(page.locator("#finish-headline")).toBeVisible();
    expect((await readSpeech(page)).spoken.at(-1)).toBe(
      "시간이 끝났습니다. 발표를 마쳐 주세요.",
    );
    const audioAfterFinish = await readAudio(page);
    expect(audioAfterFinish.oscillatorsStarted).toBe(4);
    expect(audioAfterFinish.bufferStops).toBeGreaterThanOrEqual(1);

    // Home, then Settings → reset with confirmation.
    await page.getByRole("button", { name: "홈으로" }).click();
    await expect(page).toHaveURL(/#\/home$/);
    await page.getByRole("button", { name: "설정" }).click();

    const dialog = page.getByRole("dialog");
    await page.getByRole("button", { name: "설정 초기화" }).click();
    await expect(dialog).toBeVisible();
    await expect(page.locator("#confirm-dialog-title")).toHaveText(
      "설정을 처음 값으로 되돌릴까요?",
    );
    await dialog.getByRole("button", { name: "취소" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByLabel("화면 테마")).toHaveValue("dark");

    await page.getByRole("button", { name: "설정 초기화" }).click();
    await dialog.getByRole("button", { name: "되돌리기" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.locator("html")).not.toHaveClass(/reduce-motion/);
    await expect(page.getByLabel("화면 테마")).toHaveValue("light");
    await expect(page.getByLabel("음성 속도")).toHaveValue("1");
    await expect(page.getByRole("switch", { name: "10초 전 안내" })).not.toBeChecked();
    await expect(page.getByLabel("집중 소리", { exact: true })).toHaveValue("none");
    await expect(page.locator("#set-focusVolume")).toHaveValue("40");
    await expect(page.locator("#output-focusVolume")).toHaveText("40%");
    await expect(page.locator("[data-toast]")).toHaveText(
      "설정을 처음 값으로 되돌렸어요.",
    );
  });

  test("화면 자동 꺼짐 방지를 지원하지 않는 브라우저에서는 안내를 보여 준다", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "wakeLock", {
        value: undefined,
        configurable: true,
      });
    });
    await preparePage(page, { speech: "ko", audio: false, clock: true });
    await page.goto("/");
    await page.getByRole("button", { name: "설정" }).click();
    await expect(
      page.getByText(
        "이 브라우저는 화면 자동 꺼짐 방지를 지원하지 않아요.",
      ),
    ).toBeVisible();

    // Starting a timer shows the one-time fallback toast instead of failing.
    await page.getByRole("button", { name: "뒤로" }).click();
    await page.getByRole("button", { name: "발표 3분 시작" }).click();
    await expect(page.locator("[data-toast]")).toHaveText(
      "화면이 자동으로 꺼질 수 있어요. 기기 설정에서 화면 꺼짐 시간을 늘려 주세요.",
    );
  });
});

test.describe("업데이트 내역과 접근성 환경", () => {
  test("홈의 업데이트 내역 버튼은 날짜별 기록 모달을 열고 Esc로 닫으면 포커스가 돌아온다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/");
    const trigger = page.getByRole("button", { name: "업데이트 내역" });
    await trigger.click();

    const dialog = page.getByRole("dialog", { name: "업데이트 내역" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("2026년 12월 24일")).toBeVisible();
    await expect(dialog.locator(".log-item").first()).toBeVisible();
    await expect(dialog.locator(".update-dialog__x")).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();

    await trigger.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("prefers-reduced-motion에서는 모션 줄이기 클래스가 적용되고 진행 막대 전환이 꺼진다", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await preparePage(page, { speech: "ko", audio: false, clock: true });
    await page.goto("/");
    await expect(page.locator("html")).toHaveClass(/reduce-motion/);
    await expect(page.locator("html")).toHaveAttribute(
      "data-reduce-motion",
      "true",
    );

    await page.getByRole("button", { name: "모둠 5분 시작" }).click();
    await expect(page.locator("#timer-time")).toHaveText("05:00");

    const motion = await page.evaluate(() => {
      const fill = document.querySelector("#progress-fill") as HTMLElement;
      const caption = document.querySelector("#caption-host") as HTMLElement;
      return {
        fillTransition: getComputedStyle(fill).transitionDuration,
        captionTransition: getComputedStyle(caption).transitionDuration,
        runningAnimations: fill.getAnimations().length,
        animatedClasses: document.querySelectorAll(".is-animating, .animate")
          .length,
      };
    });
    expect(Number.parseFloat(motion.fillTransition)).toBeLessThan(0.01);
    expect(Number.parseFloat(motion.captionTransition)).toBeLessThan(0.01);
    expect(motion.runningAnimations).toBe(0);
    expect(motion.animatedClasses).toBe(0);
  });
});

test.describe("오프라인 PWA", () => {
  test("첫 방문 후 오프라인 새로고침에서도 전체 동작하고 외부 요청이 0건이다", async ({
    page,
    context,
    browserName,
  }) => {
    // Offline reload relies on Chromium's controllable service worker; the
    // other engines still exercise every online path in their own projects.
    test.skip(browserName !== "chromium", "Service worker offline reload runs on Chromium");
    const requests: string[] = [];
    page.on("request", (request) => requests.push(request.url()));

    await preparePage(page, { speech: "ko", audio: true });
    await page.goto("/");

    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    const cacheKeys = await page.evaluate(async () => {
      const names = await caches.keys();
      const cache = names[0] ? await caches.open(names[0]) : null;
      return cache ? (await cache.keys()).map((request) => request.url) : [];
    });
    expect(cacheKeys.some((url) => url.endsWith("/index.html"))).toBe(true);
    expect(cacheKeys.some((url) => url.endsWith("/assets/app.js"))).toBe(true);
    expect(cacheKeys.some((url) => url.endsWith("/assets/app.css"))).toBe(true);

    await context.setOffline(true);
    await page.reload({ waitUntil: "domcontentloaded" });

    await expect(page.locator("#home-title")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "발표 3분 시작" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "발표 3분 시작" }).click();
    await expect(page.locator("#timer-time")).toHaveText("03:00");
    await expect(page.locator("#caption-text")).toHaveText(
      "3분 발표를 시작합니다.",
    );
    expect((await readSpeech(page)).spoken).toEqual(["3분 발표를 시작합니다."]);

    // The build must not contact any third-party origin.
    const external = requests.filter(
      (url) => !url.startsWith("http://127.0.0.1:4173/"),
    );
    expect(external).toEqual([]);

    await context.setOffline(false);
  });
});
