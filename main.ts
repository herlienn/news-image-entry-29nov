// News Image — 29 November 2026. Draws the whole image with Node stdlib only.
// Own bitmap font + PNG encoder. Deterministic: two runs write identical bytes.
import { writeFileSync, mkdirSync } from "node:fs";
import { deflateSync } from "node:zlib";

const W = 1024;
const H = 1024;

// ---------- palette ----------
const PAPER = [247, 242, 231];
const INK = [26, 26, 26];
const RED = [178, 34, 30];
const GREY = [90, 90, 90];
const LIGHT = [232, 226, 214];
const SKY = [168, 205, 225];
const NIGHT = [28, 42, 78];
const FIELD = [58, 130, 66];
const SAND = [214, 190, 140];

// ---------- CRC32 ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function encodePNG(img: Uint8Array, w: number, h: number): Buffer {
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0;
    raw.set(img.subarray(y * w * 3, (y + 1) * w * 3), y * (1 + w * 3) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- framebuffer ----------
const fb = new Uint8Array(W * H * 3);
function fill(c: number[]) {
  for (let i = 0; i < W * H; i++) {
    fb[i * 3] = c[0]; fb[i * 3 + 1] = c[1]; fb[i * 3 + 2] = c[2];
  }
}
function px(x: number, y: number, c: number[]) {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  fb[i] = c[0]; fb[i + 1] = c[1]; fb[i + 2] = c[2];
}
function rect(x: number, y: number, w: number, h: number, c: number[]) {
  x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) px(i, j, c);
}
function line(x0: number, y0: number, x1: number, y1: number, c: number[]) {
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx - dy, x = x0, y = y0;
  for (;;) {
    px(x, y, c);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x += sx; }
    if (e2 < dx) { err += dx; y += sy; }
  }
}
function circle(cx: number, cy: number, r: number, c: number[], fillIt = true) {
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
    const d = x * x + y * y;
    if (fillIt ? d <= r * r : d <= r * r && d >= (r - 1) * (r - 1)) px(cx + x, cy + y, c);
  }
}
function poly(pts: [number, number][], c: number[]) {
  // scanline fill
  let minY = Infinity, maxY = -Infinity;
  for (const [, y] of pts) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  for (let y = Math.ceil(minY); y <= Math.floor(maxY); y++) {
    const xs: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[(i + 1) % pts.length];
      if ((y0 <= y && y1 > y) || (y1 <= y && y0 > y)) {
        xs.push(x0 + ((y - y0) * (x1 - x0)) / (y1 - y0));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      for (let x = Math.ceil(xs[k]); x <= Math.floor(xs[k + 1]); x++) px(x, y, c);
    }
  }
}

