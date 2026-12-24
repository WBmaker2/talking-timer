import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Runs Lighthouse once against a built preview (or LIGHTHOUSE_URL) and fails
 * when performance / accessibility / best-practices fall below the budget.
 * Requires a Chrome/Chromium binary (CHROME_PATH is honoured by Lighthouse).
 */
const url = process.env.LIGHTHOUSE_URL ?? "http://127.0.0.1:4173/";
const thresholds = {
  performance: 90,
  accessibility: 100,
  "best-practices": 90,
};

const outDir = mkdtempSync(join(tmpdir(), "talking-timer-lighthouse-"));
const outFile = join(outDir, "lh.json");
const result = spawnSync(
  "npx",
  [
    "--yes",
    "lighthouse@12.6.0",
    url,
    "--quiet",
    "--chrome-flags=--headless=new --no-sandbox --disable-gpu",
    "--only-categories=performance,accessibility,best-practices",
    "--output=json",
    `--output-path=${outFile}`,
  ],
  { stdio: "inherit", env: process.env },
);

if (result.status !== 0) {
  console.error("Lighthouse run failed.");
  rmSync(outDir, { recursive: true, force: true });
  process.exit(result.status ?? 1);
}

const report = JSON.parse(readFileSync(outFile, "utf8"));
let failed = false;
for (const [category, minimum] of Object.entries(thresholds)) {
  const score = Math.round((report.categories?.[category]?.score ?? 0) * 100);
  console.log(`${category.padEnd(16)} ${score} (min ${minimum})`);
  if (score < minimum) failed = true;
}

const reportPath = process.env.LIGHTHOUSE_REPORT_PATH;
if (reportPath) copyFileSync(outFile, reportPath);
rmSync(outDir, { recursive: true, force: true });

if (failed) {
  console.error("Lighthouse score below threshold.");
  process.exit(1);
}
