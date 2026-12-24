import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const ROOT_DIR = fileURLToPath(new URL(".", import.meta.url));
const pkg = JSON.parse(
  readFileSync(resolve(ROOT_DIR, "package.json"), "utf8"),
) as { version: string };

const APP_URL = "https://wbmaker2.github.io/talking-timer/";
const BUILD_ID = (
  process.env.GITHUB_SHA?.slice(0, 7) ?? Date.now().toString(36)
).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24) || "dev";

/**
 * The production build gets a strict CSP. It is injected only at build time so
 * Vite's dev server (HMR websocket + injected style tags) keeps working.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'none'",
  "font-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

function injectCsp(): Plugin {
  return {
    name: "talking-timer:inject-csp",
    apply: "build",
    transformIndexHtml(html) {
      return html.replace(
        "<!--CSP-->",
        `<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}" />`,
      );
    },
  };
}

/**
 * Stamps the build id into dist/sw.js so every deployment gets a fresh cache
 * name. A missing placeholder or sw.js fails the build loudly.
 */
function stampServiceWorker(buildId: string): Plugin {
  return {
    name: "talking-timer:stamp-sw",
    apply: "build",
    closeBundle() {
      const swPath = resolve(ROOT_DIR, "dist", "sw.js");
      if (!existsSync(swPath)) {
        throw new Error("dist/sw.js is missing after build.");
      }
      const source = readFileSync(swPath, "utf8");
      if (!source.includes("__BUILD_ID__")) {
        throw new Error("dist/sw.js is missing the __BUILD_ID__ placeholder.");
      }
      writeFileSync(swPath, source.replaceAll("__BUILD_ID__", buildId));
    },
  };
}

export default defineConfig({
  // Relative base lets the same build work at a domain root or a GitHub Pages
  // project path without any rebuild.
  base: "./",
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_URL__: JSON.stringify(APP_URL),
    __BUILD_ID__: JSON.stringify(BUILD_ID),
  },
  plugins: [injectCsp(), stampServiceWorker(BUILD_ID)],
  build: {
    target: "es2022",
    cssCodeSplit: false,
    assetsInlineLimit: 0,
    modulePreload: false,
    rollupOptions: {
      output: {
        // Stable names let the hand-written service worker precache the app
        // shell without a build-time manifest.
        entryFileNames: "assets/app.js",
        chunkFileNames: "assets/[name].js",
        assetFileNames(assetInfo) {
          const names =
            "names" in assetInfo && Array.isArray(assetInfo.names)
              ? assetInfo.names
              : [assetInfo.name ?? ""];
          if (names.some((name) => name.endsWith(".css"))) return "assets/app.css";
          return "assets/[name][extname]";
        },
      },
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
});