// ---------- 5x7 bitmap font ----------
const FONT: Record<string, string[]> = {
  "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  "B": ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  "C": ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  "D": ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  "F": ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  "G": ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  "I": ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  "J": ["00111", "00010", "00010", "00010", "00010", "10010", "01100"],
  "K": ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  "M": ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  "P": ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  "Q": ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  "V": ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  "W": ["10001", "10001", "10001", "10101", "10101", "10101", "01010"],
  "X": ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  "Y": ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  "Z": ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  "a": ["00000", "00000", "01110", "00001", "01111", "10001", "01111"],
  "b": ["10000", "10000", "11110", "10001", "10001", "10001", "11110"],
  "c": ["00000", "00000", "01110", "10000", "10000", "10001", "01110"],
  "d": ["00001", "00001", "01111", "10001", "10001", "10001", "01111"],
  "e": ["00000", "00000", "01110", "10001", "11111", "10000", "01110"],
  "f": ["00110", "01001", "01000", "11110", "01000", "01000", "01000"],
  "g": ["00000", "01111", "10001", "10001", "01111", "00001", "01110"],
  "h": ["10000", "10000", "11110", "10001", "10001", "10001", "10001"],
  "i": ["00100", "00000", "01100", "00100", "00100", "00100", "01110"],
  "j": ["00010", "00000", "00110", "00010", "00010", "10010", "01100"],
  "k": ["10000", "10000", "10010", "10100", "11000", "10100", "10010"],
  "l": ["01100", "00100", "00100", "00100", "00100", "00100", "01110"],
  "m": ["00000", "00000", "11010", "10101", "10101", "10101", "10101"],
  "n": ["00000", "00000", "11110", "10001", "10001", "10001", "10001"],
  "o": ["00000", "00000", "01110", "10001", "10001", "10001", "01110"],
  "p": ["00000", "00000", "11110", "10001", "10001", "11110", "10000"],
  "q": ["00000", "00000", "01111", "10001", "10001", "01111", "00001"],
  "r": ["00000", "00000", "10110", "11001", "10000", "10000", "10000"],
  "s": ["00000", "00000", "01111", "10000", "01110", "00001", "11110"],
  "t": ["01000", "01000", "11110", "01000", "01000", "01000", "00110"],
  "u": ["00000", "00000", "10001", "10001", "10001", "10011", "01101"],
  "v": ["00000", "00000", "10001", "10001", "10001", "01010", "00100"],
  "w": ["00000", "00000", "10001", "10101", "10101", "10101", "01010"],
  "x": ["00000", "00000", "10001", "01010", "00100", "01010", "10001"],
  "y": ["00000", "00000", "10001", "10001", "01111", "00001", "01110"],
  "z": ["00000", "00000", "11111", "00010", "00100", "01000", "11111"],
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
  "!": ["00100", "00100", "00100", "00100", "00100", "00000", "00100"],
  "\"": ["01010", "01010", "01010", "00000", "00000", "00000", "00000"],
  "#": ["01010", "01010", "11111", "01010", "11111", "01010", "01010"],
  "$": ["00100", "01111", "10100", "01110", "00101", "11110", "00100"],
  "%": ["11001", "11010", "00010", "00100", "01000", "01011", "10011"],
  "&": ["01100", "10010", "10100", "01000", "10101", "10010", "01101"],
  "'": ["00100", "00100", "01000", "00000", "00000", "00000", "00000"],
  "(": ["00010", "00100", "01000", "01000", "01000", "00100", "00010"],
  ")": ["01000", "00100", "00010", "00010", "00010", "00100", "01000"],
  "*": ["00000", "10101", "01110", "10101", "00000", "00000", "00000"],
  "+": ["00000", "00100", "00100", "11111", "00100", "00100", "00000"],
  ",": ["00000", "00000", "00000", "00000", "01100", "00100", "01000"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
  ":": ["00000", "01100", "01100", "00000", "01100", "01100", "00000"],
  ";": ["00000", "01100", "01100", "00000", "01100", "00100", "01000"],
  "<": ["00010", "00100", "01000", "10000", "01000", "00100", "00010"],
  "=": ["00000", "00000", "11111", "00000", "11111", "00000", "00000"],
  ">": ["01000", "00100", "00010", "00001", "00010", "00100", "01000"],
  "?": ["01110", "10001", "00001", "00110", "00100", "00000", "00100"],
  "@": ["01110", "10001", "10111", "10101", "10110", "10000", "01110"],
  "[": ["01110", "01000", "01000", "01000", "01000", "01000", "01110"],
  "\\": ["10000", "01000", "01000", "00100", "00010", "00010", "00001"],
  "]": ["01110", "00010", "00010", "00010", "00010", "00010", "01110"],
  "^": ["00100", "01010", "10001", "00000", "00000", "00000", "00000"],
  "_": ["00000", "00000", "00000", "00000", "00000", "00000", "11111"],
  "`": ["01000", "00100", "00010", "00000", "00000", "00000", "00000"],
  "{": ["00010", "00100", "00100", "01110", "00100", "00100", "00010"],
  "|": ["00100", "00100", "00100", "00100", "00100", "00100", "00100"],
  "}": ["01000", "00100", "00100", "01110", "00100", "00100", "01000"],
  "~": ["00000", "00000", "01001", "10110", "00000", "00000", "00000"],
  "•": ["00000", "00000", "01100", "01100", "00000", "00000", "00000"],
  "–": ["00000", "00000", "00000", "01110", "00000", "00000", "00000"],
  "—": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  "°": ["01100", "10010", "10010", "01100", "00000", "00000", "00000"],
  "×": ["00000", "10001", "01010", "00100", "01010", "10001", "00000"],
  "…": ["00000", "00000", "00000", "00000", "10101", "00000", "00000"],
  "’": ["00100", "00100", "01000", "00000", "00000", "00000", "00000"],
  "‘": ["00100", "00100", "00010", "00000", "00000", "00000", "00000"],
  "“": ["01010", "01010", "01010", "00000", "00000", "00000", "00000"],
  "”": ["01010", "01010", "01010", "00000", "00000", "00000", "00000"],
};
function normChar(ch: string): string {
  if (FONT[ch]) return ch;
  const map: Record<string, string> = { "á": "a", "é": "e", "í": "i", "ó": "o", "ú": "u", "ñ": "n", "ü": "u", "à": "a", "è": "e", "ê": "e", "ô": "o", "ç": "c" };
  return map[ch] || "?";
}
function charW(scale: number): number { return 6 * scale; }
function textW(s: string, scale: number): number {
  let w = 0;
  for (const ch of s) w += charW(scale);
  return w - scale; // no trailing space
}
function drawText(s: string, x: number, y: number, scale: number, c: number[]) {
  let cx = Math.round(x);
  const sy = Math.round(y);
  for (const raw of s) {
    const ch = normChar(raw);
    const g = FONT[ch];
    if (g) {
      for (let r = 0; r < 7; r++) {
        for (let col = 0; col < 5; col++) {
          if (g[r][col] === "1") rect(cx + col * scale, sy + r * scale, scale, scale, c);
        }
      }
    }
    cx += 6 * scale;
  }
}
function drawTextCentered(s: string, cx: number, y: number, scale: number, c: number[]) {
  drawText(s, cx - textW(s, scale) / 2, y, scale, c);
}
// Wrap text to lines of at most maxW px at given scale. Returns lines.
function wrap(s: string, maxW: number, scale: number): string[] {
  const words = s.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const trial = cur ? cur + " " + w : w;
    if (textW(trial, scale) <= maxW || !cur) cur = trial;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}

// ---------- scene painters ----------
// Each painter draws an original small scene inside box (x, y, w, h).

function sky(x: number, y: number, w: number, h: number, top: number[], bot: number[]) {
  for (let j = 0; j < h; j++) {
    const t = j / h;
    const c = [
      Math.round(top[0] + (bot[0] - top[0]) * t),
      Math.round(top[1] + (bot[1] - top[1]) * t),
      Math.round(top[2] + (bot[2] - top[2]) * t),
    ];
    rect(x, y + j, w, 1, c);
  }
}
function sun(x: number, y: number, r: number, c: number[]) { circle(x, y, r, c); }
function cloud(x: number, y: number, s: number, c: number[]) {
  circle(x, y, Math.round(6 * s), c);
  circle(x + Math.round(8 * s), y - Math.round(2 * s), Math.round(7 * s), c);
  circle(x + Math.round(16 * s), y, Math.round(6 * s), c);
  rect(x - Math.round(6 * s), y, Math.round(28 * s), Math.round(6 * s), c);
}

// HERO 1 — Spain: Spanish flag band, ballot box, parliament hemicycle.
function heroSpain(x: number, y: number, w: number, h: number) {
  sky(x, y, w, h, [250, 226, 170], [238, 200, 140]);
  sun(x + w - 34, y + 22, 13, [240, 180, 60]);
  // flag band across the top
  rect(x, y, w, 9, [198, 12, 48]);
  rect(x, y + 9, w, 9, [255, 193, 7]);
  rect(x, y + 18, w, 9, [198, 12, 48]);
  // parliament hemicycle: wide arc of seat dots flanking the ballot box
  const cx = x + w / 2, cy = y + h - 8;
  const seatC = [120, 40, 40];
  for (let row = 0; row < 3; row++) {
    const r = 78 + row * 18;
    for (let a = -70; a <= 70; a += 10) {
      const rad = (a * Math.PI) / 180;
      const px2 = cx + Math.round(r * Math.sin(rad));
      const py2 = cy - Math.round(r * Math.cos(rad) * 0.55);
      circle(px2, py2, 5, row === 1 ? [31, 78, 121] : seatC);
    }
  }
  // ballot box
  const bx = x + w / 2 - 34, by = y + h - 78;
  rect(bx, by, 68, 52, [226, 232, 240]);
  rect(bx, by, 68, 4, INK);
  rect(bx, by + 52, 68, 4, INK);
  rect(bx, by, 4, 56, INK);
  rect(bx + 64, by, 4, 56, INK);
  rect(bx + 24, by + 4, 20, 3, INK); // slot
  // ballot paper going in
  poly([[bx + 26, by - 16], [bx + 42, by - 16], [bx + 42, by + 6], [bx + 26, by + 6]], [170, 205, 240]);
  rect(bx + 29, by - 12, 10, 2, [31, 78, 121]);
  rect(bx + 29, by - 8, 10, 2, [31, 78, 121]);
  // red tick on the box
  line(bx + 14, by + 30, bx + 24, by + 40, [198, 12, 48]);
  line(bx + 24, by + 40, bx + 50, by + 16, [198, 12, 48]);
  // flag pin on box
  rect(bx + 52, by + 8, 12, 8, [198, 12, 48]);
  rect(bx + 52, by + 11, 12, 3, [255, 193, 7]);
}

// HERO 2 — Rugby final: green field, goalposts, ball, trophy.
function heroRugby(x: number, y: number, w: number, h: number) {
  sky(x, y, w, h, [120, 170, 220], [190, 215, 235]);
  rect(x, y + h - 46, w, 46, FIELD);
  rect(x, y + h - 46, w, 3, [255, 255, 255]);
  line(x + 20, y + h - 46, x + 20, y + h, [255, 255, 255]);
  line(x + w - 20, y + h - 46, x + w - 20, y + h, [255, 255, 255]);
  // crowd: two dense rows of dots across the stand
  for (let i = 0; i < 29; i++) {
    const px2 = x + 8 + i * 9;
    const py2 = y + 10 + (i % 2) * 8;
    circle(px2, py2, 3, [[198, 12, 48], [31, 78, 121], [255, 255, 255], [240, 180, 60], [58, 130, 66]][i % 5]);
  }
  // goalposts
  const gp = (gx: number) => {
    rect(gx, y + 30, 4, 52, [255, 255, 255]);
    rect(gx + 34, y + 30, 4, 52, [255, 255, 255]);
    rect(gx, y + 52, 38, 4, [255, 255, 255]);
  };
  gp(x + 18);
  gp(x + w - 56);
  // rugby ball centre
  const bcx = x + w / 2, bcy = y + h - 22;
  poly([[bcx - 26, bcy], [bcx - 12, bcy - 9], [bcx + 12, bcy - 9], [bcx + 26, bcy], [bcx + 12, bcy + 9], [bcx - 12, bcy + 9]], [140, 82, 45]);
  line(bcx - 12, bcy - 4, bcx + 12, bcy + 4, [255, 255, 255]);
  line(bcx - 12, bcy + 4, bcx + 12, bcy - 4, [255, 255, 255]);
  // players: two simple figures diving for the ball
  const player = (px2: number, py2: number, shirt: number[]) => {
    circle(px2, py2 - 12, 5, [232, 190, 150]);
    rect(px2 - 6, py2 - 7, 12, 14, shirt);
    rect(px2 - 8, py2 + 7, 5, 10, INK);
    rect(px2 + 3, py2 + 7, 5, 10, INK);
  };
  player(x + w / 2 - 58, y + h - 20, [31, 78, 121]);
  player(x + w / 2 + 58, y + h - 20, [198, 12, 48]);
  // trophy
  const tx = x + w - 44, ty = y + 8;
  rect(tx, ty, 22, 16, [240, 180, 60]);
  rect(tx - 4, ty + 2, 4, 8, [240, 180, 60]);
  rect(tx + 22, ty + 2, 4, 8, [240, 180, 60]);
  rect(tx + 8, ty + 16, 6, 6, [240, 180, 60]);
  rect(tx + 2, ty + 22, 18, 3, [240, 180, 60]);
}

// HERO 3 — F1 Qatar: night, floodlights, track, race car, chequered flag.
function heroF1(x: number, y: number, w: number, h: number) {
  sky(x, y, w, h, [16, 24, 60], [40, 60, 110]);
  // stars
  for (let i = 0; i < 24; i++) {
    px(x + 10 + ((i * 47) % (w - 20)), y + 6 + ((i * 31) % 26), [255, 255, 255]);
  }
  // floodlight pylons (no solid cones: thin light falls on the track)
  const pylon = (px2: number) => {
    rect(px2, y + 14, 4, 40, [200, 200, 200]);
    rect(px2 - 8, y + 8, 20, 8, [255, 255, 240]);
  };
  pylon(x + 30);
  pylon(x + w - 34);
  // track
  rect(x, y + h - 40, w, 40, [50, 50, 56]);
  for (let i = 0; i < 10; i++) rect(x + i * 34 + 4, y + h - 22, 18, 3, [255, 255, 255]);
  // race car
  const cx = x + w / 2 - 60, cy = y + h - 52;
  poly([[cx, cy + 16], [cx + 12, cy + 4], [cx + 60, cy + 4], [cx + 78, cy + 12], [cx + 118, cy + 12], [cx + 118, cy + 16]], [200, 20, 20]);
  rect(cx + 52, cy - 4, 26, 10, [200, 20, 20]); // cockpit
  rect(cx + 54, cy - 2, 22, 6, [30, 30, 40]);
  rect(cx + 96, cy + 2, 24, 5, [200, 20, 20]); // rear wing
  rect(cx + 112, cy - 4, 4, 10, [200, 20, 20]);
  circle(cx + 22, cy + 18, 9, INK);
  circle(cx + 22, cy + 18, 4, [200, 200, 200]);
  circle(cx + 96, cy + 18, 9, INK);
  circle(cx + 96, cy + 18, 4, [200, 200, 200]);
  // chequered flag
  const fx = x + w - 58, fy = y + h - 78;
  line(fx, fy, fx, fy + 34, [200, 200, 200]);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
    rect(fx + 2 + c * 6, fy + r * 6, 6, 6, (r + c) % 2 === 0 ? INK : [255, 255, 255]);
  }
}

