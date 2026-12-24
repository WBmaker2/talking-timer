import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, preparePage, readSpeech, test } from "./helpers";

const KEYS = {
  settings: "talking-timer:v2:settings",
  recent: "talking-timer:v2:recent",
  announcements: "talking-timer:v2:announcements",
  sequences: "talking-timer:v2:sequences",
  presets: "talking-timer:v2:presets",
  milestones: "talking-timer:v2:milestones",
  active: "talking-timer:v2:active",
} as const;

/** Seeds localStorage once per tab (survives later reloads after clearing). */
async function seedStorage(page: Page, entries: Record<string, unknown>): Promise<void> {
  await page.addInitScript((map: Record<string, unknown>) => {
    try {
      if (sessionStorage.getItem("__seeded_storage")) return;
      sessionStorage.setItem("__seeded_storage", "1");
      for (const [key, value] of Object.entries(map)) {
        if (localStorage.getItem(key) == null) {
          localStorage.setItem(key, JSON.stringify(value));
        }
      }
    } catch {
      // Storage unavailable: the test will fail on its assertions.
    }
  }, entries);
}

async function clearAppStorage(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("talking-timer:")) localStorage.removeItem(key);
    }
  });
}

const SEED_SEQUENCE = {
  id: "seq-shared",
  label: "공유 리듬",
  builtIn: false,
  steps: [
    { id: "shared-step-1", presetId: "group5", label: "모둠 5분", minutes: 5, kind: "focus" },
    { id: "shared-step-2", presetId: "cleanup2", label: "정리 2분", minutes: 2, kind: "focus" },
  ],
};

const SEED_PRESET = {
  id: "user-abc",
  label: "받아쓰기",
  minutes: 10,
  kind: "focus",
};

const SEED_MILESTONE = {
  id: "ms-a",
  secondsBeforeEnd: 180,
  text: "3분 남았습니다.",
};

test.describe("전체 백업(v3)과 v2 가져오기 호환", () => {
  test("설정·문구·프리셋·알림 시점·리듬을 내보내고 초기화한 뒤 그대로 복원한다", async ({
    page,
  }) => {
    await seedStorage(page, {
      [KEYS.settings]: { theme: "chalkboard", displaySize: "large", wakeLock: false },
      [KEYS.announcements]: { group5: { min1: "곧 끝나요!" } },
      [KEYS.sequences]: [SEED_SEQUENCE],
      [KEYS.presets]: [SEED_PRESET],
      [KEYS.milestones]: [SEED_MILESTONE],
    });
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/#/settings");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "chalkboard");
    await expect(page.locator("html")).toHaveClass(/display-large/);
    await expect(page.locator("#user-preset-list")).toContainText("받아쓰기");
    await expect(page.locator("#milestone-list")).toContainText("3분 전");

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
      announcements: { group5: { min1: "곧 끝나요!" } },
      sequences: [SEED_SEQUENCE],
      presets: [SEED_PRESET],
      milestones: [SEED_MILESTONE],
    });
    expect(parsed.settings).toMatchObject({
      theme: "chalkboard",
      displaySize: "large",
      wakeLock: false,
    });
    await expect(page.locator("#library-message")).toHaveText(
      "JSON 파일을 내려받았어요.",
    );

    // Wipe everything and reload → defaults.
    await clearAppStorage(page);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.locator("html")).not.toHaveClass(/display-large/);
    await expect(page.locator("#user-preset-list .preset-row")).toHaveCount(0);
    await expect(page.locator("#milestone-list .milestone-row")).toHaveCount(0);

    // Import the backup.
    await page.locator("#import-library-input").setInputFiles({
      name: "talking-timer-library.json",
      mimeType: "application/json",
      buffer: Buffer.from(exportedText, "utf8"),
    });
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(page.locator("#confirm-dialog-title")).toHaveText("가져올까요?");
    await expect(page.locator("#confirm-dialog-message")).toHaveText(
      "설정, 문구 1개, 나만의 프리셋 1개, 추가 알림 시점 1개, 수업 리듬 1개를 가져옵니다. 같은 문구는 덮어쓰고, 같은 ID의 항목은 바꿔요.",
    );
    await dialog.getByRole("button", { name: "가져오기" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("[data-toast]")).toHaveText("가져왔어요.");
    await expect(page.locator("#library-message")).toHaveText("가져왔어요.");

    // Everything is restored: settings, texts, presets, milestones, rhythm.
    await expect(page.locator("html")).toHaveAttribute("data-theme", "chalkboard");
    await expect(page.locator("html")).toHaveClass(/display-large/);
    await expect(page.getByLabel("화면 테마")).toHaveValue("chalkboard");
    await expect(page.getByLabel("글자 크기")).toHaveValue("large");
    await expect(page.getByRole("switch", { name: "화면 자동 꺼짐 방지" })).not.toBeChecked();
    await expect(page.locator("#user-preset-list")).toContainText("받아쓰기");
    await expect(page.locator("#milestone-list")).toContainText("3분 전");
    await expect(page.locator("#milestone-list")).toContainText("3분 남았습니다.");
    await page.locator("#announcement-preset-select").selectOption("group5");
    await expect(page.locator("#announcement-min1")).toHaveValue("곧 끝나요!");

    // Home shows the restored preset tile and rhythm card.
    await page.getByRole("button", { name: "뒤로" }).click();
    await expect(
      page.locator("[data-user-preset-id='user-abc']"),
    ).toContainText("받아쓰기");
    await page.locator("#board-mode-sequences").click();
    await expect(
      page.locator(".sequence-card").filter({ hasText: "공유 리듬" }),
    ).toContainText("모둠 5분 → 정리 2분");
  });

  test("예전 v2 파일(문구·리듬만)도 그대로 가져온다", async ({ page }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/#/settings");
    const v2File = {
      format: "talking-timer-library",
      version: 2,
      exportedAt: "2026-12-24T00:00:00.000Z",
      announcements: { group5: { start: "옛 시작" } },
      sequences: [SEED_SEQUENCE],
    };
    await page.locator("#import-library-input").setInputFiles({
      name: "v2-library.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(v2File), "utf8"),
    });
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(page.locator("#confirm-dialog-message")).toHaveText(
      "문구 1개, 수업 리듬 1개를 가져옵니다. 같은 문구는 덮어쓰고, 같은 ID의 항목은 바꿔요.",
    );
    await dialog.getByRole("button", { name: "가져오기" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("[data-toast]")).toHaveText("가져왔어요.");
    // Settings stay untouched by an old file.
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.locator("#announcement-preset-select").selectOption("group5");
    await expect(page.locator("#announcement-start")).toHaveValue("옛 시작");
    await expect(page.locator("#user-preset-list .preset-row")).toHaveCount(0);
    await page.getByRole("button", { name: "뒤로" }).click();
    await page.locator("#board-mode-sequences").click();
    await expect(
      page.locator(".sequence-card").filter({ hasText: "공유 리듬" }),
    ).toContainText("모둠 5분 → 정리 2분");
  });
});

