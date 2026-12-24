import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

interface ManifestIcon {
  src: string;
  sizes: string;
  purpose?: string;
}

interface ManifestScreenshot {
  src: string;
  sizes: string;
  form_factor: string;
  label: string;
}

interface Manifest {
  name: string;
  start_url: string;
  display: string;
  icons: ManifestIcon[];
  shortcuts: Array<{ name: string; url: string; icons: ManifestIcon[] }>;
  screenshots: ManifestScreenshot[];
}

const manifest = JSON.parse(
  readFileSync(join(ROOT, "public", "manifest.webmanifest"), "utf8"),
) as Manifest;

function pngSize(path: string): { width: number; height: number } {
  const buffer = readFileSync(path);
  expect(buffer.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

describe("PWA manifest", () => {
  it("lists installable metadata, icons, shortcuts, and screenshots", () => {
    expect(manifest.name).toBe("말하는 교실 타이머");
    expect(manifest.start_url).toBe("./index.html");
    expect(manifest.display).toBe("standalone");
    expect(manifest.icons.map((icon) => icon.purpose ?? "any")).toEqual([
      "any",
      "any",
      "maskable",
    ]);
    expect(manifest.shortcuts.map((shortcut) => shortcut.url)).toEqual([
      "./index.html?preset=presentation3#/home",
      "./index.html?preset=group5#/home",
      "./index.html?preset=exam20#/home",
      "./index.html?view=sequences#/home",
    ]);
    expect(manifest.screenshots.map((shot) => shot.form_factor)).toEqual([
      "wide",
      "wide",
      "narrow",
    ]);
  });

  it("points to existing PNG files whose dimensions match the declared sizes", () => {
    const pngs: Array<{ src: string; sizes: string }> = [
      ...manifest.icons,
      ...manifest.screenshots,
      ...manifest.shortcuts.flatMap((shortcut) => shortcut.icons),
    ];
    for (const asset of pngs) {
      const filePath = join(ROOT, "public", asset.src);
      expect(existsSync(filePath), `${asset.src} should exist`).toBe(true);
      const [width, height] = asset.sizes.split("x").map(Number);
      expect(pngSize(filePath)).toEqual({ width, height });
    }
  });
});
