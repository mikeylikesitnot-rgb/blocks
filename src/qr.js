/*
 * QR codes, drawn in the browser with no library: text in, an SVG path out. Byte mode, error
 * correction M, versions 1 to 20 (up to 666 bytes): plenty for a link or an authenticator secret.
 * test/qr.test.jsx reads every size back with a real decoder.
 */

// Per version (index 1-20): error correction bytes per block, and blocks, at level M.
const EC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26];
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16];

/** Every module that isn't a fixed pattern: data and error correction, plus the leftover bits. */
function rawBits(v) {
  let n = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const align = Math.floor(v / 7) + 2;
    n -= (25 * align - 10) * align - 55;
    if (v >= 7) n -= 36;
  }
  return n;
}
const dataBytes = (v) => Math.floor(rawBits(v) / 8) - EC[v] * BLOCKS[v];

// GF(256) with 0x11d.
const mul = (a, b) => {
  let z = 0;
  for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((b >>> i) & 1) * a; }
  return z & 255;
};
function generator(degree) {
  const g = new Array(degree).fill(0);
  g[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) { g[j] = mul(g[j], root); if (j + 1 < degree) g[j] ^= g[j + 1]; }
    root = mul(root, 2);
  }
  return g;
}
function remainder(data, g) {
  const r = new Array(g.length).fill(0);
  for (const b of data) {
    const f = b ^ r.shift();
    r.push(0);
    g.forEach((c, i) => { r[i] ^= mul(c, f); });
  }
  return r;
}

function codewords(bytes, v) {
  const bits = [];
  const put = (value, len) => { for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  put(4, 4);
  put(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  const room = dataBytes(v) * 8;
  put(0, Math.min(4, room - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < room; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));

  const total = Math.floor(rawBits(v) / 8);
  const n = BLOCKS[v];
  const short = n - (total % n);
  const shortLen = Math.floor(total / n) - EC[v];
  const g = generator(EC[v]);
  const blocks = [];
  for (let i = 0, k = 0; i < n; i++) {
    const d = data.slice(k, k += shortLen + (i < short ? 0 : 1));
    blocks.push({ d, e: remainder(d, g) });
  }
  const out = [];
  for (let i = 0; i <= shortLen; i++) for (const b of blocks) if (i < b.d.length) out.push(b.d[i]);
  for (let i = 0; i < EC[v]; i++) for (const b of blocks) out.push(b.e[i]);
  return out;
}

function alignments(v) {
  if (v === 1) return [];
  const n = Math.floor(v / 7) + 2;
  const step = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2;
  const at = [6];
  for (let p = v * 4 + 10; at.length < n; p -= step) at.splice(1, 0, p);
  return at;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** How hard a grid is to scan: long runs, solid squares, finder look-alikes, uneven dark and light. */
function penalty(m) {
  const n = m.length;
  let score = 0; let dark = 0;
  const line = (get) => {
    let run = 1; let bits = '';
    for (let i = 0; i < n; i++) {
      bits += get(i) ? '1' : '0';
      if (i && get(i) === get(i - 1)) { run++; if (run === 5) score += 3; else if (run > 5) score++; } else run = 1;
    }
    for (const look of ['10111010000', '00001011101']) for (let at = bits.indexOf(look); at >= 0; at = bits.indexOf(look, at + 1)) score += 40;
  };
  for (let y = 0; y < n; y++) {
    line((i) => m[y][i]);
    line((i) => m[i][y]);
    for (let x = 0; x < n; x++) {
      if (m[y][x]) dark++;
      if (x + 1 < n && y + 1 < n && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) score += 3;
    }
  }
  return score + Math.floor(Math.abs((dark * 20) / (n * n) - 10)) * 10;
}

/** The grid of a QR code: rows of true (dark) and false. */
export function qrGrid(text) {
  const bytes = [...new TextEncoder().encode(String(text))];
  let v = 1;
  while (v <= 20 && 4 + (v < 10 ? 8 : 16) + bytes.length * 8 > dataBytes(v) * 8) v++;
  if (v > 20) throw new Error('That is too long for a QR code');
  const n = v * 4 + 17;
  const m = Array.from({ length: n }, () => new Array(n).fill(false));
  const fixed = Array.from({ length: n }, () => new Array(n).fill(false));
  const set = (x, y, on) => { m[y][x] = on; fixed[y][x] = true; };

  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx; const y = cy + dy; const d = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && x < n && y >= 0 && y < n) set(x, y, d !== 2 && d !== 4);
    }
  }
  const al = alignments(v);
  al.forEach((cx, i) => al.forEach((cy, j) => {
    const last = al.length - 1;
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));

  const format = (mask) => {
    const data = mask; // level M is 00
    let r = data;
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const bits = ((data << 10) | r) ^ 0x5412;
    const bit = (i) => ((bits >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i));
    set(8, n - 8, true);
  };
  format(0); // holds the places; written for real once the mask is picked
  if (v >= 7) {
    let r = v;
    for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
    const bits = (v << 12) | r;
    for (let i = 0; i < 18; i++) {
      const on = ((bits >>> i) & 1) === 1; const a = n - 11 + (i % 3); const b = Math.floor(i / 3);
      set(a, b, on); set(b, a, on);
    }
  }

  const words = codewords(bytes, v);
  let i = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let k = 0; k < n; k++) for (let j = 0; j < 2; j++) {
      const x = right - j; const y = ((right + 1) & 2) === 0 ? n - 1 - k : k;
      if (!fixed[y][x] && i < words.length * 8) { m[y][x] = ((words[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++; }
    }
  }

  const flip = (mask) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fixed[y][x] && MASKS[mask](x, y)) m[y][x] = !m[y][x]; };
  let best = 0; let low = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    flip(mask); format(mask);
    const p = penalty(m);
    if (p < low) { low = p; best = mask; }
    flip(mask);
  }
  flip(best); format(best);
  return m;
}

/** { size, d }: the grid as one SVG path, each dark module a 1x1 square. Leave 4 modules clear around it. */
export function qrPath(text) {
  const m = qrGrid(text);
  let d = '';
  m.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let w = 1;
      while (row[x + w]) w++;
      d += `M${x} ${y}h${w}v1h-${w}z`;
      x += w;
    }
  });
  return { size: m.length, d };
}
