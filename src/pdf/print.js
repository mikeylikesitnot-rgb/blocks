/* Print a built PDF (PH-228): the bytes go into a hidden iframe as a blob URL and the browser's own PDF viewer
   prints them, so marks, form values and removals print exactly as they download. If the frame can't be printed
   (a browser that blocks it), the PDF opens in a new tab to print from there. Blob URLs are always revoked. */

let active = null; // the frame of the last print, cleared when the next one starts or the workbench goes

/** Remove the last print's frame and its blob URL. */
export function clearPrint() {
  active?.();
  active = null;
}

/**
 * Print `bytes`. Resolves 'printed' (the print dialog was asked for), 'tab' (opened in a new tab instead) or
 * 'blocked' (that was blocked too; the caller should say so). `env` is for tests.
 */
export function printPdf(bytes, env = {}) {
  const win = env.window || window;
  const doc = env.document || document;
  const keepMs = env.keepMs ?? 10 * 60e3; // the print dialog may stay open a while; the frame must outlive it
  const loadMs = env.loadMs ?? 15e3;
  clearPrint();
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const frame = doc.createElement('iframe');
  frame.title = 'Print';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.className = 'mk-pdf-printframe';
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none;';
  let timer = null;
  let gone = false;
  const cleanup = () => {
    if (gone) return;
    gone = true;
    clearTimeout(timer);
    frame.remove();
    URL.revokeObjectURL(url);
    if (active === cleanup) active = null;
  };
  active = cleanup;
  return new Promise((resolve) => {
    let settled = false;
    const settle = (v) => { if (!settled) { settled = true; resolve(v); } };
    const fallback = () => {
      if (settled) return;
      let tab = null;
      try { tab = win.open(url, '_blank'); } catch { tab = null; }
      // The tab reads the blob as it loads, so its URL is revoked a minute later instead of now.
      gone = true;
      clearTimeout(timer);
      frame.remove();
      if (active === cleanup) active = null;
      setTimeout(() => URL.revokeObjectURL(url), 60e3);
      settle(tab ? 'tab' : 'blocked');
    };
    frame.onload = () => {
      if (settled || gone) return;
      try {
        const w = frame.contentWindow;
        if (!w) throw new Error('no frame');
        w.focus();
        w.print();
        w.addEventListener?.('afterprint', () => setTimeout(cleanup, 1000));
        clearTimeout(timer);
        timer = setTimeout(cleanup, keepMs);
        settle('printed');
      } catch {
        fallback();
      }
    };
    timer = setTimeout(fallback, loadMs); // the frame never loaded
    frame.src = url;
    doc.body.appendChild(frame);
  });
}
