import {
  START_TIME,
  expect,
  installWakeLockSpy,
  preparePage,
  readAudio,
  readWakeLockSpy,
  seedSettings,
  setDocumentVisibility,
  test,
} from "./helpers";

test.describe("화면 켜짐 유지 (Wake Lock)", () => {
  test("실행 중 요청하고 일시정지·숨김·종료 시 해제하며 복귀 시 다시 요청한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: false, clock: true });
    await installWakeLockSpy(page);
    await page.goto("/");
    await page.clock.pauseAt(START_TIME + 60_000);

    await page.getByRole("button", { name: "정리 2분 시작" }).click();
    await expect
      .poll(async () => (await readWakeLockSpy(page)).requests)
      .toEqual(["screen"]);
    expect((await readWakeLockSpy(page)).released).toEqual([false]);

    // Pause releases the lock.
    await page.getByRole("button", { name: "일시정지" }).click();
    await expect
      .poll(async () => (await readWakeLockSpy(page)).released)
      .toEqual([true]);

    // Resume acquires a fresh lock without reusing the released sentinel.
    await page.getByRole("button", { name: "계속하기" }).click();
    await expect
      .poll(async () => (await readWakeLockSpy(page)).requests)
      .toEqual(["screen", "screen"]);
    expect((await readWakeLockSpy(page)).released).toEqual([true, false]);

    // Hiding the tab releases; returning re-acquires.
    await setDocumentVisibility(page, "hidden");
    await expect
      .poll(async () => (await readWakeLockSpy(page)).released)
      .toEqual([true, true]);
    await setDocumentVisibility(page, "visible");
    await expect
      .poll(async () => (await readWakeLockSpy(page)).requests)
      .toEqual(["screen", "screen", "screen"]);
    expect((await readWakeLockSpy(page)).released).toEqual([true, true, false]);

    // Finishing releases the last lock and does not request another one.
    await page.clock.fastForward(120_000);
    await expect(page.locator("#finish-headline")).toBeVisible();
    expect((await readWakeLockSpy(page)).released).toEqual([true, true, true]);
    expect((await readWakeLockSpy(page)).requests).toHaveLength(3);
  });

  test("설정에서 화면 켜짐 유지를 끄면 잠금을 요청하지 않는다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await seedSettings(page, { wakeLock: false });
    await installWakeLockSpy(page);
    await page.goto("/");
    await page.getByRole("button", { name: "정리 2분 시작" }).click();
    await expect(page.locator("#timer-time")).toHaveText("02:00");
    // Give a pending promise a chance to run, then assert nothing was requested.
    await page.waitForTimeout(100);
    expect((await readWakeLockSpy(page)).requests).toEqual([]);
  });
});

