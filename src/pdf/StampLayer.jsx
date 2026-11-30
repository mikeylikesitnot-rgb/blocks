import { useEffect, useState } from 'react';
import { pageViewport } from './render.js';

/*
 * Stamps on one page in the Read view (PH-231): applied stamps and, while the Stamp dialog is open, the one being set
 * up (live preview). Drawn from the same layout as the download (stamps.js), in the page's upright view in points.
 * Watermarks "behind" are blended (multiply) so the page's words show through, as they will over it in the PDF.
 */
export function StampLayer({ doc, index, rotate, width, itemsFor, n, size = null }) {
  // `size` (PH-232): the page as written when it is cropped or resized ({ w, h } points as shown); else read from pdf.js.
  const [read, setView] = useState(null); // { w, h } in points as shown
  const view = size || read;
  useEffect(() => {
    let gone = false;
    if (!doc) return undefined;
    pageViewport(doc, index, rotate, 100).then((v) => { if (!gone) setView({ w: v.width / v.scale, h: v.height / v.scale }); }, () => {});
    return () => { gone = true; };
  }, [doc, index, rotate]);
  if (!view || !itemsFor) return null;
  const items = itemsFor(n, view.w, view.h);
  if (!items.length) return null;
  return (
    <svg className="mk-pdf-stamps" viewBox={`0 0 ${view.w} ${view.h}`} width={width} height={(width * view.h) / view.w}
      aria-hidden data-mk-pdf-stamps={n}>
      {items.map((it, i) => {
        const y = view.h - it.y;
        return (
          <text key={i} x={it.x} y={y} fontSize={it.size} fill={it.color} fillOpacity={it.opacity}
            transform={it.angle ? `rotate(${-it.angle} ${it.x} ${y})` : undefined}
            className={it.behind ? 'mk-pdf-stamp-behind' : undefined}>{it.text}</text>
        );
      })}
    </svg>
  );
}
