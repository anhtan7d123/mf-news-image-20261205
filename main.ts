import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const W = 1024;
const H = 1024;

// RGBA framebuffer
const buf = new Uint8Array(W * H * 4);

function clamp(v: number, lo = 0, hi = 255): number {
  return v < lo ? lo : v > hi ? hi : v | 0;
}

function setPixel(x: number, y: number, r: number, g: number, b: number, a = 255): void {
  const ix = x | 0;
  const iy = y | 0;
  if (ix < 0 || ix >= W || iy < 0 || iy >= H) return;
  const i = (iy * W + ix) * 4;
  if (a >= 255) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = 255;
  } else if (a > 0) {
    const inv = 255 - a;
    buf[i] = (buf[i]! * inv + r * a) / 255;
    buf[i + 1] = (buf[i + 1]! * inv + g * a) / 255;
    buf[i + 2] = (buf[i + 2]! * inv + b * a) / 255;
    buf[i + 3] = 255;
  }
}

function fillRect(x: number, y: number, w: number, h: number, r: number, g: number, b: number, a = 255): void {
  const x0 = Math.max(0, x | 0);
  const y0 = Math.max(0, y | 0);
  const x1 = Math.min(W, (x + w) | 0);
  const y1 = Math.min(H, (y + h) | 0);
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      setPixel(px, py, r, g, b, a);
    }
  }
}

function strokeRect(x: number, y: number, w: number, h: number, t: number, r: number, g: number, b: number, a = 255): void {
  fillRect(x, y, w, t, r, g, b, a);
  fillRect(x, y + h - t, w, t, r, g, b, a);
  fillRect(x, y, t, h, r, g, b, a);
  fillRect(x + w - t, y, t, h, r, g, b, a);
}

function fillCircle(cx: number, cy: number, rad: number, r: number, g: number, b: number, a = 255): void {
  const x0 = Math.max(0, Math.floor(cx - rad - 1));
  const y0 = Math.max(0, Math.floor(cy - rad - 1));
  const x1 = Math.min(W - 1, Math.ceil(cx + rad + 1));
  const y1 = Math.min(H - 1, Math.ceil(cy + rad + 1));
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const d = Math.hypot(px - cx, py - cy);
      if (d <= rad - 0.5) setPixel(px, py, r, g, b, a);
      else if (d < rad + 0.5) setPixel(px, py, r, g, b, clamp((rad + 0.5 - d) * a));
    }
  }
}

function drawLine(x0: number, y0: number, x1: number, y1: number, thick: number, r: number, g: number, b: number, a = 255): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const steps = Math.max(Math.abs(dx), Math.abs(dy), 1);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    fillCircle(x0 + dx * t, y0 + dy * t, thick * 0.5, r, g, b, a);
  }
}

function fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, r: number, g: number, b: number, a = 255): void {
  const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
  const maxX = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
  const maxY = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
  const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  if (Math.abs(area) < 1e-3) return;
  const s = area > 0 ? 1 : -1;
  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      const w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) * s;
      const w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) * s;
      const w2 = ((x0 - px) * (y1 - py) - (x1 - px) * (y0 - py)) * s;
      if (w0 >= 0 && w1 >= 0 && w2 >= 0) setPixel(px, py, r, g, b, a);
    }
  }
}

// Deterministic hash for subtle paper texture
function hash2d(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = ((h ^ (h >> 13)) * 1274126177) | 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}

// 5x7 crisp bitmap font
const FONT: Record<string, string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  ':': ['00000', '00100', '00100', '00000', '00100', '00100', '00000'],
  ',': ['00000', '00000', '00000', '00000', '00100', '00100', '01000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '00100', '00100'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  "'": ['00100', '00100', '01000', '00000', '00000', '00000', '00000'],
  '&': ['01100', '10010', '10100', '01000', '10101', '10010', '01101'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function drawText(text: string, x: number, y: number, scale: number, r: number, g: number, b: number, bold = false): void {
  const up = text.toUpperCase();
  let cx = x;
  for (let i = 0; i < up.length; i++) {
    const ch = up[i]!;
    const glyph = FONT[ch] ?? FONT[' ']!;
    for (let row = 0; row < 7; row++) {
      const line = glyph[row]!;
      for (let col = 0; col < 5; col++) {
        if (line[col] === '1') {
          fillRect(cx + col * scale, y + row * scale, scale, scale, r, g, b);
          if (bold) fillRect(cx + col * scale + 1, y + row * scale, scale, scale, r, g, b);
        }
      }
    }
    cx += 6 * scale;
  }
}

function textWidth(text: string, scale: number): number {
  return Math.max(0, text.length * 6 * scale - scale);
}

// 1. Warm archival newsprint background
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const n = (hash2d(x, y) - 0.5) * 8;
    const v = 243 + n;
    setPixel(x, y, clamp(v), clamp(v - 5), clamp(v - 15));
  }
}

