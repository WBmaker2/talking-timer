import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version: string };

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_URL__: JSON.stringify("https://wbmaker2.github.io/talking-timer/"),
    __BUILD_ID__: JSON.stringify("test"),
  },
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts"],
  },
});
