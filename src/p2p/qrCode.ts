/**
 * Pure-TypeScript offline QR Code (ISO/IEC 18004) matrix & SVG encoder
 * and `cadencelens-p2p://` pairing URI builder/parser.
 *
 * Zero external dependencies — works 100% offline in Tauri WebView,
 * mobile, desktop, and Node/Vitest environments.
 */

export interface QrMatrix {
  version: number;
  size: number;
  modules: boolean[][];
}

export interface QrSvgOptions {
  /** Quiet zone margin in modules (default: 4). */
  margin?: number;
  /** Pixel size for width/height attributes (default: 240). */
  pixelSize?: number;
  /** Foreground color (default: "#0f172a"). */
  darkColor?: string;
  /** Background color (default: "#ffffff"). */
  lightColor?: string;
}

export interface PairingUriParams {
  roomCode: string;
  saltHex: string;
  hostDeviceId: string;
  hostDisplayName: string;
  expiresAtIso: string;
  lanHost?: string;
  lanPort?: number;
}

export interface ParsedPairingUri {
  roomCode: string;
  normalizedRoomCode: string;
  saltHex: string;
  hostDeviceId: string;
  hostDisplayName: string;
  expiresAtIso: string | null;
  lanHost: string | null;
  lanPort: number | null;
}

/** Normalize a room code by uppercasing and stripping hyphens/whitespace. */
export function normalizeRoomCode(roomCode: string): string {
  return roomCode.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Format a 6-character room code as `XXX-XXX` for display. */
export function formatRoomCode(roomCode: string): string {
  const norm = normalizeRoomCode(roomCode);
  if (norm.length === 6) {
    return `${norm.slice(0, 3)}-${norm.slice(3)}`;
  }
  return norm;
}

/** Build a `cadencelens-p2p://pair?...` URI from invite parameters. */
export function buildPairingUri(params: PairingUriParams): string {
  const normRoom = normalizeRoomCode(params.roomCode);
  if (normRoom.length < 4) {
    throw new Error("Room code must contain at least 4 alphanumeric characters");
  }
  if (!/^[0-9a-fA-F]{16,}$/.test(params.saltHex)) {
    throw new Error("saltHex must be at least 16 hexadecimal characters");
  }
  const query = new URLSearchParams({
    room: formatRoomCode(normRoom),
    salt: params.saltHex.toLowerCase(),
    host: params.hostDeviceId,
    name: params.hostDisplayName,
    exp: params.expiresAtIso,
  });
  if (params.lanHost) {
    query.set("addr", params.lanHost);
  }
  if (params.lanPort !== undefined && Number.isInteger(params.lanPort) && params.lanPort > 0) {
    query.set("port", String(params.lanPort));
  }
  return `cadencelens-p2p://pair?${query.toString()}`;
}

/** Parse and validate a `cadencelens-p2p://pair?...` URI. */
export function parsePairingUri(uri: string): ParsedPairingUri {
  const trimmed = uri.trim();
  if (!trimmed.startsWith("cadencelens-p2p://")) {
    throw new Error("Invalid pairing URI scheme: expected cadencelens-p2p://");
  }
  const qIndex = trimmed.indexOf("?");
  if (qIndex === -1) {
    throw new Error("Invalid pairing URI: missing query parameters");
  }
  const params = new URLSearchParams(trimmed.slice(qIndex + 1));
  const rawRoom = params.get("room") ?? "";
  const normalizedRoomCode = normalizeRoomCode(rawRoom);
  if (normalizedRoomCode.length < 4 || normalizedRoomCode.length > 16) {
    throw new Error("Invalid pairing URI: invalid room code");
  }
  const saltHex = (params.get("salt") ?? "").toLowerCase();
  if (!/^[0-9a-f]{16,}$/.test(saltHex)) {
    throw new Error("Invalid pairing URI: invalid or missing salt");
  }
  const hostDeviceId = (params.get("host") ?? "").trim();
  if (!hostDeviceId) {
    throw new Error("Invalid pairing URI: missing host device ID");
  }
  const hostDisplayName = (params.get("name") ?? "Peer").trim() || "Peer";
  const expRaw = params.get("exp");
  let expiresAtIso: string | null = null;
  if (expRaw) {
    const parsedTime = Date.parse(expRaw);
    if (Number.isNaN(parsedTime)) {
      throw new Error("Invalid pairing URI: invalid expiration timestamp");
    }
    expiresAtIso = expRaw;
  }
  const lanHost = params.get("addr")?.trim() || null;
  const portRaw = params.get("port");
  let lanPort: number | null = null;
  if (portRaw !== null && portRaw !== "") {
    const portNum = Number(portRaw);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new Error("Invalid pairing URI: invalid LAN port");
    }
    lanPort = portNum;
  }

  return {
    roomCode: formatRoomCode(normalizedRoomCode),
    normalizedRoomCode,
    saltHex,
    hostDeviceId,
    hostDisplayName,
    expiresAtIso,
    lanHost,
    lanPort,
  };
}