// Outer broadsheet frame
strokeRect(20, 20, W - 40, H - 40, 4, 24, 28, 36);
strokeRect(28, 28, W - 56, H - 56, 1, 24, 28, 36);

// 2. Masthead
fillRect(36, 36, W - 72, 112, 24, 28, 36);
fillRect(36, 148, W - 72, 5, 184, 41, 47);

// Globe emblem in masthead
fillCircle(96, 92, 34, 38, 86, 134);
for (let lat = -20; lat <= 20; lat += 20) {
  drawLine(64, 92 + lat, 128, 92 + lat, 2, 243, 238, 228, 180);
}
drawLine(96, 58, 96, 126, 2, 243, 238, 228, 180);
fillCircle(96, 92, 34, 0, 0, 0, 0);

const title = 'WORLD NEWS';
drawText(title, 152, 48, 6, 245, 240, 230, true);
const dateStr = 'SATURDAY, 5 DECEMBER 2026';
drawText(dateStr, 154, 98, 3, 235, 190, 95, true);
drawText('GLOBAL BRIEFING  |  5 MAJOR STORIES', 154, 126, 2, 185, 195, 210);

// Helper to draw a news card
function drawCard(x: number, y: number, w: number, h: number, tag: string, tagR: number, tagG: number, tagB: number): void {
  fillRect(x + 4, y + 4, w, h, 20, 24, 30, 35); // subtle shadow
  fillRect(x, y, w, h, 250, 247, 240);
  strokeRect(x, y, w, h, 2, 28, 32, 40);
  fillRect(x, y, w, 28, tagR, tagG, tagB);
  drawText(tag, x + 12, y + 7, 2, 255, 255, 255, true);
}

// ==========================================
// PANEL 1 (Top-Left): PAKISTAN - REKO DIQ
// ==========================================
drawCard(36, 170, 464, 390, 'SOUTH ASIA  -  SECURITY', 168, 38, 44);
// Illustration box
fillRect(50, 208, 436, 220, 232, 214, 190);
// Desert sky gradient
for (let py = 208; py < 330; py++) {
  const t = (py - 208) / 122;
  fillRect(50, py, 436, 1, clamp(235 - t * 30), clamp(185 - t * 35), clamp(140 - t * 20));
}
// Balochistan mountains
fillTriangle(50, 360, 170, 250, 300, 360, 122, 86, 62);
fillTriangle(210, 360, 340, 238, 486, 360, 98, 68, 48);
// Mine headframe / industrial silhouette
fillRect(140, 310, 80, 50, 52, 56, 64);
drawLine(155, 310, 180, 270, 4, 40, 44, 52);
drawLine(205, 310, 180, 270, 4, 40, 44, 52);
fillCircle(180, 270, 8, 210, 160, 60);
// Rescue helicopter silhouette
fillRect(310, 254, 48, 16, 28, 32, 38);
drawLine(286, 246, 382, 246, 3, 28, 32, 38);
drawLine(334, 246, 334, 254, 3, 28, 32, 38);
drawLine(358, 260, 388, 256, 3, 28, 32, 38);
// Ground
fillRect(50, 360, 436, 68, 176, 138, 96);
// Text
drawText('REKO DIQ MINE SIEGE', 52, 444, 3, 24, 28, 36, true);
drawText('PAKISTANI FORCES END BLF HOSTAGE', 52, 480, 2, 50, 55, 65);
drawText('CRISIS AT COPPER-GOLD PROJECT.', 52, 502, 2, 50, 55, 65);
drawText('8 CIVILIANS & WORKERS KILLED.', 52, 524, 2, 168, 38, 44, true);

// ==========================================
// PANEL 2 (Top-Right): USA - MILITARY EXECUTION
// ==========================================
drawCard(524, 170, 464, 390, 'UNITED STATES  -  JUSTICE', 32, 68, 112);
fillRect(538, 208, 436, 220, 224, 230, 238);
// Courthouse / SCOTUS columns
fillRect(538, 388, 436, 40, 60, 68, 82);
fillTriangle(580, 260, 756, 218, 932, 260, 76, 84, 98);
fillRect(596, 260, 320, 14, 96, 104, 118);
for (let c = 0; c < 6; c++) {
  fillRect(616 + c * 52, 274, 22, 114, 244, 242, 236);
  strokeRect(616 + c * 52, 274, 22, 114, 1, 160, 165, 175);
}
// Scales / gavel accent
fillCircle(756, 242, 12, 205, 165, 70);
drawLine(720, 354, 792, 354, 4, 140, 90, 42);
fillRect(746, 336, 20, 14, 110, 65, 28);
drawLine(756, 350, 756, 378, 5, 110, 65, 28);
drawText('1ST MILITARY EXECUTION', 540, 444, 3, 24, 28, 36, true);
drawText('SINCE 1961 AFTER STAY DENIED', 540, 474, 2, 32, 68, 112, true);
drawText('NIDAL HASAN EXECUTED BY FIRING', 540, 502, 2, 50, 55, 65);
drawText('SQUAD. BOLTON SENTENCED 6 MOS.', 540, 524, 2, 50, 55, 65);

