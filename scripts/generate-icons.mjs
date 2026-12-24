/*
 * Generates the PWA PNG icons with zero dependencies.
 * Run: node scripts/generate-icons.mjs
 *
 * The motif is the same Swiss timer face as public/favicon.svg: black field,
 * white square face and hands, red crown and hub.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "icons");
const BLACK = [10, 10, 11, 255];
const WHITE = [255, 255, 255, 255];
const RED = [228, 0, 43, 255];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuffer = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(width, height, pixels) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0; // filter: none
    pixels.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }

  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function drawIcon(size, { scale = 1 } = {}) {
  const pixels = Buffer.alloc(size * size * 4);
  const unit = (size / 512) * scale;
  const offset = (size - 512 * unit) / 2;

  const fillAll = (color) => {
    for (let i = 0; i < size * size; i += 1) {
      pixels[i * 4] = color[0];
      pixels[i * 4 + 1] = color[1];
      pixels[i * 4 + 2] = color[2];
      pixels[i * 4 + 3] = color[3];
    }
  };

  const rect = (x, y, w, h, color) => {
    const x0 = Math.max(0, Math.round(offset + x * unit));
    const y0 = Math.max(0, Math.round(offset + y * unit));
    const x1 = Math.min(size, Math.round(offset + (x + w) * unit));
    const y1 = Math.min(size, Math.round(offset + (y + h) * unit));
    for (let py = y0; py < y1; py += 1) {
      for (let px = x0; px < x1; px += 1) {
        const i = (py * size + px) * 4;
        pixels[i] = color[0];
        pixels[i + 1] = color[1];
        pixels[i + 2] = color[2];
        pixels[i + 3] = color[3];
      }
    }
  };

  fillAll(BLACK);

  // Crown + stem
  rect(204, 58, 104, 40, RED);
  rect(238, 98, 36, 32, WHITE);

  // Square timer face: white frame with black interior
  rect(88, 126, 336, 336, WHITE);
  rect(124, 162, 264, 264, BLACK);

  // Hands
  rect(238, 194, 36, 128, WHITE);
  rect(238, 286, 122, 36, WHITE);

  // Hub (centered over the hand intersection)
  rect(220, 268, 72, 72, RED);
  return encodePng(size, size, pixels);
}

mkdirSync(OUT_DIR, { recursive: true });
const outputs = [
  ["icon-512.png", 512, { scale: 1 }],
  ["icon-192.png", 192, { scale: 1 }],
  ["apple-touch-icon.png", 180, { scale: 1 }],
  ["icon-maskable-512.png", 512, { scale: 0.72 }],
];

for (const [name, size, options] of outputs) {
  writeFileSync(join(OUT_DIR, name), drawIcon(size, options));
  console.log(`wrote public/icons/${name} (${size}×${size})`);
}
