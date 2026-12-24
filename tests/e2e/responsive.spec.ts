import {
  expect,
  expectNoHorizontalOverflow,
  preparePage,
  test,
} from "./helpers";

test.describe("작은 화면과 확대", () => {
  test.describe("320px 폭", () => {
    test.use({ viewport: { width: 320, height: 640 } });

    test("홈·타이머·설정이 가로 스크롤 없이 동작하고 주요 버튼이 56px 이상이다", async ({
      page,
    }) => {
      await preparePage(page, { speech: "ko", audio: false });
      await page.goto("/");

      await expectNoHorizontalOverflow(page);
      await expect(page.locator("#home-title")).toBeVisible();
      const tile = page.getByRole("button", { name: "발표 3분 시작" });
      const tileBox = await tile.boundingBox();
      expect(tileBox?.width ?? 0).toBeGreaterThanOrEqual(56);
      expect(tileBox?.height ?? 0).toBeGreaterThanOrEqual(56);

      // Custom time form also fits in one column.
      const customBox = await page.locator("#custom-form").boundingBox();
      expect(customBox?.width ?? 999).toBeLessThanOrEqual(320);

      await tile.click();
      await expect(page.locator("#timer-time")).toHaveText("03:00");
      await expectNoHorizontalOverflow(page);

      // Topbar controls stay visible and at least 56px square.
      for (const selector of ["#mute-btn", "#timer-settings-btn", "#fullscreen-btn"]) {
        const box = await page.locator(selector).boundingBox();
        expect(box?.width ?? 0, selector).toBeGreaterThanOrEqual(56);
        expect(box?.height ?? 0, selector).toBeGreaterThanOrEqual(56);
      }

      for (const selector of [
        "#primary-time-btn",
        "#add-minute-btn",
        "#reset-timer-btn",
      ]) {
        const box = await page.locator(selector).boundingBox();
        expect(box?.width ?? 0, selector).toBeGreaterThanOrEqual(56);
        expect(box?.height ?? 0, selector).toBeGreaterThanOrEqual(56);
      }

      // Remaining time and the control buttons do not overlap.
      const timeBox = await page.locator("#timer-time").boundingBox();
      const controlsBox = await page.locator("#timer-controls").boundingBox();
      expect((timeBox?.y ?? 0) + (timeBox?.height ?? 0)).toBeLessThanOrEqual(
        controlsBox?.y ?? 0,
      );

      await page.locator("#timer-settings-btn").click();
      await expect(page).toHaveURL(/#\/settings$/);
      await expectNoHorizontalOverflow(page);
      await expect(page.getByRole("heading", { level: 1, name: "설정" })).toBeVisible();
      const resetBox = await page.locator("#settings-reset-btn").boundingBox();
      expect(resetBox?.width ?? 0).toBeGreaterThanOrEqual(56);
      expect(resetBox?.height ?? 0).toBeGreaterThanOrEqual(56);

      // The back button remains usable at this width.
      await page.getByRole("button", { name: "뒤로" }).click();
      await expect(page.locator("#timer-time")).toHaveText("03:00");
    });
  });

  test.describe("교실 PC 해상도 (1366×768)", () => {
    test.use({ viewport: { width: 1366, height: 768 } });

    test("홈의 모든 프리셋과 사용자 지정 입력이 스크롤 없이 한 화면에 들어온다", async ({
      page,
    }) => {
      await preparePage(page, { speech: "ko", audio: false });
      await page.goto("/");
      await expect(page.locator("#home-title")).toBeVisible();

      const home = await page.evaluate(() => ({
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
      }));
      expect(home.scrollHeight).toBeLessThanOrEqual(home.innerHeight);

      for (const selector of [
        '[data-preset-tile="presentation3"]',
        '[data-preset-tile="group5"]',
        '[data-preset-tile="exam20"]',
        '[data-preset-tile="break10"]',
        '[data-preset-tile="cleanup2"]',
        "#custom-form",
        "#open-update-log-btn",
      ]) {
        const box = await page.locator(selector).boundingBox();
        expect(box?.y ?? 9999, selector).toBeGreaterThanOrEqual(0);
        expect((box?.y ?? 0) + (box?.height ?? 0), selector).toBeLessThanOrEqual(
          768,
        );
      }

      await page.getByRole("button", { name: "모둠 5분 시작" }).click();
      await expect(page.locator("#timer-time")).toHaveText("05:00");
      const timer = await page.evaluate(() => ({
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
      }));
      expect(timer.scrollHeight).toBeLessThanOrEqual(timer.innerHeight);
      await expect(page.locator("#reset-timer-btn")).toBeInViewport();
    });
  });

  test.describe("200% 확대에 해당하는 좁은 화면 (683×384)", () => {
    test.use({ viewport: { width: 683, height: 384 } });

    test("타이머 숫자와 조작 버튼이 겹치지 않고 가로 스크롤이 생기지 않는다", async ({
      page,
    }) => {
      await preparePage(page, { speech: "ko", audio: false });
      await page.goto("/");
      await expectNoHorizontalOverflow(page);

      await page.getByRole("button", { name: "모둠 5분 시작" }).click();
      await expect(page.locator("#timer-time")).toHaveText("05:00");
      await expectNoHorizontalOverflow(page);

      const timeBox = await page.locator("#timer-time").boundingBox();
      const progressBox = await page.locator(".timer-progress").boundingBox();
      const controlsBox = await page.locator("#timer-controls").boundingBox();
      expect((timeBox?.y ?? 0) + (timeBox?.height ?? 0)).toBeLessThanOrEqual(
        progressBox?.y ?? 0,
      );
      expect((progressBox?.y ?? 0) + (progressBox?.height ?? 0)).toBeLessThanOrEqual(
        controlsBox?.y ?? 0,
      );

      // Everything is reachable by scrolling vertically.
      await page.locator("#reset-timer-btn").scrollIntoViewIfNeeded();
      await expect(page.locator("#reset-timer-btn")).toBeVisible();
    });
  });
});