test.describe("서버 없는 공유 링크", () => {
  test("공유 링크를 만들고, 그 링크로 문구·프리셋·알림 시점·리듬을 가져온다", async ({
    page,
  }) => {
    await seedStorage(page, {
      [KEYS.announcements]: { custom: { start: "{분}분 공유 시작!" } },
      [KEYS.sequences]: [SEED_SEQUENCE],
      [KEYS.presets]: [
        { id: "user-share", label: "공유 프리셋", minutes: 7, kind: "focus" },
      ],
      [KEYS.milestones]: [
        { id: "ms-share", secondsBeforeEnd: 120, text: "2분 남았습니다." },
      ],
    });
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/#/settings");
    await page.locator("#share-link-btn").click();
    await expect(page.locator("#share-link-row")).toBeVisible();
    const link = await page.locator("#share-link-output").inputValue();
    expect(link).toMatch(/^http:\/\/127\.0\.0\.1:4173\/\?share=[A-Za-z0-9_-]+$/);
    await expect(page.locator("#library-message")).toContainText("공유 링크를 만들었어요");

    await page.locator("#copy-share-link-btn").click();
    await expect(page.locator("#library-message")).toHaveText(
      /링크를 (복사했어요|길게 눌러 직접 복사해 주세요)\./,
    );

    const code = new URL(link).searchParams.get("share") as string;

    // Open the link in a clean browser state (another teacher's device).
    await clearAppStorage(page);
    await page.goto(link);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(page.locator("#confirm-dialog-title")).toHaveText(
      "공유 링크를 가져올까요?",
    );
    await expect(page.locator("#confirm-dialog-message")).toHaveText(
      "문구 1개, 나만의 프리셋 1개, 추가 알림 시점 1개, 수업 리듬 1개를 가져옵니다. 같은 문구는 덮어쓰고, 같은 ID의 항목은 바꿔요.",
    );
    // Share links never carry settings.
    await expect(page.locator("#confirm-dialog-message")).not.toContainText("설정");
    expect(new URL(page.url()).search).toBe("");

    await dialog.getByRole("button", { name: "가져오기" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("[data-toast]")).toHaveText("가져왔어요.");
    await expect(page.locator("#home-title")).toBeVisible();

    const tile = page.locator("[data-user-preset-id='user-share']");
    await expect(tile).toContainText("공유 프리셋");
    // The shared custom start text is applied to the shared user preset.
    await tile.click();
    await expect(page.locator("#timer-preset-label")).toHaveText("공유 프리셋");
    await expect(page.locator("#timer-time")).toHaveText("07:00");
    await expect(page.locator("#caption-text")).toHaveText("칠분 공유 시작!");
    expect((await readSpeech(page)).spoken).toEqual(["칠분 공유 시작!"]);

    // The imported code is valid regardless of the URL parameter name.
    expect(code.length).toBeGreaterThan(20);
  });

  test("잘못된 공유 링크는 안내만 띄우고 아무것도 바꾸지 않는다", async ({ page }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await page.goto("/?share=!!!bad");
    await expect(page.locator("[data-toast]")).toHaveText(
      "말하는 교실 타이머에서 내보낸 파일이 아니에요.",
    );
    await expect(page.locator("#home-title")).toBeVisible();
    await expect(page.locator("dialog.confirm-dialog")).not.toHaveAttribute("open", "");
    expect(new URL(page.url()).search).toBe("");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), KEYS.presets),
    ).toBeNull();
  });
});