// ---------- grid thumbnails (small original drawings) ----------
function thumb(kind: string, x: number, y: number, s: number) {
  // s = box size in px (about 56)
  const u = s / 56;
  switch (kind) {
    case "ball": { // football
      circle(x + 28 * u, y + 28 * u, 22 * u, [255, 255, 255]);
      circle(x + 28 * u, y + 28 * u, 22 * u, INK, false);
      poly([[x + 28 * u, y + 18 * u], [x + 37 * u, y + 25 * u], [x + 34 * u, y + 36 * u], [x + 22 * u, y + 36 * u], [x + 19 * u, y + 25 * u]], INK);
      px(x + 12 * u, y + 16 * u, INK); px(x + 44 * u, y + 16 * u, INK);
      break;
    }
    case "troops": { // helmet + flag
      circle(x + 28 * u, y + 24 * u, 14 * u, [70, 90, 60]);
      rect(x + 10 * u, y + 24 * u, 36 * u, 5 * u, [70, 90, 60]);
      line(x + 44 * u, y + 6 * u, x + 44 * u, y + 30 * u, INK);
      rect(x + 44 * u, y + 6 * u, 12 * u, 4 * u, [0, 110, 60]);
      rect(x + 44 * u, y + 10 * u, 12 * u, 4 * u, [255, 255, 255]);
      rect(x + 44 * u, y + 14 * u, 12 * u, 4 * u, [0, 110, 60]);
      break;
    }
    case "rocket": { // spacecraft undocking
      rect(x + 8 * u, y + 40 * u, 40 * u, 10 * u, [120, 120, 130]);
      poly([[x + 24 * u, y + 8 * u], [x + 32 * u, y + 8 * u], [x + 36 * u, y + 40 * u], [x + 20 * u, y + 40 * u]], [220, 220, 230]);
      rect(x + 26 * u, y + 18 * u, 4 * u, 8 * u, [60, 140, 220]);
      poly([[x + 20 * u, y + 40 * u], [x + 36 * u, y + 40 * u], [x + 28 * u, y + 52 * u]], [255, 150, 40]);
      circle(x + 46 * u, y + 14 * u, 2 * u, [255, 255, 255]);
      circle(x + 10 * u, y + 20 * u, 2 * u, [255, 255, 255]);
      break;
    }
    case "handshake": { // two leaders shaking hands
      circle(x + 16 * u, y + 14 * u, 7 * u, [232, 190, 150]);
      circle(x + 40 * u, y + 14 * u, 7 * u, [210, 170, 130]);
      rect(x + 9 * u, y + 21 * u, 14 * u, 18 * u, [31, 78, 121]);
      rect(x + 33 * u, y + 21 * u, 14 * u, 18 * u, [198, 12, 48]);
      rect(x + 21 * u, y + 30 * u, 14 * u, 6 * u, [232, 190, 150]);
      rect(x + 24 * u, y + 39 * u, 8 * u, 12 * u, INK);
      rect(x + 32 * u, y + 39 * u, 8 * u, 12 * u, INK);
      break;
    }
    case "cart": { // shopping cart
      poly([[x + 8 * u, y + 10 * u], [x + 46 * u, y + 10 * u], [x + 42 * u, y + 34 * u], [x + 14 * u, y + 34 * u]], [60, 90, 160]);
      line(x + 6 * u, y + 6 * u, x + 10 * u, y + 10 * u, [60, 90, 160]);
      circle(x + 18 * u, y + 44 * u, 5 * u, INK);
      circle(x + 38 * u, y + 44 * u, 5 * u, INK);
      rect(x + 16 * u, y + 14 * u, 8 * u, 8 * u, [255, 193, 7]);
      rect(x + 28 * u, y + 14 * u, 8 * u, 8 * u, [198, 12, 48]);
      break;
    }
    case "flag": { // China flag
      rect(x + 6 * u, y + 10 * u, 44 * u, 30 * u, [222, 41, 16]);
      poly([[x + 12 * u, y + 14 * u], [x + 14 * u, y + 19 * u], [x + 19 * u, y + 19 * u], [x + 15 * u, y + 22 * u], [x + 17 * u, y + 27 * u], [x + 12 * u, y + 24 * u], [x + 7 * u, y + 27 * u], [x + 9 * u, y + 22 * u], [x + 5 * u, y + 19 * u], [x + 10 * u, y + 19 * u]], [255, 222, 0]);
      break;
    }
    case "court": { // courthouse columns
      poly([[x + 6 * u, y + 18 * u], [x + 28 * u, y + 6 * u], [x + 50 * u, y + 18 * u]], [120, 110, 100]);
      rect(x + 10 * u, y + 20 * u, 5 * u, 24 * u, [120, 110, 100]);
      rect(x + 25 * u, y + 20 * u, 5 * u, 24 * u, [120, 110, 100]);
      rect(x + 40 * u, y + 20 * u, 5 * u, 24 * u, [120, 110, 100]);
      rect(x + 6 * u, y + 44 * u, 44 * u, 4 * u, [120, 110, 100]);
      break;
    }
    case "flame": { // tanker fire
      poly([[x + 28 * u, y + 6 * u], [x + 40 * u, y + 26 * u], [x + 34 * u, y + 44 * u], [x + 22 * u, y + 44 * u], [x + 16 * u, y + 26 * u]], [255, 120, 20]);
      poly([[x + 28 * u, y + 22 * u], [x + 34 * u, y + 32 * u], [x + 32 * u, y + 42 * u], [x + 24 * u, y + 42 * u], [x + 22 * u, y + 32 * u]], [255, 200, 40]);
      rect(x + 8 * u, y + 46 * u, 40 * u, 4 * u, [80, 80, 80]);
      break;
    }
    case "tree": { // baobab
      poly([[x + 24 * u, y + 18 * u], [x + 32 * u, y + 18 * u], [x + 34 * u, y + 46 * u], [x + 22 * u, y + 46 * u]], [150, 110, 70]);
      line(x + 28 * u, y + 18 * u, x + 12 * u, y + 8 * u, [90, 130, 60]);
      line(x + 28 * u, y + 18 * u, x + 28 * u, y + 6 * u, [90, 130, 60]);
      line(x + 28 * u, y + 18 * u, x + 44 * u, y + 8 * u, [90, 130, 60]);
      circle(x + 12 * u, y + 8 * u, 4 * u, [90, 130, 60]);
      circle(x + 28 * u, y + 6 * u, 4 * u, [90, 130, 60]);
      circle(x + 44 * u, y + 8 * u, 4 * u, [90, 130, 60]);
      break;
    }
    case "mine": { // miner helmet + pick
      circle(x + 28 * u, y + 22 * u, 13 * u, [255, 193, 7]);
      rect(x + 12 * u, y + 22 * u, 32 * u, 4 * u, [255, 193, 7]);
      circle(x + 28 * u, y + 14 * u, 3 * u, [255, 255, 255]);
      line(x + 10 * u, y + 46 * u, x + 46 * u, y + 34 * u, [120, 80, 40]);
      line(x + 40 * u, y + 34 * u, x + 48 * u, y + 42 * u, [120, 80, 40]);
      break;
    }
    case "parliament": { // NZ parliament / beehive
      rect(x + 10 * u, y + 16 * u, 36 * u, 30 * u, [200, 200, 200]);
      for (let i = 0; i < 4; i++) rect(x + 13 * u + i * 9 * u, y + 20 * u, 4 * u, 8 * u, [31, 78, 121]);
      rect(x + 24 * u, y + 34 * u, 8 * u, 12 * u, [31, 78, 121]);
      line(x + 28 * u, y + 16 * u, x + 28 * u, y + 6 * u, INK);
      poly([[x + 28 * u, y + 6 * u], [x + 38 * u, y + 9 * u], [x + 28 * u, y + 12 * u]], [0, 120, 100]);
      break;
    }
    case "cricket": { // bat + ball
      line(x + 14 * u, y + 10 * u, x + 30 * u, y + 40 * u, [200, 160, 110]);
      rect(x + 26 * u, y + 34 * u, 10 * u, 14 * u, [200, 160, 110]);
      circle(x + 44 * u, y + 16 * u, 6 * u, [198, 12, 48]);
      rect(x + 6 * u, y + 46 * u, 44 * u, 3 * u, [58, 130, 66]);
      break;
    }
    case "globe": { // small globe
      circle(x + 28 * u, y + 28 * u, 20 * u, [60, 140, 220]);
      poly([[x + 16 * u, y + 16 * u], [x + 30 * u, y + 14 * u], [x + 34 * u, y + 24 * u], [x + 22 * u, y + 30 * u]], [58, 130, 66]);
      poly([[x + 30 * u, y + 32 * u], [x + 42 * u, y + 30 * u], [x + 44 * u, y + 42 * u], [x + 32 * u, y + 44 * u]], [58, 130, 66]);
      break;
    }
  }
}

