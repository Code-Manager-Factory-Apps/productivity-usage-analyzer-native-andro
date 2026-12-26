#!/usr/bin/env node
/**
 * CadenceLens Icon & Multi-Platform Asset Generator
 *
 * Generates 100% original CadenceLens SVG + rasterized PNG, Windows ICO,
 * macOS ICNS, Android mipmap PNGs, and iOS AppIcon PNGs using zero external
 * dependencies (pure Node.js + zlib).
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const ICONS_DIR = path.join(ROOT_DIR, "src-tauri", "icons");
const PUBLIC_DIR = path.join(ROOT_DIR, "public");

export const CADENCELENS_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512" role="img" aria-label="CadenceLens App Icon">
  <defs>
    <linearGradient id="cl-bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#172a35" />
      <stop offset="52%" stop-color="#105e50" />
      <stop offset="100%" stop-color="#167864" />
    </linearGradient>
    <linearGradient id="cl-pulse" x1="0" y1="0.5" x2="1" y2="0.5">
      <stop offset="0%" stop-color="#a8e6cf" />
      <stop offset="55%" stop-color="#d7ed9f" />
      <stop offset="100%" stop-color="#f2fbd6" />
    </linearGradient>
  </defs>
  <!-- Squircle background -->
  <rect x="16" y="16" width="480" height="480" rx="112" fill="url(#cl-bg)" />
  <!-- Outer subtle lens ring -->
  <circle cx="256" cy="256" r="168" fill="none" stroke="#e3f2ed" stroke-opacity="0.22" stroke-width="14" />
  <!-- Inner focus arc -->
  <circle cx="256" cy="256" r="126" fill="none" stroke="#d7ed9f" stroke-opacity="0.28" stroke-width="6" stroke-dasharray="180 68" />
  <!-- Cadence pulse waveform -->
  <path
    d="M108 256 L172 256 L206 184 L248 332 L292 148 L330 294 L358 256 L404 256"
    fill="none"
    stroke="url(#cl-pulse)"
    stroke-width="26"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
  <!-- Peak focal node -->
  <circle cx="292" cy="148" r="16" fill="#d7ed9f" />
</svg>
`;

// ============================================================================
// CRC32 & PNG Encoder (pure Node.js + zlib)
// ============================================================================

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type 0 (None)
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", compressed),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ============================================================================
// Analytical Supersampled Renderer (matches CADENCELENS_SVG in 512x512 space)
// ============================================================================

const WAVE_POINTS = [
  [108, 256],
  [172, 256],
  [206, 184],
  [248, 332],
  [292, 148],
  [330, 294],
  [358, 256],
  [404, 256],
];

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function mixRgb(c1, c2, t) {
  const k = clamp01(t);
  return [
    lerp(c1[0], c2[0], k),
    lerp(c1[1], c2[1], k),
    lerp(c1[2], c2[2], k),
  ];
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = clamp01(((px - ax) * dx + (py - ay) * dy) / lenSq);
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  return Math.hypot(px - projX, py - projY);
}

function sdRoundedRect(px, py, cx, cy, halfW, halfH, r) {
  const qx = Math.abs(px - cx) - (halfW - r);
  const qy = Math.abs(py - cy) - (halfH - r);
  const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return out + inside - r;
}

function alphaOver(dst, srcRgb, srcAlpha) {
  const a = clamp01(srcAlpha);
  const outA = a + dst[3] * (1 - a);
  if (outA <= 1e-6) return [0, 0, 0, 0];
  return [
    (srcRgb[0] * a + dst[0] * dst[3] * (1 - a)) / outA,
    (srcRgb[1] * a + dst[1] * dst[3] * (1 - a)) / outA,
    (srcRgb[2] * a + dst[2] * dst[3] * (1 - a)) / outA,
    outA,
  ];
}

function sampleCadenceLens(vx, vy) {
  // Background squircle: x=16..496, y=16..496, rx=112
  const bgDist = sdRoundedRect(vx, vy, 256, 256, 240, 240, 112);
  const bgAlpha = clamp01(0.5 - bgDist * 0.35);
  if (bgAlpha <= 0) {
    return [0, 0, 0, 0];
  }

  // Diagonal gradient: #172a35 -> #105e50 -> #167864
  const gradT = clamp01((vx + vy) / 1024);
  const cTop = [0x17, 0x2a, 0x35];
  const cMid = [0x10, 0x5e, 0x50];
  const cBot = [0x16, 0x78, 0x64];
  const bgRgb =
    gradT < 0.52
      ? mixRgb(cTop, cMid, gradT / 0.52)
      : mixRgb(cMid, cBot, (gradT - 0.52) / 0.48);

  let pixel = [bgRgb[0], bgRgb[1], bgRgb[2], bgAlpha];

  // Outer lens ring: r=168, strokeWidth=14, #e3f2ed @ 0.22
  const distCenter = Math.hypot(vx - 256, vy - 256);
  const outerRingDist = Math.abs(distCenter - 168) - 7;
  const outerRingAlpha = clamp01(0.5 - outerRingDist * 0.45) * 0.22;
  if (outerRingAlpha > 0) {
    pixel = alphaOver(pixel, [0xe3, 0xf2, 0xed], outerRingAlpha * bgAlpha);
  }

  // Inner focus ring: r=126, strokeWidth=6, #d7ed9f @ 0.28
  const innerRingDist = Math.abs(distCenter - 126) - 3;
  const angle = Math.atan2(vy - 256, vx - 256);
  const dashPhase = ((angle + Math.PI) / (2 * Math.PI)) * 3;
  const inDash = dashPhase - Math.floor(dashPhase) < 0.72;
  if (inDash) {
    const innerAlpha = clamp01(0.5 - innerRingDist * 0.45) * 0.28;
    if (innerAlpha > 0) {
      pixel = alphaOver(pixel, [0xd7, 0xed, 0x9f], innerAlpha * bgAlpha);
    }
  }

  // Cadence pulse waveform: strokeWidth=26 (radius 13)
  let minWaveDist = Infinity;
  for (let i = 0; i < WAVE_POINTS.length - 1; i++) {
    const [ax, ay] = WAVE_POINTS[i];
    const [bx, by] = WAVE_POINTS[i + 1];
    const d = distToSegment(vx, vy, ax, ay, bx, by);
    if (d < minWaveDist) minWaveDist = d;
  }
  const waveEdge = minWaveDist - 13;
  const waveAlpha = clamp01(0.5 - waveEdge * 0.45);
  if (waveAlpha > 0) {
    const wt = clamp01((vx - 108) / (404 - 108));
    const wLeft = [0xa8, 0xe6, 0xcf];
    const wMid = [0xd7, 0xed, 0x9f];
    const wRight = [0xf2, 0xfb, 0xd6];
    const waveRgb =
      wt < 0.55
        ? mixRgb(wLeft, wMid, wt / 0.55)
        : mixRgb(wMid, wRight, (wt - 0.55) / 0.45);
    pixel = alphaOver(pixel, waveRgb, waveAlpha * bgAlpha);
  }

  // Peak focal node: cx=292, cy=148, r=16
  const nodeDist = Math.hypot(vx - 292, vy - 148) - 16;
  const nodeAlpha = clamp01(0.5 - nodeDist * 0.45);
  if (nodeAlpha > 0) {
    pixel = alphaOver(pixel, [0xd7, 0xed, 0x9f], nodeAlpha * bgAlpha);
  }

  return pixel;
}

function renderIconRgba(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const subSamples = size <= 64 ? 4 : 2;
  const invSub = 1 / subSamples;
  const totalSamples = subSamples * subSamples;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      for (let sy = 0; sy < subSamples; sy++) {
        for (let sx = 0; sx < subSamples; sx++) {
          const ux = (x + (sx + 0.5) * invSub) / size;
          const uy = (y + (sy + 0.5) * invSub) / size;
          const [sr, sg, sb, sa] = sampleCadenceLens(ux * 512, uy * 512);
          r += sr * sa;
          g += sg * sa;
          b += sb * sa;
          a += sa;
        }
      }

      const avgA = a / totalSamples;
      const idx = (y * size + x) * 4;
      if (avgA > 1e-6) {
        rgba[idx] = Math.round(clamp01(r / a / 255) * 255);
        rgba[idx + 1] = Math.round(clamp01(g / a / 255) * 255);
        rgba[idx + 2] = Math.round(clamp01(b / a / 255) * 255);
        rgba[idx + 3] = Math.round(clamp01(avgA) * 255);
      } else {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
      }
    }
  }

  return rgba;
}

function renderPng(size) {
  return encodePng(size, size, renderIconRgba(size));
}

// ============================================================================
// Windows ICO & macOS ICNS Encoders
// ============================================================================

function encodeIco(entries) {
  // entries: Array<{ size: number, png: Buffer }>
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(entries.length, 4);

  const dirEntries = [];
  let offset = 6 + entries.length * 16;

  for (const entry of entries) {
    const dir = Buffer.alloc(16);
    dir[0] = entry.size >= 256 ? 0 : entry.size;
    dir[1] = entry.size >= 256 ? 0 : entry.size;
    dir[2] = 0; // palette count
    dir[3] = 0; // reserved
    dir.writeUInt16LE(1, 4); // color planes
    dir.writeUInt16LE(32, 6); // bits per pixel
    dir.writeUInt32LE(entry.png.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirEntries.push(dir);
    offset += entry.png.length;
  }

  return Buffer.concat([
    header,
    ...dirEntries,
    ...entries.map((e) => e.png),
  ]);
}

function encodeIcns(chunks) {
  // chunks: Array<{ type: string (4 chars), png: Buffer }>
  const encodedChunks = chunks.map(({ type, png }) => {
    const hdr = Buffer.alloc(8);
    hdr.write(type, 0, 4, "ascii");
    hdr.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([hdr, png]);
  });

  const totalLen =
    8 + encodedChunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const fileHeader = Buffer.alloc(8);
  fileHeader.write("icns", 0, 4, "ascii");
  fileHeader.writeUInt32BE(totalLen, 4);

  return Buffer.concat([fileHeader, ...encodedChunks]);
}

// ============================================================================
// Asset Generation Pipeline
// ============================================================================

function writeAsset(relPath, content) {
  const fullPath = path.join(ICONS_DIR, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content);
}

export function generateAllIcons() {
  fs.mkdirSync(ICONS_DIR, { recursive: true });
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });

  // 1. Canonical SVG + web favicon
  writeAsset("icon.svg", CADENCELENS_SVG);
  fs.writeFileSync(path.join(PUBLIC_DIR, "favicon.svg"), CADENCELENS_SVG);

  // Cache rendered PNGs by size
  const pngCache = new Map();
  const getPng = (size) => {
    if (!pngCache.has(size)) {
      pngCache.set(size, renderPng(size));
    }
    return pngCache.get(size);
  };

  // 2. Core Tauri desktop icons
  writeAsset("32x32.png", getPng(32));
  writeAsset("128x128.png", getPng(128));
  writeAsset("128x128@2x.png", getPng(256));
  writeAsset("icon.png", getPng(512));

  // 3. Windows ICO (16, 32, 48, 256)
  writeAsset(
    "icon.ico",
    encodeIco([
      { size: 16, png: getPng(16) },
      { size: 32, png: getPng(32) },
      { size: 48, png: getPng(48) },
      { size: 256, png: getPng(256) },
    ]),
  );

  // 4. Windows Store / MSIX logos
  const storeLogos = [
    ["Square30x30Logo.png", 30],
    ["Square44x44Logo.png", 44],
    ["Square71x71Logo.png", 71],
    ["Square89x89Logo.png", 89],
    ["Square107x107Logo.png", 107],
    ["Square142x142Logo.png", 142],
    ["Square150x150Logo.png", 150],
    ["Square284x284Logo.png", 284],
    ["Square310x310Logo.png", 310],
    ["StoreLogo.png", 50],
  ];
  for (const [name, size] of storeLogos) {
    writeAsset(name, getPng(size));
  }

  // 5. macOS ICNS (PNG-based Apple icon chunks)
  writeAsset(
    "icon.icns",
    encodeIcns([
      { type: "icp4", png: getPng(16) },
      { type: "icp5", png: getPng(32) },
      { type: "icp6", png: getPng(64) },
      { type: "ic07", png: getPng(128) },
      { type: "ic08", png: getPng(256) },
      { type: "ic09", png: getPng(512) },
      { type: "ic10", png: getPng(1024) },
    ]),
  );

  // 6. Android mipmap launcher icons
  const androidSizes = [
    ["android/mipmap-mdpi/ic_launcher.png", 48],
    ["android/mipmap-hdpi/ic_launcher.png", 72],
    ["android/mipmap-xhdpi/ic_launcher.png", 96],
    ["android/mipmap-xxhdpi/ic_launcher.png", 144],
    ["android/mipmap-xxxhdpi/ic_launcher.png", 192],
  ];
  for (const [rel, size] of androidSizes) {
    writeAsset(rel, getPng(size));
  }

  // 7. iOS AppIcon set
  const iosSizes = [
    ["ios/AppIcon-120x120.png", 120],
    ["ios/AppIcon-152x152.png", 152],
    ["ios/AppIcon-167x167.png", 167],
    ["ios/AppIcon-180x180.png", 180],
    ["ios/AppIcon-1024x1024.png", 1024],
  ];
  for (const [rel, size] of iosSizes) {
    writeAsset(rel, getPng(size));
  }

  return {
    iconsDir: ICONS_DIR,
    generatedCount: 1 + 4 + 1 + storeLogos.length + 1 + androidSizes.length + iosSizes.length,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const result = generateAllIcons();
  console.log(
    `Generated ${result.generatedCount} CadenceLens icon assets in ${result.iconsDir}`,
  );
}
