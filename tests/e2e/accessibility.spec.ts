import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, preparePage, seedSettings, test } from "./helpers";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const THEMES = ["light", "dark", "contrast"] as const;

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
});
