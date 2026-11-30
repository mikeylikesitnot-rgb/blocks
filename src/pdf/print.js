/* Print a built PDF (PH-228): the bytes go into a hidden iframe as a blob URL and the browser's own PDF viewer
   prints them, so marks, form values and removals print exactly as they download. If the frame can't be printed
   (a browser that blocks it), the PDF opens in a new tab to print from there; if that is blocked too, the caller
   offers a button that opens it from a fresh click (openPrinted). Blob URLs are always revoked. */

let active = null; // clears the last print's frame and URL; run when the next print starts or the workbench goes
let lastUrl = null; // the last print's blob URL while it is still alive (for openPrinted)

/** Remove the last print's frame and its blob URL. */
export function clearPrint() {
  const run = active;
  active = null;
  run?.();
}

/** Open the last print's PDF in a new tab (call it from a click, so it isn't blocked). True if a tab opened. */
export function openPrinted(win = window) {
  if (!lastUrl) return false;
  try { return !!win.open(lastUrl, '_blank'); } catch { return false; }
}

/**
 * Print `bytes`. Resolves 'printed' (the print dialog was asked for), 'tab' (opened in a new tab instead),
 * 'blocked' (that was blocked too; openPrinted() from a click still works) or 'cancelled' (a newer print replaced it).
 * `env` is for tests.
 */
export function printPdf(bytes, env = {}) {
  const win = env.window || window;
  const doc = env.document || document;
  // The print dialog may stay open a long while (Chrome prints a PDF frame asynchronously and may fire afterprint
  // straight away), so the frame is only removed by the next print, the workbench closing, or this timer.
  const keepMs = env.keepMs ?? 10 * 60e3;
  const loadMs = env.loadMs ?? 15e3;
  clearPrint();
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  lastUrl = url;
  const frame = doc.createElement('iframe');
  frame.title = 'Print';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.className = 'mk-pdf-printframe';
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none;';
  let timer = null;
  let settle = () => {};
  const cleanup = (revokeLater = false) => {
    clearTimeout(timer);
    frame.remove();
    if (lastUrl === url) lastUrl = null;
    // A tab that was just opened reads the blob as it loads, so its URL goes a minute later instead of now.
    if (revokeLater) setTimeout(() => URL.revokeObjectURL(url), 60e3); else URL.revokeObjectURL(url);
    settle('cancelled');
  };
  active = () => cleanup();
  return new Promise((resolve) => {
    let settled = false;
    settle = (v) => { if (!settled) { settled = true; resolve(v); } };
    const fallback = () => {
      if (settled) return;
      clearTimeout(timer);
      frame.remove();
      let tab = null;
      try { tab = win.open(url, '_blank'); } catch { tab = null; }
      if (tab) {
        active = null;
        if (lastUrl === url) lastUrl = null;
        setTimeout(() => URL.revokeObjectURL(url), 60e3);
        settle('tab');
        return;
      }
      // Blocked: the URL stays alive for openPrinted() until the next print or the workbench goes.
      active = () => cleanup(true);
      settle('blocked');
    };
    frame.onload = () => {
      if (settled) return;
      try {
        const w = frame.contentWindow;
        if (!w) throw new Error('no frame');
        w.focus();
        w.print();
        clearTimeout(timer);
        timer = setTimeout(() => { if (active) clearPrint(); }, keepMs);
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