// ---------- world map ----------
const MAP = { x: 16, y: 612, w: 992, h: 124, latTop: 83, latBot: -55 };
function mapXY(lon: number, lat: number): [number, number] {
  const x = MAP.x + ((lon + 180) / 360) * MAP.w;
  const y = MAP.y + ((MAP.latTop - lat) / (MAP.latTop - MAP.latBot)) * MAP.h;
  return [x, y];
}
const LAND: [number, number][][] = [
  // North America
  [[-168, 66], [-140, 70], [-125, 72], [-110, 73], [-95, 80], [-85, 80], [-80, 73], [-76, 71], [-70, 62], [-65, 60], [-60, 55], [-55, 52], [-60, 47], [-65, 44], [-70, 42], [-74, 39], [-76, 35], [-80, 32], [-81, 26], [-84, 30], [-89, 29], [-94, 29], [-97, 26], [-97, 22], [-94, 18], [-90, 15], [-86, 13], [-83, 10], [-80, 8], [-77, 7], [-80, 9], [-85, 11], [-90, 14], [-95, 16], [-100, 18], [-105, 20], [-110, 23], [-114, 29], [-117, 33], [-122, 37], [-125, 40], [-124, 48], [-130, 55], [-135, 58], [-145, 60], [-155, 58], [-160, 55], [-165, 60], [-168, 66]],
  // South America
  [[-80, 9], [-77, 4], [-80, -3], [-81, -6], [-77, -12], [-72, -18], [-70, -23], [-70, -30], [-72, -37], [-73, -44], [-70, -50], [-68, -55], [-65, -55], [-68, -50], [-65, -45], [-62, -40], [-58, -35], [-52, -32], [-48, -28], [-41, -23], [-39, -17], [-35, -9], [-35, -6], [-40, -3], [-44, -2], [-50, 0], [-53, 4], [-58, 6], [-62, 9], [-68, 11], [-72, 12], [-76, 10], [-80, 9]],
  // Africa
  [[-17, 15], [-17, 21], [-15, 27], [-10, 31], [-5, 35], [0, 36], [10, 37], [11, 34], [20, 32], [25, 32], [32, 31], [34, 28], [35, 23], [37, 18], [40, 15], [43, 11], [48, 11], [51, 10], [46, 5], [41, 0], [40, -5], [38, -10], [36, -18], [33, -26], [28, -33], [20, -35], [17, -32], [14, -25], [12, -18], [13, -12], [12, -6], [9, 4], [4, 6], [-8, 5], [-13, 8], [-17, 12], [-17, 15]],
  // Eurasia
  [[-9, 37], [-9, 43], [-2, 44], [-1, 46], [-4, 48], [-1, 50], [3, 53], [5, 57], [8, 58], [10, 59], [6, 60], [5, 62], [10, 64], [12, 66], [18, 69], [25, 71], [30, 70], [32, 68], [35, 66], [40, 64], [44, 62], [48, 60], [50, 69], [60, 69], [70, 72], [80, 73], [90, 75], [100, 76], [110, 76], [120, 75], [130, 72], [140, 72], [150, 70], [158, 66], [162, 60], [158, 56], [155, 52], [142, 55], [140, 50], [135, 45], [130, 42], [127, 40], [122, 38], [120, 35], [118, 30], [115, 23], [110, 20], [108, 15], [105, 10], [103, 7], [100, 5], [98, 10], [95, 15], [92, 20], [90, 22], [88, 22], [85, 20], [80, 15], [77, 8], [75, 12], [72, 20], [68, 23], [66, 25], [62, 25], [58, 26], [56, 27], [54, 26], [52, 25], [50, 29], [48, 30], [48, 26], [50, 24], [52, 22], [55, 17], [58, 15], [55, 15], [52, 15], [48, 14], [44, 13], [42, 15], [40, 18], [38, 22], [35, 28], [34, 28], [32, 31], [35, 33], [36, 36], [30, 36], [27, 37], [23, 36], [22, 37], [19, 40], [15, 38], [12, 44], [8, 44], [3, 42], [0, 39], [-2, 37], [-6, 36], [-9, 37]],
  // Australia
  [[113, -22], [114, -30], [115, -35], [120, -34], [124, -33], [129, -32], [132, -32], [135, -35], [138, -35], [140, -38], [145, -38], [150, -37], [153, -32], [153, -27], [150, -23], [146, -19], [142, -15], [142, -11], [137, -12], [135, -15], [132, -12], [130, -13], [126, -14], [122, -17], [118, -20], [113, -22]],
  // Greenland
  [[-58, 64], [-45, 60], [-40, 65], [-30, 68], [-25, 70], [-20, 74], [-30, 76], [-45, 76], [-58, 72], [-58, 64]],
  // UK
  [[-5, 50], [-3, 53], [-5, 56], [-3, 58], [-1, 57], [0, 53], [1, 51], [-2, 50]],
  // Japan
  [[130, 31], [132, 33], [135, 34], [137, 35], [139, 37], [141, 39], [141, 41], [140, 43], [143, 44], [145, 44], [143, 42], [141, 39], [139, 36], [136, 34], [133, 33], [130, 31]],
  // New Zealand (two islands)
  [[174, -37], [176, -38], [178, -38], [176, -40], [174, -41], [173, -39], [174, -37]],
  [[167, -45], [169, -43], [171, -42], [173, -41], [172, -44], [169, -46], [167, -45]],
];
const ISLANDS: [number, number][] = [[95, 0], [105, -2], [115, -4], [125, -3], [135, -4], [143, -4], [150, -9]]; // Indonesia dots

