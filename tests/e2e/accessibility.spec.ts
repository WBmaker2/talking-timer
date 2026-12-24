import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import {
  expect,
  preparePage,
  seedSettings,
  setDocumentVisibility,
  test,
} from "./helpers";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const THEMES = ["light", "dark", "contrast", "chalkboard"] as const;

async function analyze(page: Page): Promise<void> {
  // Scan final colours with transitions disabled so axe does not sample an
  // in-flight opacity fade (for example the modal or toast entrance).
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(60);
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const summary = results.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    help: violation.help,
    nodes: violation.nodes.map((node) => ({
      target: node.target,
      summary: node.failureSummary,
    })),
  }));
  expect(summary, JSON.stringify(summary, null, 2)).toEqual([]);
}

test.describe("자동 접근성 검사 (axe, WCAG 2.0/2.1/2.2 A·AA)", () => {
  for (const theme of THEMES) {
    test(`홈 — ${theme} 테마`, async ({ page }) => {
      await preparePage(page, { speech: "ko", audio: false });
      await seedSettings(page, { theme });
      await page.goto("/");
      await expect(page.locator("#home-title")).toBeVisible();
      await analyze(page);
    });

    test(`설정 — ${theme} 테마`, async ({ page }) => {
      await preparePage(page, { speech: "ko", audio: false });
      await seedSettings(page, { theme });
      await page.goto("/#/settings");
      await expect(
        page.getByRole("heading", { level: 1, name: "설정" }),
      ).toBeVisible();
      await analyze(page);
    });

    test(`타이머 실행 화면 — ${theme} 테마`, async ({ page }) => {
      await preparePage(page, { speech: "ko", audio: false });
      await seedSettings(page, { theme });
      await page.goto("/");
      await page.getByRole("button", { name: "모둠 5분 시작" }).click();
      await expect(page.locator("#caption-text")).toHaveText(
        "모둠 활동을 시작합니다. 5분 있습니다.",
      );
      await analyze(page);
    });
  }

  test("일시정지·확인 대화상자·종료 화면·업데이트 내역 대화상자", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: false, clock: true });
    await page.goto("/");
    await page.getByRole("button", { name: "발표 3분 시작" }).click();
    await expect(page.locator("#timer-time")).toHaveText("03:00");

    // Paused state
    await page.getByRole("button", { name: "일시정지" }).click();
    await expect(page.locator("#paused-badge")).toBeVisible();
    await analyze(page);

    // Confirmation dialog (modal)
    await page.locator("#reset-timer-btn").click();
    const confirm = page.getByRole("dialog");
    await expect(confirm).toBeVisible();
    await analyze(page);
    await confirm.getByRole("button", { name: "계속하기" }).click();
    await expect(confirm).toBeHidden();

    // Finished state
    await page.getByRole("button", { name: "계속하기" }).click();
    await page.clock.fastForward(180_000);
    await expect(page.locator("#finish-headline")).toBeVisible();
    await analyze(page);

    // Home with a recent-preset chip + update history modal
    await page.getByRole("button", { name: "홈으로" }).click();
    await expect(page.locator("#home-title")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /최근 사용: 발표 3분 시작/ }),
    ).toBeVisible();
    await analyze(page);
    await page.getByRole("button", { name: "업데이트 내역" }).click();
    const logDialog = page.getByRole("dialog", { name: "업데이트 내역" });
    await expect(logDialog).toBeVisible();
    await analyze(page);
  });

  test("키보드 단축키 도움말 대화상자", async ({ page }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/");
    await page.locator("#open-shortcuts-btn").click();
    const dialog = page.getByRole("dialog", { name: "키보드 단축키" });
    await expect(dialog).toBeVisible();
    await analyze(page);
  });

  test("수업 리듬 패널·편집 모달·대기 화면·완료 요약", async ({ page }) => {
    await preparePage(page, { speech: "ko", audio: false, clock: true });
    await page.goto("/");
    await page.locator("#board-mode-sequences").click();
    await expect(page.locator("#sequences-panel")).toBeVisible();
    await analyze(page);

    await page.locator("#new-sequence-btn").click();
    const editor = page.locator("dialog.sequence-editor-dialog");
    await expect(editor).toBeVisible();
    await editor.locator("#seq-name").fill("점검용 수업 리듬");
    await editor.locator("#seq-add-step").click();
    await expect(editor.locator(".seq-step")).toHaveCount(1);
    await analyze(page);
    await editor.locator("#seq-cancel").click();
    await expect(editor).toBeHidden();

    // Interstitial + final summary screens. Hiding the tab while the step ends
    // parks the interstitial (no auto-advance), so the clock can keep flowing
    // for axe while the interstitial UI stays on screen for inspection.
    await page
      .locator('[data-sequence-card="builtin-exam-cleanup"]')
      .getByRole("button", { name: /시작/ })
      .click();
    await expect(page.locator("#timer-time")).toHaveText("20:00");
    await setDocumentVisibility(page, "hidden");
    await page.clock.fastForward(20 * 60_000);
    await expect(page.locator("#timer-status-text")).toHaveText("다음 단계");
    await analyze(page);

    await setDocumentVisibility(page, "visible");
    await page.getByRole("button", { name: "바로 시작" }).click();
    await expect(page.locator("#timer-preset-label")).toHaveText("정리 2분");
    await page.clock.fastForward(2 * 60_000);
    await expect(
      page.getByRole("heading", { name: "수업 리듬을 마쳤어요!" }),
    ).toBeVisible();
    await analyze(page);
  });

  test("시험 모드 타이머 화면", async ({ page }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await seedSettings(page, { examMode: true });
    await page.goto("/");
    await page.getByRole("button", { name: "모둠 5분 시작" }).click();
    await expect(page.locator("#exam-badge")).toBeVisible();
    await expect(page.locator("#caption-text")).toHaveText(
      "모둠 활동을 시작합니다. 5분 있습니다.",
    );
    await analyze(page);
  });

  test("v3 화면: 나만의 프리셋·알림 시점·프리셋 편집 모달·화면 잠금", async ({ page }) => {
    await preparePage(page, { speech: "ko", audio: false, clock: true });
    await seedSettings(page, { wakeLock: false });
    await page.addInitScript(() => {
      if (localStorage.getItem("talking-timer:v2:presets")) return;
      localStorage.setItem(
        "talking-timer:v2:presets",
        JSON.stringify([
          { id: "user-a11y", label: "받아쓰기", minutes: 10, kind: "focus" },
        ]),
      );
      localStorage.setItem(
        "talking-timer:v2:milestones",
        JSON.stringify([
          { id: "ms-a11y", secondsBeforeEnd: 180, text: "3분 남았습니다." },
        ]),
      );
    });
    await page.goto("/#/settings");
    await expect(page.locator("#user-preset-list")).toContainText("받아쓰기");
    await expect(page.locator("#milestone-list")).toContainText("3분 전");
    await analyze(page);

    await page.locator("#new-preset-btn").click();
    const editor = page.locator("dialog.preset-editor-dialog");
    await expect(editor).toBeVisible();
    await analyze(page);
    await editor.locator("#preset-cancel").click();
    await expect(editor).toBeHidden();

    await page.getByRole("button", { name: "뒤로" }).click();
    await page.getByRole("button", { name: "모둠 5분 시작" }).click();
    await expect(page.locator("#timer-time")).toHaveText("05:00");
    await page.locator("#lock-screen-btn").click();
    await expect(page.locator("#lock-overlay")).toBeVisible();
    await analyze(page);
  });
});
