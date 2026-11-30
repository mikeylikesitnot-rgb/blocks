import { useRef } from 'react';
import { cx } from '../cx.js';

/*
 * Crop tool (PH-232) over one page in the Read view, shown whole while the tool is on. Drag a box on the page; drag
 * inside it to move it, a corner to resize it; arrow keys move it (Shift: further), Alt+arrows resize it.
 * `frac` is the box as shown fractions { l, t, r, b } (the draft, or the page's crop now); `draft` says it is
 * the one being set up. The options strip has Apply (this / picked / all pages).
 */
const MIN = 0.03;
const clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, n));
const CORNERS = ['nw', 'ne', 'sw', 'se'];

export function CropLayer({ width, height, frac, draft, onChange, pageLabel }) {
  const el = useRef(null);
  const drag = useRef(null);
  const at = (e) => {
    const r = el.current.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / (r.width || 1)), clamp((e.clientY - r.top) / (r.height || 1))];
  };
  const down = (e, mode) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const p = at(e);
    // Touch: the page scrolls under a finger, so a tap (not a drag) puts a box on the page to adjust by its handles.
    if (mode === 'new' && e.pointerType === 'touch') {
      if (!frac) onChange({ l: 0.1, t: 0.1, r: 0.9, b: 0.9 }, true);
      return;
    }
    drag.current = { mode, start: p, from: frac };
    el.current.setPointerCapture?.(e.pointerId);
    if (mode === 'new') onChange({ l: p[0], t: p[1], r: p[0], b: p[1] }, false);
  };
  const moveTo = (e) => {
    const d = drag.current;
    if (!d) return;
    const [x, y] = at(e);
    const [sx, sy] = d.start;
    if (d.mode === 'new') { onChange({ l: Math.min(sx, x), t: Math.min(sy, y), r: Math.max(sx, x), b: Math.max(sy, y) }, false); return; }
    const f = d.from;
    if (d.mode === 'move') {
      const dx = clamp(x - sx, -f.l, 1 - f.r);
      const dy = clamp(y - sy, -f.t, 1 - f.b);
      onChange({ l: f.l + dx, t: f.t + dy, r: f.r + dx, b: f.b + dy }, false);
      return;
    }
    const n = { ...f };
    if (d.mode.includes('w')) n.l = Math.min(x, f.r - MIN);
    if (d.mode.includes('e')) n.r = Math.max(x, f.l + MIN);
    if (d.mode.includes('n')) n.t = Math.min(y, f.b - MIN);
    if (d.mode.includes('s')) n.b = Math.max(y, f.t + MIN);
    onChange(n, false);
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || !frac) return;
    // A click without a drag (or a sliver) leaves no box.
    if (frac.r - frac.l < MIN || frac.b - frac.t < MIN) onChange(d.mode === 'new' ? null : d.from, true);
    else onChange(frac, true);
  };
  const onKey = (e) => {
    if (!frac || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const step = e.shiftKey && !e.altKey ? 0.05 : 0.005;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    if (e.altKey) {
      // Resize from the bottom-right corner.
      onChange({ ...frac, r: clamp(frac.r + dx, frac.l + MIN), b: clamp(frac.b + dy, frac.t + MIN) }, true);
      return;
    }
    const mx = clamp(dx, -frac.l, 1 - frac.r);
    const my = clamp(dy, -frac.t, 1 - frac.b);
    onChange({ l: frac.l + mx, t: frac.t + my, r: frac.r + mx, b: frac.b + my }, true);
  };
  const box = frac && { left: frac.l * width, top: frac.t * height, width: (frac.r - frac.l) * width, height: (frac.b - frac.t) * height };
  return (
    <div ref={el} className="mk-pdf-croplayer" style={{ width, height }} data-mk-crop
      onPointerDown={(e) => down(e, 'new')} onPointerMove={moveTo} onPointerUp={up} onPointerCancel={up}>
      {box && (
        <div className={cx('mk-pdf-cropbox', draft && 'mk-pdf-cropbox-draft')} style={box} tabIndex={0} role="group"
          aria-label={`Crop box on ${pageLabel}: arrow keys move it, Alt+arrows resize it`}
          onPointerDown={(e) => down(e, 'move')} onKeyDown={onKey}>
          {CORNERS.map((c) => (
            <span key={c} className={`mk-pdf-crophandle mk-pdf-crophandle-${c}`} aria-hidden onPointerDown={(e) => down(e, c)} />
          ))}
        </div>
      )}
    </div>
  );
}