// ---------- stories ----------
type Hero = { n: number; tag: string; head: string; sub: string; art: string; lon: number; lat: number };
type Grid = { n: number; tag: string; head: string; body: string; art: string; lon: number; lat: number; dx?: number; dy?: number };

const HEROES: Hero[] = [
  { n: 1, tag: "1 EUROPE • ELECTION", head: "Spain swings right as Sanchez concedes", sub: "The PP takes 134 seats and Vox 53; Sanchez phones Feijoo to concede after eight years in power.", art: "spain", lon: -3.7, lat: 40.42 },
  { n: 2, tag: "2 EUROPE • RUGBY", head: "France steal rugby final at the death", sub: "Attissogbe's last-play try seals it 40-34 with France down to 13 men at Twickenham.", art: "rugby", lon: -0.34, lat: 51.45 },
  { n: 3, tag: "3 MIDDLE EAST • MOTOR RACING", head: "Antonelli wins Qatar GP by 31 seconds", sub: "Debris ends Russell's hopes as Mercedes take a one-two; Antonelli's 10th win of 2026.", art: "f1", lon: 51.5, lat: 25.4 },
];

const GRID: Grid[] = [
  { n: 4, tag: "EUROPE • FOOTBALL", head: "Arsenal hold City 2-2, keep six-point lead", body: "Havertz and Timber answer Haaland and Fernandez in a controversial draw.", art: "ball", lon: -0.1, lat: 51.56, dx: 13, dy: -9 },
  { n: 5, tag: "MIDDLE EAST • DEFENCE", head: "Pakistan sends troops to Saudi Arabia", body: "First deployment under the new Mecca Alliance defence pact, the army says.", art: "troops", lon: 46.7, lat: 24.7 },
  { n: 6, tag: "ASIA • SPACE", head: "Shenzhou-23 undocks and heads home", body: "Three astronauts, one Pakistani, leave the Tiangong station for the trip home.", art: "rocket", lon: 100.29, lat: 40.96 },
  { n: 7, tag: "MIDDLE EAST • ISRAEL", head: "Netanyahu and Eisenkot meet, no deal", body: "Sunday-morning unity talks end with no progress and no more meetings planned.", art: "handshake", lon: 35.21, lat: 31.77 },
  { n: 8, tag: "AMERICAS • SHOPPING", head: "Black Friday sales up 5.8% in the US", body: "Tech leads the rush, up 7.9%; online sales jump 13.4%, Mastercard says.", art: "cart", lon: -74.0, lat: 40.71 },
  { n: 9, tag: "ASIA • TAIWAN", head: "China answers Taiwan vote with unity call", body: "Beijing renews its reunification call a day after Taiwan's local vote.", art: "flag", lon: 116.4, lat: 39.9 },
  { n: 10, tag: "MIDDLE EAST • JORDAN", head: "Court upholds death terms for church attack", body: "Three men sentenced over the October attack that killed nine worshippers.", art: "court", lon: 35.93, lat: 31.95, dx: 13, dy: -9 },
  { n: 11, tag: "AFRICA • EGYPT", head: "Tanker fire kills 31 above Giza tunnel", body: "A fuel tanker overturns and explodes; 21 more are injured, the ministry says.", art: "flame", lon: 31.2, lat: 30.01, dx: -11, dy: 0 },
  { n: 12, tag: "AFRICA • WILDLIFE", head: "Last bid to save South Africa's baobabs", body: "Centuries-old trees dug up for export face a final rescue effort.", art: "tree", lon: 29.5, lat: -23.5 },
  { n: 13, tag: "ASIA • PAKISTAN", head: "Gunmen kill 11 coal miners in ambush", body: "Vehicles carrying miners are attacked in the south-west, police say.", art: "mine", lon: 67.0, lat: 30.18 },
  { n: 14, tag: "OCEANIA • POLITICS", head: "Luxon opens coalition talks in Wellington", body: "National, with 40 seats, courts the Opportunity Party's seven.", art: "parliament", lon: 174.78, lat: -41.29, dx: -14, dy: -12 },
  { n: 15, tag: "OCEANIA • CRICKET", head: "New Zealand lead India by 243 in Christchurch", body: "Jurel's 88 and Jamieson's 4-69 shape day three of the second Test.", art: "cricket", lon: 172.64, lat: -43.53, dx: -2, dy: 2 },
];