test.describe("집중 소리 (Web Audio 합성)", () => {
  test("실행 중에만 재생되고 일시정지·음소거·숨김·종료에서 멈췄다가 조건이 맞으면 다시 시작한다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await seedSettings(page, { focusSound: "rain", focusVolume: 50 });
    await page.goto("/");
    await page.clock.pauseAt(START_TIME + 60_000);

    await page.getByRole("button", { name: "모둠 5분 시작" }).click();
    await expect
      .poll(async () => (await readAudio(page)).bufferStarts)
      .toBe(1);
    let audio = await readAudio(page);
    expect(audio.bufferSourcesCreated).toBe(1);
    // Rain uses one slow LFO oscillator; the end chime has not played yet.
    expect(audio.oscillatorsStarted).toBe(1);

    // Pause stops the bed with a fade (source.stop scheduled once).
    await page.getByRole("button", { name: "일시정지" }).click();
    await expect
      .poll(async () => (await readAudio(page)).bufferStops)
      .toBe(1);
    expect((await readAudio(page)).bufferStarts).toBe(1);

    // Resume starts a fresh loop.
    await page.getByRole("button", { name: "계속하기" }).click();
    await expect
      .poll(async () => (await readAudio(page)).bufferStarts)
      .toBe(2);

    // Mute stops it; unmute starts it again while running.
    await page.locator("#mute-btn").click();
    await expect
      .poll(async () => (await readAudio(page)).bufferStops)
      .toBe(2);
    await page.locator("#mute-btn").click();
    await expect
      .poll(async () => (await readAudio(page)).bufferStarts)
      .toBe(3);

    // Hiding the tab stops the running bed. If the AudioContext never reached
    // "running" in a headless environment (seen in Firefox on Linux CI),
    // suspend() is not called again — stopping the source is the reliable part.
    await setDocumentVisibility(page, "hidden");
    await expect
      .poll(async () => (await readAudio(page)).bufferStops)
      .toBe(3);
    await setDocumentVisibility(page, "visible");
    await expect
      .poll(async () => (await readAudio(page)).bufferStarts)
      .toBe(4);

    // Finish stops the focus sound and plays the chime instead.
    await page.clock.fastForward(300_000);
    await expect(page.locator("#finish-headline")).toBeVisible();
    audio = await readAudio(page);
    // Four fresh rain layers each start one slow LFO (4), then the finish
    // chime schedules four sine tones (4) = 8 oscillator starts in total.
    expect(audio.oscillatorsStarted).toBe(8);
    expect(audio.bufferStops).toBe(4);
    expect(audio.bufferStarts).toBe(4);
  });

  test("볼륨 슬라이더를 바꾸면 실행 중인 집중 소리에 바로 반영된다", async ({
    page,
  }) => {
    await preparePage(page, { speech: "ko", audio: true, clock: true });
    await seedSettings(page, { focusSound: "pink", focusVolume: 40 });
    await page.goto("/");
    await page.clock.pauseAt(START_TIME + 60_000);
    await page.getByRole("button", { name: "모둠 5분 시작" }).click();
    await expect
      .poll(async () => (await readAudio(page)).bufferStarts)
      .toBe(1);

    await page.getByRole("button", { name: "설정" }).click();
    const volume = page.locator("#set-focusVolume");
    await volume.evaluate((element) => {
      const input = element as HTMLInputElement;
      input.value = "80";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await expect(page.locator("#output-focusVolume")).toHaveText("80%");

    // Changing volume must not restart the loop; it only ramps the gain.
    expect((await readAudio(page)).bufferSourcesCreated).toBe(1);
    await expect
      .poll(async () => (await readAudio(page)).bufferStarts)
      .toBe(1);

    // Changing the colour while running replaces the loop.
    await page.getByLabel("집중 소리", { exact: true }).selectOption({ label: "브라운" });
    await expect
      .poll(async () => (await readAudio(page)).bufferStarts)
      .toBe(2);

    // Turning focus sound off stops the current layer. Switching pink → brown
    // already stopped the pink layer, so the brown layer is the second stop.
    await page.getByLabel("집중 소리", { exact: true }).selectOption({ label: "무음" });
    await expect
      .poll(async () => (await readAudio(page)).bufferStops)
      .toBe(2);
  });
});

test.describe("전체 화면", () => {
  test("버튼과 F 단축키로 전체 화면을 드나들 수 있다", async ({ page }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await seedSettings(page, { wakeLock: false });
    await page.goto("/");
    await page.getByRole("button", { name: "발표 3분 시작" }).click();

    const button = page.locator("#fullscreen-btn");
    await expect(button).toBeVisible();
    await expect(button).toHaveText("전체 화면");

    await button.click();
    await expect
      .poll(() => page.evaluate(() => Boolean(document.fullscreenElement)))
      .toBe(true);
    await expect(button).toHaveText("전체 화면 나가기");

    await page.keyboard.press("f");
    await expect
      .poll(() => page.evaluate(() => Boolean(document.fullscreenElement)))
      .toBe(false);
    await expect(button).toHaveText("전체 화면");

    await button.click();
    await expect
      .poll(() => page.evaluate(() => Boolean(document.fullscreenElement)))
      .toBe(true);
    await button.click();
    await expect
      .poll(() => page.evaluate(() => Boolean(document.fullscreenElement)))
      .toBe(false);
    await expect(button).toHaveText("전체 화면");
  });

  test("전체 화면 요청이 실패하면 버튼을 숨기고 안내한다", async ({ page }) => {
    await preparePage(page, { speech: "ko", audio: false });
    await seedSettings(page, { wakeLock: false });
    await page.addInitScript(() => {
      Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
        configurable: true,
        value: () => Promise.reject(new Error("blocked")),
      });
    });
    await page.goto("/");
    await page.getByRole("button", { name: "발표 3분 시작" }).click();

    const button = page.locator("#fullscreen-btn");
    await expect(button).toBeVisible();
    await button.click();
    await expect(button).toBeHidden();
    await expect(page.locator("[data-toast]")).toHaveText(
      "이 브라우저에서는 전체 화면을 사용할 수 없어요.",
    );
    await expect(page.locator("#timer-time")).toHaveText("03:00");
  });
});