// ============================================================================
// Pure-TypeScript QR Code Encoder (ISO/IEC 18004, Byte Mode, Level M, v1..v12)
// ============================================================================

interface VersionSpec {
  version: number;
  totalDataCodewords: number;
  ecCodewordsPerBlock: number;
  group1Blocks: number;
  group1DataCodewords: number;
  group2Blocks: number;
  group2DataCodewords: number;
  alignmentCenters: number[];
}

/**
 * Error Correction Level M specifications for QR versions 1..12.
 * Data capacity ranges from 14 bytes (v1) up to 287 bytes (v12).
 */
const VERSION_SPECS_M: VersionSpec[] = [
  { version: 1, totalDataCodewords: 16, ecCodewordsPerBlock: 10, group1Blocks: 1, group1DataCodewords: 16, group2Blocks: 0, group2DataCodewords: 0, alignmentCenters: [] },
  { version: 2, totalDataCodewords: 28, ecCodewordsPerBlock: 16, group1Blocks: 1, group1DataCodewords: 28, group2Blocks: 0, group2DataCodewords: 0, alignmentCenters: [6, 18] },
  { version: 3, totalDataCodewords: 44, ecCodewordsPerBlock: 26, group1Blocks: 1, group1DataCodewords: 44, group2Blocks: 0, group2DataCodewords: 0, alignmentCenters: [6, 22] },
  { version: 4, totalDataCodewords: 64, ecCodewordsPerBlock: 18, group1Blocks: 2, group1DataCodewords: 32, group2Blocks: 0, group2DataCodewords: 0, alignmentCenters: [6, 26] },
  { version: 5, totalDataCodewords: 86, ecCodewordsPerBlock: 24, group1Blocks: 2, group1DataCodewords: 43, group2Blocks: 0, group2DataCodewords: 0, alignmentCenters: [6, 30] },
  { version: 6, totalDataCodewords: 108, ecCodewordsPerBlock: 16, group1Blocks: 4, group1DataCodewords: 27, group2Blocks: 0, group2DataCodewords: 0, alignmentCenters: [6, 34] },
  { version: 7, totalDataCodewords: 124, ecCodewordsPerBlock: 18, group1Blocks: 4, group1DataCodewords: 31, group2Blocks: 0, group2DataCodewords: 0, alignmentCenters: [6, 22, 38] },
  { version: 8, totalDataCodewords: 154, ecCodewordsPerBlock: 22, group1Blocks: 2, group1DataCodewords: 38, group2Blocks: 2, group2DataCodewords: 39, alignmentCenters: [6, 24, 42] },
  { version: 9, totalDataCodewords: 182, ecCodewordsPerBlock: 22, group1Blocks: 3, group1DataCodewords: 36, group2Blocks: 2, group2DataCodewords: 37, alignmentCenters: [6, 26, 46] },
  { version: 10, totalDataCodewords: 216, ecCodewordsPerBlock: 26, group1Blocks: 4, group1DataCodewords: 43, group2Blocks: 1, group2DataCodewords: 44, alignmentCenters: [6, 28, 50] },
  { version: 11, totalDataCodewords: 254, ecCodewordsPerBlock: 30, group1Blocks: 1, group1DataCodewords: 50, group2Blocks: 4, group2DataCodewords: 51, alignmentCenters: [6, 30, 54] },
  { version: 12, totalDataCodewords: 290, ecCodewordsPerBlock: 22, group1Blocks: 6, group1DataCodewords: 36, group2Blocks: 2, group2DataCodewords: 37, alignmentCenters: [6, 32, 58] },
];

