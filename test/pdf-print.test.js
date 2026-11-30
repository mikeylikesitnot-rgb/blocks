import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { printPdf, clearPrint, openPrinted } from '../src/pdf/print.js';

// PH-228: printing goes through a hidden iframe of a blob URL; a blocked frame opens a new tab; URLs are revoked.
const made = [];
const revoked = [];
beforeEach(() => {
  made.length = 0; revoked.length = 0;
  URL.createObjectURL = vi.fn((b) => { made.push(b); return `blob:test/${made.length}`; });
  URL.revokeObjectURL = vi.fn((u) => revoked.push(u));
});
afterEach(() => { clearPrint(); vi.useRealTimers(); document.body.innerHTML = ''; });

/* A document whose iframes "load" as soon as they are added, with a print() of our choosing. */
function fakeDoc(print) {
  return {
    createElement: (tag) => {
      const el = document.createElement(tag);
      Object.defineProperty(el, 'contentWindow', { value: { focus() {}, print, addEventListener() {} } });
      return el;
    },
    body: { appendChild: (el) => { document.body.appendChild(el); setTimeout(() => el.onload?.(), 0); } },
  };
}

describe('printPdf', () => {
  it('prints from a hidden frame holding the PDF, and clears it up afterwards', async () => {
    const print = vi.fn();
    const how = await printPdf(new Uint8Array([37, 80, 68, 70]), { document: fakeDoc(print), keepMs: 20 });
    expect(how).toBe('printed');
    expect(print).toHaveBeenCalledTimes(1);
    expect(made[0].type).toBe('application/pdf');
    const frame = document.querySelector('iframe.mk-pdf-printframe');
    expect(frame.getAttribute('aria-hidden')).toBe('true');
    expect(frame.src).toBe('blob:test/1');
    expect(revoked).toEqual([]); // kept while the print dialog may be open
    await new Promise((r) => { setTimeout(r, 40); });
    expect(document.querySelector('iframe')).toBeNull();
    expect(revoked).toEqual(['blob:test/1']);
  });

  it('opens a new tab when the frame cannot print, or says it was blocked', async () => {
    const open = vi.fn(() => ({}));
    const how = await printPdf(new Uint8Array([1]), { document: fakeDoc(() => { throw new Error('blocked'); }), window: { open } });
    expect(how).toBe('tab');
    expect(open).toHaveBeenCalledWith('blob:test/1', '_blank');
    expect(document.querySelector('iframe')).toBeNull();
    const blocked = await printPdf(new Uint8Array([1]), { document: fakeDoc(() => { throw new Error('x'); }), window: { open: () => null } });
    expect(blocked).toBe('blocked');
    // A click can still open it, and the URL lives until the next print.
    const open2 = vi.fn(() => ({}));
    expect(openPrinted({ open: open2 })).toBe(true);
    expect(open2).toHaveBeenCalledWith('blob:test/2', '_blank');
    expect(revoked).not.toContain('blob:test/2');
  });

  it('a print still loading when cleared settles as cancelled', async () => {
    const doc = { createElement: (t) => document.createElement(t), body: { appendChild: (el) => document.body.appendChild(el) } };
    const p = printPdf(new Uint8Array([1]), { document: doc });
    clearPrint();
    expect(await p).toBe('cancelled');
    expect(revoked).toEqual(['blob:test/1']);
  });

  it('a new print removes the last one\'s frame and URL', async () => {
    await printPdf(new Uint8Array([1]), { document: fakeDoc(() => {}) });
    await printPdf(new Uint8Array([2]), { document: fakeDoc(() => {}) });
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    expect(revoked).toContain('blob:test/1');
  });
});
