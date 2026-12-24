import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";

/**
 * Fails the build when the initial gzip transfer of the app shell exceeds the
 * 80 KB design budget (HTML + CSS + JS; PWA screenshots and icons are loaded
 * only when needed). Run after `npm run build`.
 */
const BUDGET_BYTES = 80 * 1024;
const FILES = [
  "dist/index.html",
  "dist/assets/app.css",
  "dist/assets/app.js",
];

let total = 0;
for (const relative of FILES) {
  const buffer = readFileSync(resolve(process.cwd(), relative));
  const gzip = gzipSync(buffer, { level: 9 }).length;
  total += gzip;
  console.log(
    `${relative.padEnd(22)} ${(buffer.length / 1024).toFixed(2).padStart(8)} KB raw  ${(gzip / 1024).toFixed(2).padStart(7)} KB gzip`,
  );
}
console.log(
  `Initial transfer (gzip): ${(total / 1024).toFixed(2)} KB / budget ${(BUDGET_BYTES / 1024).toFixed(0)} KB`,
);

if (total > BUDGET_BYTES) {
  console.error(
    `Bundle budget exceeded by ${((total - BUDGET_BYTES) / 1024).toFixed(2)} KB.`,
  );
  process.exit(1);
}