const ALSO: string[] = [
  "16 OPEC+ ends meeting, no 2027 output targets set",
  "17 Houthis claim a strike on the port of Jeddah",
  "18 Two more tankers hit mines, burn in Hormuz",
  "19 Iran's currency hits another record low",
  "20 Zelenskyy offers a front-line ceasefire deal",
  "21 Russian strikes kill at least 3 in Ukraine",
  "22 Congo Ebola deaths pass 6,000: 6,025 dead",
  "23 Boat capsizes in Nigeria; at least 24 dead",
  "24 India beat China 3-1, record 4th hockey title",
  "25 Beach Boys co-founder Mike Love dies at 85",
  "26 Alabama lose 30-23 to Auburn in Iron Bowl",
  "27 Texans rally past Ravens 26-23 in overtime",
  "28 Hunger Games tops Thanksgiving box office",
  "29 TSA expects 3m+ screenings on Sunday",
  "30 Congress returns facing Dec 11 funding deadline",
  "31 White House plays down Huang security risk",
  "32 ICC vetting of judicial candidates fell short",
  "33 Swiss voters back curbs on noisy fireworks",
  "34 England beat Australia in T20I, lead 2-1",
  "35 Tall Blacks qualify for FIBA World Cup 2027",
  "36 Australia drop Nathan Lyon from Test squad",
  "37 UN envoy Albanese reaches Mexico",
  "38 Japan residents fight data centres by homes",
  "39 South Sudan extends voter registration",
  "40 Kenya and DRC restore diplomatic relations",
  "41 Kremlin says Europe hinders Ukraine peace",
  "42 Vance joins Trump for golf in Florida",
  "43 Bournemouth beat Fulham 2-1, 11th straight win",
];