// ==========================================
// PANEL 3 (Bottom-Left): DOHA FORUM - MI6
// ==========================================
drawCard(36, 580, 304, 406, 'EUROPE / MIDEAST', 34, 102, 92);
fillRect(48, 616, 280, 180, 22, 42, 52);
// Cyber / radar rings
fillCircle(188, 706, 64, 32, 74, 88);
fillCircle(188, 706, 42, 22, 42, 52);
fillCircle(188, 706, 18, 184, 41, 47);
drawLine(124, 706, 252, 706, 2, 90, 180, 165);
drawLine(188, 642, 188, 770, 2, 90, 180, 165);
// Shield icon
fillTriangle(164, 684, 212, 684, 188, 734, 225, 185, 85);
drawText('MI6 WARNS ON', 48, 812, 3, 24, 28, 36, true);
drawText('RUSSIA SABOTAGE', 48, 840, 3, 24, 28, 36, true);
drawText('AT DOHA FORUM, CHIEF', 48, 880, 2, 50, 55, 65);
drawText('CITES CYBERATTACKS &', 48, 902, 2, 50, 55, 65);
drawText('PLOTS ACROSS EUROPE.', 48, 924, 2, 50, 55, 65);

// ==========================================
// PANEL 4 (Bottom-Center): CHINA TUNNEL FIRE
// ==========================================
drawCard(360, 580, 304, 406, 'EAST ASIA  -  DISASTER', 184, 78, 26);
fillRect(372, 616, 280, 180, 44, 40, 42);
// Tunnel arch
fillCircle(512, 730, 74, 20, 20, 24);
fillRect(372, 730, 280, 66, 28, 28, 32);
// Fire & smoke
fillCircle(512, 738, 34, 220, 82, 24);
fillCircle(500, 728, 22, 245, 165, 45);
fillCircle(526, 720, 26, 90, 88, 92, 200);
fillCircle(510, 690, 30, 120, 118, 122, 180);
drawText('26 KILLED IN', 372, 812, 3, 24, 28, 36, true);
drawText('CHINA TUNNEL FIRE', 372, 840, 3, 24, 28, 36, true);
drawText('TRUCK BLAZE TRAPS', 372, 880, 2, 50, 55, 65);
drawText('MOTORISTS IN NINGDE,', 372, 902, 2, 50, 55, 65);
drawText('FUJIAN PROVINCE.', 372, 924, 2, 50, 55, 65);

// ==========================================
// PANEL 5 (Bottom-Right): MALAYSIA-SINGAPORE
// ==========================================
drawCard(684, 580, 304, 406, 'SE ASIA  -  DIPLOMACY', 38, 86, 134);
fillRect(696, 616, 280, 180, 210, 232, 245);
// Maritime waves
for (let w = 0; w < 4; w++) {
  const wy = 730 + w * 14;
  fillRect(696, wy, 280, 8, 38 + w * 12, 96 + w * 14, 152 + w * 12);
}
// Two diplomatic podiums / handshake symbol & maritime boundary
fillCircle(796, 682, 26, 204, 48, 56);
fillCircle(876, 682, 26, 32, 68, 138);
drawLine(796, 682, 876, 682, 6, 245, 240, 230);
for (let dx = 710; dx < 960; dx += 18) {
  fillRect(dx, 722, 10, 3, 235, 190, 95);
}
drawText('MALAYSIA &', 696, 812, 3, 24, 28, 36, true);
drawText('SINGAPORE TALKS', 696, 840, 3, 24, 28, 36, true);
drawText('PMS ANWAR & WONG', 696, 880, 2, 50, 55, 65);
drawText('ADVANCE MARITIME', 696, 902, 2, 50, 55, 65);
drawText('BOUNDARY TALKS.', 696, 924, 2, 50, 55, 65);

// ==========================================
// PNG ENCODER (Pure Node 22)
// ==========================================
function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c ^= data[i]!;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) chunk[4 + i] = type.charCodeAt(i);
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  dv.setUint32(8 + data.length, crc, false);
  return chunk;
}

function encodePNG(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const ihdrDv = new DataView(ihdr.buffer);
  ihdrDv.setUint32(0, width, false);
  ihdrDv.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // filter None
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), rowStart + 1);
  }
  const idat = deflateSync(raw, { level: 6 });

  const c1 = makeChunk('IHDR', ihdr);
  const c2 = makeChunk('IDAT', idat);
  const c3 = makeChunk('IEND', new Uint8Array(0));
  const out = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  let off = 0;
  out.set(sig, off); off += sig.length;
  out.set(c1, off); off += c1.length;
  out.set(c2, off); off += c2.length;
  out.set(c3, off);
  return out;
}

const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const outFile = process.env.ENTRY_OUT ?? join(outDir, 'entry.png');
if (!process.env.ENTRY_OUT) mkdirSync(outDir, { recursive: true });
const png = encodePNG(W, H, buf);
writeFileSync(outFile, png);
