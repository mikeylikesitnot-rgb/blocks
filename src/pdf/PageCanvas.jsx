import { useEffect, useRef, useState } from 'react';
import { drawPage } from './render.js';

/* One page drawn by pdf.js. It draws when it scrolls into view (thumbnails of a
   500-page file would otherwise all render at once), redraws when the page,
   its rotation or the width changes, and cancels a draw still running. */
export function PageCanvas({ doc, index, rotate, width, className = '', label, forms = false, clip = null }) {
  const clipKey = clip ? `${clip.l},${clip.t},${clip.r},${clip.b}` : '';
  const canvas = useRef(null);
  const [seen, setSeen] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = canvas.current;
    if (!el || seen) return undefined;
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return undefined; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect(); }
    }, { rootMargin: '300px' });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);

  useEffect(() => {
    if (!seen || !doc || !canvas.current || !width) return undefined;
    let task = null;
    let gone = false;
    setFailed(false);
    drawPage(doc, index, rotate, canvas.current, width, { forms, clip })
      .then((t) => { task = t; if (gone) t.cancel(); return t.promise; })
      .catch((err) => { if (!gone && err?.name !== 'RenderingCancelledException') setFailed(true); });
    return () => { gone = true; task?.cancel(); };
  }, [seen, doc, index, rotate, width, forms, clipKey]);

  return (
    <span className={`mk-pdf-paper ${className}`}>
      <canvas ref={canvas} role="img" aria-label={label} />
      {failed && <span className="mk-pdf-fail">Page could not be drawn</span>}
    </span>
  );
}