// GF(256) log / antilog tables using primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

function selectVersion(byteLength: number): VersionSpec {
  for (const spec of VERSION_SPECS_M) {
    const charCountBits = spec.version <= 9 ? 8 : 16;
    const headerBits = 4 + charCountBits;
    const maxBytes = Math.floor((spec.totalDataCodewords * 8 - headerBits) / 8);
    if (byteLength <= maxBytes) {
      return spec;
    }
  }
  throw new Error(`QR payload too large (${byteLength} bytes; max supported is 287 bytes)`);
}

function encodeDataCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Mode indicator: Byte (0100)
  pushBits(0b0100, 4);
  // Character count indicator (8 bits for v1..9, 16 bits for v10+)
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16);
  for (const b of bytes) {
    pushBits(b, 8);
  }

  const totalBits = spec.totalDataCodewords * 8;
  // Terminator (up to 4 zero bits)
  const terminatorLen = Math.min(4, totalBits - bits.length);
  for (let i = 0; i < terminatorLen; i++) bits.push(0);
  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = new Uint8Array(spec.totalDataCodewords);
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j++) {
      val = (val << 1) | bits[i + j];
    }
    codewords[i / 8] = val;
  }

  // Pad codewords 0xEC, 0x11
  let idx = bits.length / 8;
  let padToggle = true;
  while (idx < spec.totalDataCodewords) {
    codewords[idx++] = padToggle ? 0xec : 0x11;
    padToggle = !padToggle;
  }

  return codewords;
}

function buildFinalCodewords(data: Uint8Array, spec: VersionSpec): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;

  for (let i = 0; i < spec.group1Blocks; i++) {
    const block = data.slice(offset, offset + spec.group1DataCodewords);
    offset += spec.group1DataCodewords;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeEc(block, spec.ecCodewordsPerBlock));
  }
  for (let i = 0; i < spec.group2Blocks; i++) {
    const block = data.slice(offset, offset + spec.group2DataCodewords);
    offset += spec.group2DataCodewords;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeEc(block, spec.ecCodewordsPerBlock));
  }

  const out: number[] = [];
  const maxDataLen = Math.max(spec.group1DataCodewords, spec.group2DataCodewords);
  for (let i = 0; i < maxDataLen; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) out.push(block[i]);
    }
  }
  for (let i = 0; i < spec.ecCodewordsPerBlock; i++) {
    for (const ec of ecBlocks) {
      out.push(ec[i]);
    }
  }
  return new Uint8Array(out);
}

