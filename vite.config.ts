import { defineConfig, type Plugin } from "vite";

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

export default defineConfig({
  // Relative base lets the same build work at a domain root or a GitHub Pages
  // project path without any rebuild.
  base: "./",
  plugins: [injectCsp()],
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
