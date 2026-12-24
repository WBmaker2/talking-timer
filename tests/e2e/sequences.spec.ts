import {
  START_TIME,
  expect,
  preparePage,
  readAudio,
  readSpeech,
  setDocumentVisibility,
  test,
} from "./helpers";

const GROUP_SEQUENCE = "builtin-group-present-cleanup";
const EXAM_SEQUENCE = "builtin-exam-cleanup";

async function openSequencesPanel(page: import("@playwright/test").Page): Promise<void> {
  await page.locator("#board-mode-sequences").click();
  await expect(page.locator("#sequences-panel")).toBeVisible();
}

function sequenceCard(page: import("@playwright/test").Page, title: string) {
  return page.locator(".sequence-card").filter({ hasText: title });
}

test.describe("수업 리듬 실행", () => {
  test("기본 시퀀스가 3초 대기 후 자동으로 이어지고 완료 요약과 전체 다시 하기를 제공한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/");
    await openSequencesPanel(page);

    await expect(page.locator("#presets-title")).toHaveText("수업 리듬");
    await expect(page.locator("#timer-panel")).toBeHidden();
    const builtIn = page.locator(`[data-sequence-card="${GROUP_SEQUENCE}"]`);
    await expect(builtIn).toContainText("모둠 → 발표 → 정리");
    await expect(builtIn).toContainText("모둠 5분 → 발표 3분 → 정리 2분");
    await expect(builtIn).toContainText("3단계 · 총 10분");
    await expect(page.locator(`[data-sequence-card="${EXAM_SEQUENCE}"]`)).toContainText(
      "2단계 · 총 22분",
    );

    await builtIn.getByRole("button", { name: /시작/ }).click();
    await expect(page).toHaveURL(/#\/timer$/);
    await expect(page.locator("#timer-kicker")).toHaveText(
      "수업 리듬 · 모둠 → 발표 → 정리 · 1/3 단계",
    );
    await expect(page.locator("#timer-preset-label")).toHaveText("모둠 5분");
    await expect(page.locator("#timer-time")).toHaveText("05:00");
    await expect(page.locator("#timer-status-detail")).toHaveText(
      "집중 타이머 · 다음: 발표 3분",
    );
    await expect(page.locator("#sequence-toolbar")).toBeVisible();
    await expect(page.locator("#prev-step-btn")).toBeHidden();
    await expect(page.locator("#skip-step-label")).toHaveText("건너뛰기");
    await expect(page.locator("#caption-text")).toHaveText(
      "모둠 활동을 시작합니다. 5분 있습니다.",
    );
    await expect(page.locator("#primary-time-label")).toHaveText("일시정지");
    await expect(page.locator("#reset-timer-label")).toHaveText("그만두기");

    // Step 1: 5 minutes → 1-minute notice → finish/interstitial.
    await page.clock.fastForward(240_000);
    await expect(page.locator("#timer-time")).toHaveText("01:00");
    await expect(page.locator("#caption-text")).toHaveText(
      "1분 남았습니다. 정리할 준비를 해 주세요.",
    );
    await page.clock.fastForward(60_000);

    await expect(page.locator("#timer-status-text")).toHaveText("다음 단계");
    await expect(
      page.getByRole("heading", { name: "다음: 발표 3분" }),
    ).toBeVisible();
    await expect(page.locator("#interstitial-countdown")).toHaveText(
      "3초 뒤 자동으로 시작합니다.",
    );
    await expect(page.locator("#caption-text")).toHaveText(
      "모둠 활동 시간이 끝났습니다.",
    );
    await expect(page.getByRole("button", { name: "바로 시작" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "시퀀스 그만두기" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "일시정지" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "+1분" })).toBeHidden();
    await expect(page.locator("#sequence-toolbar")).toBeHidden();
    await expect(page.locator("#timer-time")).toHaveText("00:00");
    expect((await readSpeech(page)).spoken).toEqual([
      "모둠 활동을 시작합니다. 5분 있습니다.",
      "1분 남았습니다. 정리할 준비를 해 주세요.",
      "모둠 활동 시간이 끝났습니다.",
    ]);

    // R asks before abandoning the rhythm while waiting between steps.
    await page.keyboard.press("r");
    const confirm = page.getByRole("dialog");
    await expect(page.locator("#confirm-dialog-title")).toHaveText(
      "수업 리듬을 그만둘까요?",
    );
    await confirm.getByRole("button", { name: "계속하기" }).click();
    await expect(confirm).toBeHidden();

    // After 3 seconds the next step starts automatically from now.
    await page.clock.fastForward(3_000);
    await expect(page.locator("#timer-preset-label")).toHaveText("발표 3분");
    await expect(page.locator("#timer-kicker")).toHaveText(
      "수업 리듬 · 모둠 → 발표 → 정리 · 2/3 단계",
    );
    await expect(page.locator("#timer-time")).toHaveText("03:00");
    await expect(page.locator("#caption-text")).toHaveText(
      "3분 발표를 시작합니다.",
    );
    await expect(page.locator("#timer-status-text")).toHaveText("집중 중");
    await expect(page.locator("#timer-status-detail")).toHaveText(
      "집중 타이머 · 다음: 정리 2분",
    );
    await expect(page.locator("#prev-step-btn")).toBeVisible();
    expect((await readSpeech(page)).spoken.at(-1)).toBe("3분 발표를 시작합니다.");
    expect((await readAudio(page)).oscillatorsStarted).toBe(4);

    // Step 2 finishes and "바로 시작" skips the countdown.
    await page.clock.fastForward(120_000);
    await expect(page.locator("#caption-text")).toHaveText("1분 남았습니다.");
    await page.clock.fastForward(60_000);
    await expect(
      page.getByRole("heading", { name: "다음: 정리 2분" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "바로 시작" }).click();
    await expect(page.locator("#timer-preset-label")).toHaveText("정리 2분");
    await expect(page.locator("#timer-kicker")).toHaveText(
      "수업 리듬 · 모둠 → 발표 → 정리 · 3/3 단계",
    );
    await expect(page.locator("#timer-time")).toHaveText("02:00");
    await expect(page.locator("#timer-status-detail")).toHaveText(
      "집중 타이머 · 마지막 단계",
    );
    await expect(page.locator("#skip-step-label")).toHaveText("지금 마치기");
    await expect(page.locator("#caption-text")).toHaveText(
      "정리 시간을 시작합니다. 2분 있습니다.",
    );

    // Final step finish → sequence summary.
    await page.clock.fastForward(120_000);
    await expect(
      page.getByRole("heading", { name: "수업 리듬을 마쳤어요!" }),
    ).toBeVisible();
    await expect(page.locator("#timer-status-text")).toHaveText("종료");
    await expect(page.locator("#timer-status-detail")).toHaveText(
      "수업 리듬을 마쳤습니다",
    );
    await expect(page.locator("#caption-text")).toHaveText(
      "정리 시간이 끝났습니다.",
    );
    await expect(page.getByRole("button", { name: "다시 하기" })).toBeVisible();
    await expect(page.getByRole("button", { name: "홈으로" })).toBeVisible();
    await expect(page.getByRole("button", { name: "바로 시작" })).toHaveCount(0);
    expect((await readSpeech(page)).spoken.at(-1)).toBe(
      "정리 시간이 끝났습니다.",
    );
    // Each step finish plays its own 4-tone chime; three steps = 12 tones.
    expect((await readAudio(page)).oscillatorsStarted).toBe(12);

    // 다시 하기 restarts the whole rhythm from step 1.
    await page.getByRole("button", { name: "다시 하기" }).click();
    await expect(page.locator("#timer-kicker")).toHaveText(
      "수업 리듬 · 모둠 → 발표 → 정리 · 1/3 단계",
    );
    await expect(page.locator("#timer-preset-label")).toHaveText("모둠 5분");
    await expect(page.locator("#timer-time")).toHaveText("05:00");
    await expect(page.locator("#caption-text")).toHaveText(
      "모둠 활동을 시작합니다. 5분 있습니다.",
    );
    expect((await readSpeech(page)).spoken.at(-1)).toBe(
      "모둠 활동을 시작합니다. 5분 있습니다.",
    );

    // 그만두기 asks before leaving the rhythm and does not add a recent preset.
    await page.getByRole("button", { name: "그만두기" }).click();
    await expect(page.locator("#confirm-dialog-title")).toHaveText(
      "수업 리듬을 그만둘까요?",
    );
    await confirm.getByRole("button", { name: "그만두기" }).click();
    await expect(page).toHaveURL(/#\/home$/);
    await expect(page.locator("#recent-list")).toContainText(
      "아직 사용한 프리셋이 없어요.",
    );
  });

  test("일시정지·+1분은 현재 단계에만 적용되고 건너뛰기·이전 단계·지금 마치기가 동작한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/");
    await page.clock.pauseAt(START_TIME + 60_000);
    await openSequencesPanel(page);
    await page
      .locator(`[data-sequence-card="${GROUP_SEQUENCE}"]`)
      .getByRole("button", { name: /시작/ })
      .click();
    await expect(page.locator("#timer-time")).toHaveText("05:00");

    // Pause → +1 minute freezes and extends only the current step.
    await page.getByRole("button", { name: "일시정지" }).click();
    await expect(page.locator("#timer-status-text")).toHaveText("일시정지됨");
    await page.getByRole("button", { name: "+1분" }).click();
    await expect(page.locator("#timer-time")).toHaveText("06:00");
    await expect(page.locator("#ledger-planned")).toHaveText("06:00");
    await page.getByRole("button", { name: "계속하기" }).click();
    await page.clock.fastForward(60_000);
    await expect(page.locator("#timer-time")).toHaveText("05:00");

    // Skip removes the finish cues and starts the next step immediately.
    const spokenBeforeSkip = (await readSpeech(page)).spoken.length;
    await page.locator("#skip-step-btn").click();
    await expect(page.locator("#timer-preset-label")).toHaveText("발표 3분");
    await expect(page.locator("#timer-kicker")).toHaveText(
      "수업 리듬 · 모둠 → 발표 → 정리 · 2/3 단계",
    );
    await expect(page.locator("#timer-time")).toHaveText("03:00");
    await expect(page.locator("#ledger-planned")).toHaveText("03:00");
    await expect(page.locator("#caption-text")).toHaveText(
      "3분 발표를 시작합니다.",
    );
    let speech = await readSpeech(page);
    expect(speech.spoken).toHaveLength(spokenBeforeSkip + 1);
    expect(speech.spoken.at(-1)).toBe("3분 발표를 시작합니다.");
    expect(speech.spoken).not.toContain("모둠 활동 시간이 끝났습니다.");
    expect((await readAudio(page)).oscillatorsStarted).toBe(0);
    await expect(page.locator("#prev-step-btn")).toBeVisible();

    // 이전 단계 asks first; cancel keeps the current step, confirm restarts step 1 fresh.
    await page.locator("#prev-step-btn").click();
    const dialog = page.getByRole("dialog");
    await expect(page.locator("#confirm-dialog-title")).toHaveText(
      "이전 단계를 처음부터 다시 시작할까요?",
    );
    await expect(page.locator("#confirm-dialog-message")).toContainText(
      "모둠 5분",
    );
    await dialog.getByRole("button", { name: "계속하기" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("#timer-preset-label")).toHaveText("발표 3분");

    await page.locator("#prev-step-btn").click();
    await dialog.getByRole("button", { name: "이전 단계" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("#timer-preset-label")).toHaveText("모둠 5분");
    await expect(page.locator("#timer-time")).toHaveText("05:00");
    await expect(page.locator("#ledger-planned")).toHaveText("05:00");
    await expect(page.locator("#prev-step-btn")).toBeHidden();
    expect((await readSpeech(page)).spoken.at(-1)).toBe(
      "모둠 활동을 시작합니다. 5분 있습니다.",
    );

    // Skip step 1 → step 2 → step 3 (last step label changes).
    await page.locator("#skip-step-btn").click();
    await expect(page.locator("#timer-preset-label")).toHaveText("발표 3분");
    await page.locator("#skip-step-btn").click();
    await expect(page.locator("#timer-preset-label")).toHaveText("정리 2분");
    await expect(page.locator("#skip-step-label")).toHaveText("지금 마치기");

    // Skipping the last step completes the rhythm without a chime.
    await page.locator("#skip-step-btn").click();
    await expect(
      page.getByRole("heading", { name: "수업 리듬을 마쳤어요!" }),
    ).toBeVisible();
    await expect(page.locator("#caption-text")).toHaveText(
      "수업 리듬을 마쳤습니다.",
    );
    speech = await readSpeech(page);
    expect(speech.spoken.at(-1)).toBe("수업 리듬을 마쳤습니다.");
    expect((await readAudio(page)).oscillatorsStarted).toBe(0);
    await expect(page.getByRole("button", { name: "다시 하기" })).toBeVisible();
  });

  test("탭이 숨겨진 동안 끝난 단계는 복귀 후 3초를 다시 세고, 종료 안내는 30초 규칙을 따른다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await page.goto("/");
    await page.clock.pauseAt(START_TIME + 60_000);
    await openSequencesPanel(page);
    await page
      .locator(`[data-sequence-card="${EXAM_SEQUENCE}"]`)
      .getByRole("button", { name: /시작/ })
      .click();
    await expect(page.locator("#timer-time")).toHaveText("20:00");

    await setDocumentVisibility(page, "hidden");
    await page.clock.fastForward(20 * 60_000 + 5_000);
    // Even though the 3-second mark passed, nothing auto-starts while hidden.
    await page.clock.fastForward(10_000);
    expect((await readSpeech(page)).spoken).toEqual([
      "평가를 시작합니다. 20분 있습니다.",
    ]);
    expect((await readAudio(page)).oscillatorsStarted).toBe(0);

    await setDocumentVisibility(page, "visible");
    await expect(page.locator("#timer-status-text")).toHaveText("다음 단계");
    await expect(
      page.getByRole("heading", { name: "다음: 정리 2분" }),
    ).toBeVisible();
    await expect(page.locator("#interstitial-countdown")).toHaveText(
      "3초 뒤 자동으로 시작합니다.",
    );
    await expect(page.locator("#caption-text")).toHaveText(
      "평가 시간이 끝났습니다. 필기도구를 내려놓아 주세요.",
    );
    // Finish cue was deferred while hidden and plays on return (within 30s).
    expect((await readSpeech(page)).spoken).toEqual([
      "평가를 시작합니다. 20분 있습니다.",
      "평가 시간이 끝났습니다. 필기도구를 내려놓아 주세요.",
    ]);
    expect((await readAudio(page)).oscillatorsStarted).toBe(4);

    await page.clock.fastForward(2_000);
    await expect(page.locator("#interstitial-countdown")).toHaveText(
      "1초 뒤 자동으로 시작합니다.",
    );
    await expect(page.locator("#timer-preset-label")).toHaveText("지필 20분");

    await page.clock.fastForward(1_000);
    await expect(page.locator("#timer-preset-label")).toHaveText("정리 2분");
    await expect(page.locator("#timer-kicker")).toHaveText(
      "수업 리듬 · 지필 → 정리 · 2/2 단계",
    );
    await expect(page.locator("#timer-time")).toHaveText("02:00");
    await expect(page.locator("#caption-text")).toHaveText(
      "정리 시간을 시작합니다. 2분 있습니다.",
    );
    expect((await readSpeech(page)).spoken.at(-1)).toBe(
      "정리 시간을 시작합니다. 2분 있습니다.",
    );
  });

  test("새로고침하면 진행 중 단계·대기 카운트다운·완료 요약을 복구한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: false, clock: true });
    await page.goto("/");
    await page.clock.pauseAt(START_TIME + 60_000);
    await openSequencesPanel(page);
    await page
      .locator(`[data-sequence-card="${GROUP_SEQUENCE}"]`)
      .getByRole("button", { name: /시작/ })
      .click();
    await expect(page.locator("#timer-time")).toHaveText("05:00");

    // Running step → reload restores the step and sequence context.
    await page.clock.fastForward(60_000);
    await expect(page.locator("#timer-time")).toHaveText("04:00");
    await page.reload();
    await expect(page.locator("#timer-preset-label")).toHaveText("모둠 5분");
    await expect(page.locator("#timer-kicker")).toHaveText(
      "수업 리듬 · 모둠 → 발표 → 정리 · 1/3 단계",
    );
    await expect(page.locator("#timer-time")).toHaveText("04:00");
    expect((await readSpeech(page)).spoken).toEqual([]);

    // Finish step 1, reload during the 3-second interstitial → countdown re-arms.
    await page.clock.fastForward(4 * 60_000);
    await expect(page.locator("#timer-status-text")).toHaveText("다음 단계");
    await expect(page.locator("#interstitial-countdown")).toHaveText(
      "3초 뒤 자동으로 시작합니다.",
    );
    await page.reload();
    await expect(page.locator("#timer-status-text")).toHaveText("다음 단계");
    await expect(page.locator("#interstitial-countdown")).toHaveText(
      "3초 뒤 자동으로 시작합니다.",
    );
    await expect(page.locator("#timer-preset-label")).toHaveText("모둠 5분");
    await page.clock.fastForward(2_000);
    await expect(page.locator("#interstitial-countdown")).toHaveText(
      "1초 뒤 자동으로 시작합니다.",
    );
    await expect(page.locator("#timer-preset-label")).toHaveText("모둠 5분");
    await page.clock.fastForward(1_000);
    await expect(page.locator("#timer-preset-label")).toHaveText("발표 3분");
    await expect(page.locator("#timer-time")).toHaveText("03:00");

    // Jump to the final summary, then reload inside the one-hour retention window.
    await page.clock.fastForward(180_000);
    await expect(
      page.getByRole("heading", { name: "다음: 정리 2분" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "바로 시작" }).click();
    await page.clock.fastForward(120_000);
    await expect(
      page.getByRole("heading", { name: "수업 리듬을 마쳤어요!" }),
    ).toBeVisible();

    await page.reload();
    await expect(
      page.getByRole("heading", { name: "수업 리듬을 마쳤어요!" }),
    ).toBeVisible();
    await expect(page.locator("#timer-kicker")).toHaveText(
      "수업 리듬 · 모둠 → 발표 → 정리 · 3/3 단계",
    );
    await expect(page.locator("#timer-preset-label")).toHaveText("정리 2분");
    await expect(page.getByRole("button", { name: "다시 하기" })).toBeVisible();
    expect((await readSpeech(page)).spoken).toEqual([]);
  });
});

