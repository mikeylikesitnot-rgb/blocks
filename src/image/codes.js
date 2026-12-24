/* What a barcode or QR code says. Pure; the reading itself is in codes-reader.js. */

/** The web address in a code, or null. Only http and https count, so a code can't run a script or open an app. @param {string} text @returns {string | null} */
export function codeLink(text) {
  try {
    const t = String(text).trim();
    if (!/^https?:\/\//i.test(t)) return null;
    const u = new URL(t);
    return u.username || u.password ? null : u.href;
  } catch { return null; }
}

/** zxing results as [{ text, format, box }], without repeats. @param {any[]} results @returns {{ text: string, format: string, box: { x: number, y: number, w: number, h: number } }[]} */
export function cleanCodes(results) {
  const seen = new Set(), out = [];
  for (const r of results || []) {
    if (r.isValid === false || !r.text) continue;
    const ps = Object.values(r.position || {}).filter((p) => p && typeof p.x === 'number');
    const xs = ps.map((p) => p.x), ys = ps.map((p) => p.y);
    const box = ps.length ? { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) } : { x: 0, y: 0, w: 0, h: 0 };
    const key = `${r.format}|${r.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ text: r.text, format: String(r.format || 'Code'), box });
  }
  return out;
}