const CLOCK_LINES = [
  "05:00 Stumps in Christchurch: NZ lead by 243  •  08:00 Polls open in Spain  •  12:00 Merseyside derby  •  14:00 Lights out at Lusail",
  "15:42 Shenzhou-23 undocks  •  16:30 Arsenal v Man City  •  16:40 France v South Africa kick off  •  19:00 Polls close in Spain  •  22:30 Sanchez concedes",
];

const REGION_BAR: [string, number, number[]][] = [
  ["EUROPE 8", 8, [31, 78, 121]],
  ["MIDDLE EAST 7", 7, [122, 59, 6]],
  ["ASIA 5", 5, [46, 107, 52]],
  ["AFRICA 6", 6, [178, 106, 0]],
  ["AMERICAS 11", 11, [123, 30, 59]],
  ["OCEANIA 5", 5, [15, 118, 110]],
  ["WORLD 1", 1, [85, 85, 85]],
];

const NUMBERS_LINE = "THE DAY IN NUMBERS:  134 PP seats  •  40-34 France win  •  5.8% Black Friday sales  •  10th Antonelli win  •  243 NZ lead  •  31 Cairo dead";

// ---------- layout ----------
function bold(s: string, x: number, y: number, scale: number, c: number[]) {
  drawText(s, x, y, scale, c);
  drawText(s, x + 1, y, scale, c);
}
function boldCentered(s: string, cx: number, y: number, scale: number, c: number[]) {
  bold(s, cx - (textW(s, scale) + 1) / 2, y, scale, c);
}
function frame(x: number, y: number, w: number, h: number, c: number[]) {
  rect(x, y, w, 1, c);
  rect(x, y + h - 1, w, 1, c);
  rect(x, y, 1, h, c);
  rect(x + w - 1, y, 1, h, c);
}

function drawHeader() {
  bold("THE WORLD'S NEWS IN ONE PICTURE", 16, 6, 1, RED);
  const count = "43 STORIES • 7 REGIONS • ONE DAY";
  bold(count, W - 16 - textW(count, 1) - 1, 6, 1, INK);
  rect(16, 18, W - 32, 2, RED);
  drawTextCentered("Sunday 29 November 2026", W / 2, 26, 4, INK);
  drawTextCentered("Every story here happened, or was first reported, on Sunday 29 November 2026 (UTC).", W / 2, 58, 1, GREY);
  // region bar
  let total = 0;
  for (const [label] of REGION_BAR) total += textW(label, 1) + 12;
  total += (REGION_BAR.length - 1) * 6;
  let rx = (W - total) / 2;
  for (const [label, , col] of REGION_BAR) {
    const cw = textW(label, 1) + 12;
    rect(rx, 74, cw, 18, col);
    drawText(label, rx + 6, 79, 1, [255, 255, 255]);
    rx += cw + 6;
  }
  // numbers strip
  rect(16, 96, W - 32, 18, LIGHT);
  const label = "THE DAY IN NUMBERS:  ";
  const rest = NUMBERS_LINE.slice(label.length);
  drawText(NUMBERS_LINE, 24, 101, 1, INK);
  bold(label, 24, 101, 1, RED);
  void rest;
}