test.describe("내 수업 리듬 만들기·편집·복제·삭제", () => {
  test("편집 모달에서 검증·추가·정렬·삭제하고 저장한 리듬을 실행한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/");
    await openSequencesPanel(page);
    await page.locator("#new-sequence-btn").click();

    const dialog = page.locator("dialog.sequence-editor-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("#sequence-editor-title")).toHaveText(
      "수업 리듬 만들기",
    );
    await expect(dialog.locator("#seq-name")).toBeFocused();

    // Empty name → inline error, no save.
    await dialog.locator("#seq-save").click();
    await expect(dialog.locator("#seq-name-error")).toHaveText(
      "수업 리듬 이름은 1~30자로 입력해 주세요.",
    );
    await expect(dialog.locator("#seq-name")).toHaveAttribute("aria-invalid", "true");
    await expect(dialog).toBeVisible();

    await dialog.locator("#seq-name").fill("나의 수업 리듬");
    await expect(dialog.locator("#seq-name-count")).toHaveText("8/30");
    await dialog.locator("#seq-save").click();
    await expect(dialog.locator("#seq-form-error")).toHaveText(
      "단계를 하나 이상 추가해 주세요.",
    );

    // Add a built-in preset step (first option = 발표 3분).
    await dialog.locator("#seq-add-step").click();
    await expect(dialog.locator(".seq-step")).toHaveCount(1);
    await expect(dialog.locator(".seq-step").first()).toContainText("발표 3분");
    await expect(dialog.locator(".seq-step").first()).toContainText(
      "3분 · 집중 · 기본 프리셋",
    );
    await expect(dialog.locator("#seq-empty")).toBeHidden();

    // Custom step validation then add.
    await dialog.locator("#seq-add-preset").selectOption("custom");
    await expect(dialog.locator("#seq-add-custom")).toBeVisible();
    await dialog.locator("#seq-add-label").fill("");
    await dialog.locator("#seq-add-minutes").fill("3");
    await dialog.locator("#seq-add-step").click();
    await expect(dialog.locator("#seq-add-error")).toHaveText(
      "단계 이름은 1~20자로 입력해 주세요.",
    );
    await expect(dialog.locator("#seq-add-label")).toHaveAttribute("aria-invalid", "true");

    await dialog.locator("#seq-add-label").fill("답안 확인");
    await dialog.locator("#seq-add-minutes").fill("0");
    await dialog.locator("#seq-add-step").click();
    await expect(dialog.locator("#seq-add-error")).toHaveText(
      "시간은 1~180 사이의 정수로 입력해 주세요.",
    );
    await dialog.locator("#seq-add-minutes").fill("3");
    await dialog.locator("#seq-add-kind").selectOption("focus");
    await dialog.locator("#seq-add-step").click();
    await expect(dialog.locator(".seq-step")).toHaveCount(2);
    await expect(dialog.locator(".seq-step").nth(1)).toContainText("답안 확인");
    await expect(dialog.locator(".seq-step").nth(1)).toContainText(
      "3분 · 집중 · 직접 입력",
    );

    // Add a third built-in step and remove it again.
    await dialog.locator("#seq-add-preset").selectOption("cleanup2");
    await dialog.locator("#seq-add-step").click();
    await expect(dialog.locator(".seq-step")).toHaveCount(3);
    await dialog.getByRole("button", { name: "정리 2분 삭제" }).click();
    await expect(dialog.locator(".seq-step")).toHaveCount(2);

    // Reorder: move 답안 확인 up, then move 발표 3분 back up to restore order.
    await dialog.getByRole("button", { name: "답안 확인 위로 이동" }).click();
    await expect(dialog.locator(".seq-step").first()).toContainText("답안 확인");
    await expect(
      dialog.getByRole("button", { name: "답안 확인 위로 이동" }),
    ).toBeHidden();
    await dialog.getByRole("button", { name: "발표 3분 위로 이동" }).click();
    await expect(dialog.locator(".seq-step").first()).toContainText("발표 3분");
    await expect(dialog.locator(".seq-step").nth(1)).toContainText("답안 확인");

    await dialog.locator("#seq-save").click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("[data-toast]")).toHaveText(
      "수업 리듬을 저장했어요.",
    );

    let card = sequenceCard(page, "나의 수업 리듬");
    await expect(card).toBeVisible();
    await expect(card).toContainText("발표 3분 → 답안 확인");
    await expect(card).toContainText("2단계 · 총 6분");
    await expect(card).toContainText("내 리듬");
    await expect(card.getByRole("button", { name: /시작/ })).toBeFocused();

    // Persisted in localStorage under v2:sequences and after reload.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const raw = localStorage.getItem("talking-timer:v2:sequences");
          return raw ? (JSON.parse(raw) as unknown[]).length : 0;
        }),
      )
      .toBe(1);
    await page.reload();
    await openSequencesPanel(page);
    card = sequenceCard(page, "나의 수업 리듬");
    await expect(card).toContainText("발표 3분 → 답안 확인");

    // Start the custom rhythm; custom step uses custom announcements.
    await card.getByRole("button", { name: /시작/ }).click();
    await expect(page.locator("#timer-kicker")).toHaveText(
      "수업 리듬 · 나의 수업 리듬 · 1/2 단계",
    );
    await expect(page.locator("#timer-preset-label")).toHaveText("발표 3분");
    await expect(page.locator("#timer-status-detail")).toHaveText(
      "집중 타이머 · 다음: 답안 확인",
    );
    await page.locator("#skip-step-btn").click();
    await expect(page.locator("#timer-preset-label")).toHaveText("답안 확인");
    await expect(page.locator("#timer-time")).toHaveText("03:00");
    await expect(page.locator("#caption-text")).toHaveText(
      "삼분 타이머를 시작합니다.",
    );
    await page.locator("#skip-step-btn").click();
    await expect(
      page.getByRole("heading", { name: "수업 리듬을 마쳤어요!" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "홈으로" }).click();
    await expect(page.locator("#home-title")).toBeVisible();

    // Edit: rename and remove the second step.
    await openSequencesPanel(page);
    card = sequenceCard(page, "나의 수업 리듬");
    await card.getByRole("button", { name: /편집/ }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("#sequence-editor-title")).toHaveText(
      "수업 리듬 편집",
    );
    await expect(dialog.locator("#seq-name")).toHaveValue("나의 수업 리듬");
    await dialog.locator("#seq-name").fill("수정한 리듬");
    await dialog.getByRole("button", { name: "답안 확인 삭제" }).click();
    await expect(dialog.locator(".seq-step")).toHaveCount(1);
    await dialog.locator("#seq-save").click();
    await expect(dialog).toBeHidden();

    const editedCard = sequenceCard(page, "수정한 리듬");
    await expect(editedCard).toContainText("발표 3분");
    await expect(editedCard).toContainText("1단계 · 총 3분");
    await expect(sequenceCard(page, "나의 수업 리듬")).toHaveCount(0);

    // Duplicate a built-in rhythm, then delete the edited one.
    await page
      .locator(`[data-sequence-card="${GROUP_SEQUENCE}"]`)
      .getByRole("button", { name: /복제/ })
      .click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("#sequence-editor-title")).toHaveText(
      "수업 리듬 복제",
    );
    await expect(dialog.locator("#seq-name")).toHaveValue(
      "모둠 → 발표 → 정리 복사본",
    );
    await expect(dialog.locator(".seq-step")).toHaveCount(3);
    await dialog.locator("#seq-save").click();
    await expect(dialog).toBeHidden();
    const copyCard = sequenceCard(page, "모둠 → 발표 → 정리 복사본");
    await expect(copyCard).toBeVisible();
    await expect(copyCard).toContainText("3단계 · 총 10분");
    await expect(copyCard).toContainText("내 리듬");

    await editedCard.getByRole("button", { name: /삭제/ }).click();
    const confirm = page.getByRole("dialog");
    await expect(page.locator("#confirm-dialog-title")).toHaveText(
      "수업 리듬을 삭제할까요?",
    );
    await expect(page.locator("#confirm-dialog-message")).toContainText(
      "수정한 리듬",
    );
    await confirm.getByRole("button", { name: "삭제" }).click();
    await expect(confirm).toBeHidden();
    await expect(page.locator("[data-toast]")).toHaveText(
      "수업 리듬을 삭제했어요.",
    );
    await expect(sequenceCard(page, "수정한 리듬")).toHaveCount(0);
    await expect(sequenceCard(page, "모둠 → 발표 → 정리 복사본")).toBeVisible();
    await expect(page.locator("#new-sequence-btn")).toBeFocused();
  });
});