function createFunctionGrid(spec: VersionSpec): {
  size: number;
  modules: boolean[][];
  isFunction: boolean[][];
} {
  const size = spec.version * 4 + 17;
  const modules = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const isFunction = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      modules[r][c] = dark;
      isFunction[r][c] = true;
    }
  };

  const drawFinder = (row: number, col: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = row + dr;
        const c = col + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inOuter &&
          (dr === 0 ||
            dr === 6 ||
            dc === 0 ||
            dc === 6 ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, dark);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const centers = spec.alignmentCenters;
  for (const r of centers) {
    for (const c of centers) {
      if (isFunction[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          setFunc(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Dark module
  setFunc(4 * spec.version + 9, 8, true);

  // Reserve format info cells
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      isFunction[8][i] = true;
      isFunction[i][8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    isFunction[8][size - 1 - i] = true;
    isFunction[size - 1 - i][8] = true;
  }

  // Reserve & write version info for v7+
  if (spec.version >= 7) {
    let rem = spec.version;
    for (let i = 0; i < 12; i++) {
      rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    }
    const verBits = (spec.version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((verBits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  return { size, modules, isFunction };
}

function placeDataBits(
  size: number,
  modules: boolean[][],
  isFunction: boolean[][],
  codewords: Uint8Array,
): void {
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // Skip vertical timing column
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const col = right - dx;
        if (!isFunction[row][col]) {
          let dark = false;
          if (bitIdx < totalBits) {
            dark = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
            bitIdx++;
          }
          modules[row][col] = dark;
        }
      }
    }
    upward = !upward;
  }
}

function maskCondition(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function writeFormatInfo(size: number, modules: boolean[][], mask: number): void {
  // Error correction level M = 00
  const data = (0b00 << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  const bits = ((data << 10) | rem) ^ 0x5412;

  for (let i = 0; i < 6; i++) modules[8][i] = ((bits >>> i) & 1) === 1;
  modules[8][7] = ((bits >>> 6) & 1) === 1;
  modules[8][8] = ((bits >>> 7) & 1) === 1;
  modules[7][8] = ((bits >>> 8) & 1) === 1;
  for (let i = 9; i < 15; i++) modules[14 - i][8] = ((bits >>> i) & 1) === 1;

  for (let i = 0; i < 8; i++) modules[size - 1 - i][8] = ((bits >>> i) & 1) === 1;
  for (let i = 8; i < 15; i++) modules[8][size - 15 + i] = ((bits >>> i) & 1) === 1;
}

function computePenalty(size: number, modules: boolean[][]): number {
  let penalty = 0;

  // N1: 5+ consecutive same-color modules in row/col
  for (let r = 0; r < size; r++) {
    let runColor = modules[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (modules[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c++) {
    let runColor = modules[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (modules[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // N2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const color = modules[r][c];
      if (
        modules[r][c + 1] === color &&
        modules[r + 1][c] === color &&
        modules[r + 1][c + 1] === color
      ) {
        penalty += 3;
      }
    }
  }

  // N4: proportion of dark modules
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) darkCount++;
    }
  }
  const pct = (darkCount * 100) / (size * size);
  const k = Math.floor(Math.abs(pct - 50) / 5);
  penalty += k * 10;

  return penalty;
}

/** Encode arbitrary UTF-8 text into a QR Code boolean matrix (Level M). */
export function encodeQrMatrix(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  const spec = selectVersion(bytes.length);
  const data = encodeDataCodewords(bytes, spec);
  const finalCodewords = buildFinalCodewords(data, spec);

  const { size, modules: baseModules, isFunction } = createFunctionGrid(spec);
  placeDataBits(size, baseModules, isFunction, finalCodewords);

  let bestMask = 0;
  let bestPenalty = Number.POSITIVE_INFINITY;
  let bestModules: boolean[][] = baseModules;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseModules.map((row) => row.slice());
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunction[r][c] && maskCondition(mask, r, c)) {
          candidate[r][c] = !candidate[r][c];
        }
      }
    }
    writeFormatInfo(size, candidate, mask);
    const penalty = computePenalty(size, candidate);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  // Ensure format info matches bestMask (already written on bestModules)
  void bestMask;

  return {
    version: spec.version,
    size,
    modules: bestModules,
  };
}

/** Render a UTF-8 string as a self-contained offline SVG QR code. */
export function renderQrSvg(text: string, options: QrSvgOptions = {}): string {
  const margin = options.margin ?? 4;
  const pixelSize = options.pixelSize ?? 240;
  const darkColor = options.darkColor ?? "#0f172a";
  const lightColor = options.lightColor ?? "#ffffff";

  const { size, modules } = encodeQrMatrix(text);
  const totalSize = size + margin * 2;
  const parts: string[] = [];

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) {
        parts.push(`M${c + margin},${r + margin}h1v1h-1z`);
      }
    }
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalSize} ${totalSize}" width="${pixelSize}" height="${pixelSize}" shape-rendering="crispEdges" role="img" aria-label="CadenceLens P2P pairing QR code">`,
    `<rect width="${totalSize}" height="${totalSize}" fill="${lightColor}"/>`,
    `<path d="${parts.join("")}" fill="${darkColor}"/>`,
    `</svg>`,
  ].join("");
}