function drawHeroes() {
  const pw = 325;
  const xs = [16, 349, 682];
  const arts: ((x: number, y: number, w: number, h: number) => void)[] = [heroSpain, heroRugby, heroF1];
  for (let i = 0; i < 3; i++) {
    const hero = HEROES[i];
    const x = xs[i];
    bold(hero.tag, x, 118, 1, RED);
    arts[i](x, 132, pw, 118);
    frame(x, 132, pw, 118, INK);
    const lines = wrap(hero.head, pw - 20, 2);
    for (let li = 0; li < lines.length; li++) bold(lines[li], x, 256 + li * 16, 2, INK);
    const subs = wrap(hero.sub, pw, 1);
    for (let li = 0; li < Math.min(subs.length, 2); li++) drawText(subs[li], x, 292 + li * 9, 1, INK);
  }
}

function drawGrid() {
  for (let i = 0; i < GRID.length; i++) {
    const g = GRID[i];
    const col = i % 4, row = Math.floor(i / 4);
    const x = 16 + col * 250;
    const y = 320 + row * 88;
    rect(x, y + 6, 60, 66, LIGHT);
    frame(x, y + 6, 60, 66, [200, 194, 180]);
    thumb(g.art, x + 2, y + 8, 56);
    bold(g.n + " " + g.tag, x + 66, y + 6, 1, RED);
    const hl = wrap(g.head, 174, 1);
    for (let li = 0; li < Math.min(hl.length, 2); li++) bold(hl[li], x + 66, y + 16 + li * 9, 1, INK);
    const bl = wrap(g.body, 174, 1);
    for (let li = 0; li < Math.min(bl.length, 3); li++) drawText(bl[li], x + 66, y + 36 + li * 9, 1, [60, 60, 60]);
  }
}

function drawMap() {
  bold("WHERE IT HAPPENED", 16, 592, 1, RED);
  const note = "Numbered pins mark stories 1-15 above.";
  drawText(note, W - 16 - textW(note, 1), 592, 1, GREY);
  rect(MAP.x, MAP.y, MAP.w, MAP.h, [190, 220, 235]);
  frame(MAP.x, MAP.y, MAP.w, MAP.h, INK);
  for (const polyPts of LAND) {
    const pts: [number, number][] = polyPts.map(([lon, lat]) => mapXY(lon, lat));
    poly(pts, [216, 196, 150]);
    for (let i = 0; i < pts.length; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[(i + 1) % pts.length];
      line(Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1), [170, 150, 105]);
    }
  }
  for (const [lon, lat] of ISLANDS) {
    const [x, y] = mapXY(lon, lat);
    circle(Math.round(x), Math.round(y), 3, [216, 196, 150]);
  }
  const pins: { n: number; lon: number; lat: number; dx?: number; dy?: number }[] = [
    ...HEROES.map((h) => ({ n: h.n, lon: h.lon, lat: h.lat })),
    ...GRID.map((g) => ({ n: g.n, lon: g.lon, lat: g.lat, dx: g.dx, dy: g.dy })),
  ];
  for (const p of pins) {
    const [tx, ty] = mapXY(p.lon, p.lat);
    const cx = Math.round(tx + (p.dx || 0));
    const cy = Math.round(ty + (p.dy || 0));
    if (p.dx || p.dy) line(Math.round(tx), Math.round(ty), cx, cy, RED);
    circle(cx, cy, 8, RED);
    const num = String(p.n);
    drawText(num, cx - textW(num, 1) / 2, cy - 4, 1, [255, 255, 255]);
  }
}

function drawAlsoOn() {
  bold("ALSO ON SUNDAY 29 NOVEMBER", 16, 748, 1, RED);
  const colX = [16, 349, 682];
  const cols: string[][] = [[], [], []];
  ALSO.forEach((item, i) => cols[i < 10 ? 0 : i < 19 ? 1 : 2].push(item));
  for (let c = 0; c < 3; c++) {
    for (let r = 0; r < cols[c].length; r++) {
      const lines = wrap(cols[c][r], 325, 1);
      for (let li = 0; li < lines.length; li++) {
        drawText(lines[li], colX[c], 764 + r * 11 + li * 9, 1, INK);
      }
    }
  }
}

function drawFooter() {
  bold("BY THE CLOCK — UTC", 16, 886, 1, RED);
  drawText(CLOCK_LINES[0], 16, 902, 1, INK);
  drawText(CLOCK_LINES[1], 16, 914, 1, INK);
  const dc = "DATE CHECK: India's hockey final was played Sat 28 Nov and reported Sun 29 Nov. Spain's count is with about 92% of votes in. Every other story happened, or was first reported, on Sun 29 Nov (UTC).";
  const dcLines = wrap(dc, W - 32, 1);
  for (let li = 0; li < dcLines.length; li++) drawText(dcLines[li], 16, 928 + li * 10, 1, INK);
  drawTextCentered("Sources: Reuters, AP, AFP, Xinhua, FIA, Mastercard. All drawings original. News Image — 29 November 2026, make.fun.", W / 2, 958, 1, GREY);
  rect(16, 972, W - 32, 2, RED);
}

// ---------- main ----------
import { createHash } from "node:crypto";
function main() {
  fill(PAPER);
  drawHeader();
  drawHeroes();
  drawGrid();
  drawMap();
  drawAlsoOn();
  drawFooter();
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  mkdirSync(outDir, { recursive: true });
  const png = encodePNG(fb, W, H);
  writeFileSync(outDir + "/entry.png", png);
  const sha = createHash("sha256").update(png).digest("hex");
  console.log("wrote " + outDir + "/entry.png " + png.length + " bytes sha256=" + sha);
}
main();
