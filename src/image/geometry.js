/* Sizes and turns for picture editors. Pure: nothing here touches the DOM. */

/** @typedef {{ w: number, h: number }} Size */
/** @typedef {{ mode: 'none' | 'size' | 'percent' | 'longest', width?: number | null, height?: number | null, percent?: number | null, longest?: number | null, keepAspect?: boolean, upscale?: boolean }} ResizeSpec */

export const MAX_STRAIGHTEN = 45;

/** An angle in tenths of a degree, within -45..45. @param {number} d @returns {number} */
export const clampDeg = (d) => Math.round(Math.min(MAX_STRAIGHTEN, Math.max(-MAX_STRAIGHTEN, d)) * 10) / 10;

/**
 * How much of a picture is left when it is turned by `deg` and the empty corners are cut off: the largest centred box
 * of the same shape that stays inside the turned picture.
 * @param {Size} size @param {number} deg @returns {number}
 */
export function straightenScale(size, deg) {
  const a = Math.abs((deg * Math.PI) / 180), c = Math.cos(a), s = Math.sin(a);
  const { w, h } = size;
  return Math.min(1, w / (w * c + h * s), h / (w * s + h * c));
}

/** The size after straightening: rounded down and 1 px in, so no part-empty pixel shows at a corner. @param {Size} size @param {number} deg @returns {Size} */
export function straightenSize(size, deg) {
  if (!deg) return size;
  const k = straightenScale(size, deg);
  return { w: Math.max(1, Math.floor(size.w * k - 1)), h: Math.max(1, Math.floor(size.h * k - 1)) };
}

/** The size after one turn: { t: 'rot' }, { t: 'flip' } or { t: 'straighten', deg }. Anything else keeps it. @param {Size} size @param {any} op @returns {Size} */
export function turnedSize(size, op) {
  if (op.t === 'rot') return { w: size.h, h: size.w };
  if (op.t === 'straighten') return straightenSize(size, op.deg);
  return size;
}

const px = (n) => Math.max(1, Math.round(n));
const set = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;

/**
 * Output size for a resize. Never larger than the picture unless `upscale` is on.
 * size: width and/or height (keeping the ratio, both together make a box to fit inside); percent: of both sides;
 * longest: the longer side becomes that many pixels.
 * @param {Size} src @param {ResizeSpec} spec @returns {Size}
 */
export function resizeTo(src, spec) {
  const { w, h } = src;
  let out = { w, h };
  if (spec.mode === 'percent' && set(spec.percent)) out = { w: px((w * spec.percent) / 100), h: px((h * spec.percent) / 100) };
  else if (spec.mode === 'longest' && set(spec.longest)) {
    const k = spec.longest / Math.max(w, h);
    out = { w: px(w * k), h: px(h * k) };
  } else if (spec.mode === 'size') {
    const tw = set(spec.width) ? spec.width : null, th = set(spec.height) ? spec.height : null;
    if (spec.keepAspect) {
      if (tw && th) { const k = Math.min(tw / w, th / h); out = { w: px(w * k), h: px(h * k) }; }
      else if (tw) out = { w: px(tw), h: px((h * tw) / w) };
      else if (th) out = { w: px((w * th) / h), h: px(th) };
    } else out = { w: px(tw ?? w), h: px(th ?? h) };
  }
  if (spec.upscale) return out;
  if (spec.keepAspect || spec.mode === 'percent' || spec.mode === 'longest') return out.w > w || out.h > h ? { w, h } : out;
  return { w: Math.min(out.w, w), h: Math.min(out.h, h) };
}

/** Sizes to draw through when shrinking: halving until within 2x of the target keeps small text sharp. @param {Size} from @param {Size} to @returns {Size[]} */
export function shrinkSteps(from, to) {
  const steps = [];
  let { w, h } = from;
  while (w > to.w * 2 && h > to.h * 2) {
    w = Math.max(to.w, Math.ceil(w / 2)); h = Math.max(to.h, Math.ceil(h / 2));
    steps.push({ w, h });
  }
  if (w !== to.w || h !== to.h || !steps.length) steps.push({ w: to.w, h: to.h });
  return steps;
}

/** Common sizes to offer: a box fits the picture inside it with the ratio kept. */
export const IMAGE_SIZES = [
  { id: 'hd', label: 'HD', spec: { mode: 'size', width: 1280, height: 720, keepAspect: true, upscale: false } },
  { id: 'fhd', label: 'Full HD', spec: { mode: 'size', width: 1920, height: 1080, keepAspect: true, upscale: false } },
  { id: '4k', label: '4K', spec: { mode: 'size', width: 3840, height: 2160, keepAspect: true, upscale: false } },
  { id: 'half', label: 'Half', spec: { mode: 'percent', percent: 50, keepAspect: true, upscale: false } },
  { id: 'double', label: 'Double', spec: { mode: 'percent', percent: 200, keepAspect: true, upscale: true } },
];
