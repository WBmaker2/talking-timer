/*
 * Captures real screenshots of the built app for the PWA install prompt.
 * Usage: npm run build && npm run preview   (in another terminal)
 *        node scripts/capture-screenshots.mjs
 */
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "public", "screenshots");
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:4173/";

const STUB_SPEECH = () => {
  const w = window;
  const voices = [
    {
      lang: "ko-KR",
      name: "한국어 음성",
      localService: true,
      default: true,
      voiceURI: "ko",
    },
  ];
  const synth = {
    getVoices: () => voices,
    speak: () => undefined,
    cancel: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  Object.defineProperty(w, "speechSynthesis", { value: synth, configurable: true });
  Object.defineProperty(w, "SpeechSynthesisUtterance", {
    value: class {
      constructor(text = "") {
        this.text = text;
        this.lang = "";
        this.rate = 1;
        this.pitch = 1;
        this.volume = 1;
        this.voice = null;
      }
    },
    configurable: true,
  });
};

async function prepareForScreenshot(context, page) {
  await context.addInitScript(STUB_SPEECH);
  await page.goto(BASE);
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem(
      "talking-timer:v2:settings",
      JSON.stringify({ wakeLock: false }),
    );
  });
  await page.reload();
  await page.waitForSelector("#home-title");
  await page.waitForFunction(
    () => document.querySelector("#home-voice-state")?.textContent === "음성 켜짐",
  );
}

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch();

try {
  // Wide home + timer screens.
  const wide = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  const page = await wide.newPage();
  await prepareForScreenshot(wide, page);
  await page.screenshot({ path: join(OUT, "home-wide.png") });

  await page.locator('[data-preset-id="group5"]').click();
  await page.waitForSelector("#timer-time");
  await page.waitForFunction(
    () => document.querySelector("#caption-text")?.textContent?.includes("모둠 활동을 시작합니다."),
  );
  await page.screenshot({ path: join(OUT, "timer-wide.png") });
  await wide.close();

  // Narrow (phone-width) home screen.
  const narrow = await browser.newContext({
    viewport: { width: 540, height: 960 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  const mobile = await narrow.newPage();
  await prepareForScreenshot(narrow, mobile);
  await mobile.screenshot({ path: join(OUT, "home-narrow.png") });
  await narrow.close();

  console.log("Captured PWA screenshots in public/screenshots");
} finally {
  await browser.close();
}
