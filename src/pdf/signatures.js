/* Signatures kept on this browser, only when the person ticks Remember.
   localStorage may be missing or full: every call fails quietly. */
const KEY = 'mk-pdf-signatures';

export function listSignatures() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list.filter((s) => s && typeof s.src === 'string' && s.src.startsWith('data:image/png')) : [];
  } catch {
    return [];
  }
}

export function saveSignature(sig) {
  const list = listSignatures();
  const entry = { id: `sig${Date.now().toString(36)}`, kind: sig.kind, src: sig.src, w: sig.w, h: sig.h };
  try { localStorage.setItem(KEY, JSON.stringify([entry, ...list].slice(0, 6))); } catch { /* storage full or blocked */ }
  return entry;
}

export function removeSignature(id) {
  try { localStorage.setItem(KEY, JSON.stringify(listSignatures().filter((s) => s.id !== id))); } catch { /* ignore */ }
}
