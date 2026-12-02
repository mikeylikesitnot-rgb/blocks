/*
 * A browser-only stand-in for driveRouter, with the same method names as driveClient,
 * for the demo and the UI tests. Keeps the same rules that matter on screen: folders-first
 * listing, search across the tree, trash/restore, share links that expire or get revoked.
 */
const DAY = 24 * 60 * 60 * 1000;
const PREVIEW = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf']);
const err = (status, message) => Object.assign(new Error(message), { status });

export function fakeDriveClient({ now = () => new Date(), user = 'Ana Lopez', delay = 0 } = {}) {
  const db = { folders: [], files: [], shares: [], seq: 0, blobs: new Map(), texts: new Map(), versions: new Map() };
  const isDoc = (name) => /\.(md|markdown)$/i.test(name);
  const wait = () => (delay ? new Promise((r) => setTimeout(r, delay)) : Promise.resolve());
  const byId = () => new Map(db.folders.map((f) => [f.id, f]));
  const isLive = (f, m) => { let n = f; const seen = new Set(); while (n) { if (n.deletedAt || seen.has(n.id)) return false; seen.add(n.id); if (n.parentId == null) return true; n = m.get(n.parentId); } return false; };
  const fileLive = (f, m) => !f.deletedAt && (f.folderId == null || (m.get(f.folderId) && isLive(m.get(f.folderId), m)));
  const chain = (f, m) => { const out = []; let n = f; while (n) { out.unshift({ id: n.id, name: n.name }); n = n.parentId == null ? null : m.get(n.parentId); } return out; };
  const pathOf = (pid, m) => ['My Drive', ...(pid == null ? [] : chain(m.get(pid), m).map((c) => c.name))].join(' / ');
  const fmtFolder = (f, m) => ({ ...f, path: pathOf(f.parentId, m) });
  const fmtFile = (f, m) => ({ ...f, previewable: PREVIEW.has(f.mimeType), doc: isDoc(f.name), path: pathOf(f.folderId, m) });
  const stamp = () => now().toISOString();
  const expired = (s) => s.expiresAt && new Date(s.expiresAt) <= now();

  const client = {
    db,
    async list({ folderId = null, search = '' } = {}) {
      await wait();
      const m = byId();
      if (folderId != null && !(m.get(folderId) && isLive(m.get(folderId), m))) throw err(404, 'Folder not found');
      const q = search.trim().toLowerCase();
      const folders = db.folders.filter((f) => isLive(f, m) && (q ? f.name.toLowerCase().includes(q) : f.parentId === folderId));
      const live = db.files.filter((f) => fileLive(f, m));
      const files = live.filter((f) => (q ? f.name.toLowerCase().includes(q) : f.folderId === folderId));
      return {
        folderId, searching: !!q, rootName: 'My Drive',
        breadcrumb: folderId == null ? [] : chain(m.get(folderId), m),
        folders: folders.map((f) => fmtFolder(f, m)), files: files.map((f) => fmtFile(f, m)),
        usage: { fileCount: live.length, totalBytes: live.reduce((s, f) => s + f.size, 0), maxUploadBytes: 50_000_000 },
        trashCount: db.folders.filter((f) => f.deletedAt).length + db.files.filter((f) => f.deletedAt).length,
      };
    },
    async folders() {
      const m = byId();
      return db.folders.filter((f) => isLive(f, m)).map((f) => ({ id: f.id, name: f.name, parentId: f.parentId, depth: chain(f, m).length - 1, path: chain(f, m).map((c) => c.name).join(' / ') }))
        .sort((a, b) => a.path.localeCompare(b.path));
    },
    async createFolder(name, parentId = null) {
      if (!String(name).trim()) throw err(400, 'Name is required');
      const f = { id: ++db.seq, name: name.trim(), parentId, createdBy: user, deletedAt: null, createdAt: stamp() };
      db.folders.push(f);
      return fmtFolder(f, byId());
    },
    async updateFolder(id, patch) { const f = db.folders.find((x) => x.id === id); Object.assign(f, patch); return fmtFolder(f, byId()); },
    async deleteFolder(id) { db.folders.find((x) => x.id === id).deletedAt = stamp(); return { success: true }; },
    async updateFile(id, patch) { const f = db.files.find((x) => x.id === id); Object.assign(f, patch); return fmtFile(f, byId()); },
    async deleteFile(id) { db.files.find((x) => x.id === id).deletedAt = stamp(); return { success: true }; },
    async trash() {
      const m = byId();
      return { folders: db.folders.filter((f) => f.deletedAt).map((f) => fmtFolder(f, m)), files: db.files.filter((f) => f.deletedAt).map((f) => fmtFile(f, m)), retentionDays: 30 };
    },
    async restore(type, id) {
      const list = type === 'folder' ? db.folders : db.files;
      const row = list.find((x) => x.id === id);
      const key = type === 'folder' ? 'parentId' : 'folderId';
      const m = byId();
      const parent = row[key] == null ? null : m.get(row[key]);
      const movedToRoot = row[key] != null && !(parent && isLive(parent, m));
      row.deletedAt = null;
      if (movedToRoot) row[key] = null;
      return { success: true, movedToRoot };
    },
    async purge(type, id) {
      if (type === 'file') db.files = db.files.filter((f) => f.id !== id);
      else db.folders = db.folders.filter((f) => f.id !== id);
      db.shares = db.shares.filter((s) => !(s.type === type && s.itemId === id));
      return { success: true };
    },
    async shares(type, id) { return db.shares.filter((s) => s.type === type && s.itemId === id && !expired(s)); },
    async share(type, id, expiresInDays = null) {
      const s = { id: ++db.seq, token: `demo${Math.random().toString(36).slice(2, 14)}${db.seq}xxxxxxxx`, type, itemId: id, createdBy: user, createdAt: stamp(), expiresAt: expiresInDays ? new Date(now().getTime() + expiresInDays * DAY).toISOString() : null };
      db.shares.push(s);
      return s;
    },
    async revoke(id) { db.shares = db.shares.filter((s) => s.id !== id); return { success: true }; },
    async openShare(token) {
      await wait();
      const s = db.shares.find((x) => x.token === token);
      if (!s) throw err(404, 'This link was removed or never existed');
      if (expired(s)) throw err(410, `This link expired on ${new Date(s.expiresAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`);
      const m = byId();
      const row = s.type === 'folder' ? m.get(s.itemId) : db.files.find((f) => f.id === s.itemId);
      if (!row || (s.type === 'folder' ? !isLive(row, m) : !fileLive(row, m))) throw err(410, `This ${s.type} was moved to the trash or deleted`);
      const folderId = s.type === 'folder' ? row.id : row.folderId;
      return { share: s, type: s.type, item: s.type === 'folder' ? fmtFolder(row, m) : fmtFile(row, m), folderId, breadcrumb: folderId == null ? [] : chain(m.get(folderId), m) };
    },
    downloadUrl: (id) => db.blobs.get(id) || `data:text/plain,${encodeURIComponent('Demo file')}`,
    previewUrl: (id) => db.blobs.get(id) || '',
    async readText(id) {
      await wait();
      const m = byId();
      const f = db.files.find((x) => x.id === id);
      if (!f || !fileLive(f, m)) throw err(404, 'File not found');
      if (!isDoc(f.name)) throw err(415, 'Only .md files open as docs');
      return { file: fmtFile(f, m), text: db.texts.get(id) ?? '', version: String(db.versions.get(id) ?? 1) };
    },
    async saveText(id, text, version) {
      await wait();
      const m = byId();
      const f = db.files.find((x) => x.id === id);
      if (!f || !fileLive(f, m)) throw err(404, 'File not found');
      const current = db.versions.get(id) ?? 1;
      if (version != null && String(version) !== String(current)) throw err(409, 'This doc was changed somewhere else. Reload to see the latest.');
      db.texts.set(id, text);
      db.versions.set(id, current + 1);
      f.size = new TextEncoder().encode(text).length;
      return { file: fmtFile(f, m), version: String(current + 1) };
    },
    async createDoc(name, text = '', folderId = null) {
      const f = await this.upload(new File([text], name, { type: 'text/markdown' }), folderId, { name });
      db.texts.set(f.id, text);
      return f;
    },
    async upload(file, folderId = null, { onProgress, name } = {}) {
      for (const p of [30, 70, 100]) { await wait(); onProgress?.(p); }
      const f = { id: ++db.seq, folderId, name: name || file.name, storedName: `x${db.seq}`, mimeType: file.type || 'application/octet-stream', size: file.size, uploadedBy: user, deletedAt: null, createdAt: stamp() };
      db.files.push(f);
      if (typeof URL !== 'undefined' && URL.createObjectURL && typeof Blob !== 'undefined' && file instanceof Blob) {
        try { db.blobs.set(f.id, URL.createObjectURL(file)); } catch { /* jsdom */ }
      }
      return fmtFile(f, byId());
    },
    /** Seed rows directly (demo and tests). */
    addFile(row) { const f = { id: ++db.seq, folderId: null, uploadedBy: user, deletedAt: null, createdAt: stamp(), storedName: `x${db.seq}`, ...row }; db.files.push(f); return f; },
    addFolder(row) { const f = { id: ++db.seq, parentId: null, createdBy: user, deletedAt: null, createdAt: stamp(), ...row }; db.folders.push(f); return f; },
  };
  return client;
}

/** A small believable drive: two folders, a nested one, a few files. Returns their ids. */
export function seedDrive(client) {
  const titles = client.addFolder({ name: 'Titles', createdBy: 'Omar Diaz' });
  const contracts = client.addFolder({ name: 'Contracts' });
  const y2026 = client.addFolder({ name: '2026', parentId: contracts.id });
  const scan = client.addFile({ name: '2019 Tacoma title.pdf', folderId: titles.id, mimeType: 'application/pdf', size: 412_331, uploadedBy: 'Omar Diaz' });
  const deal = client.addFile({ name: 'Garcia buyer order.pdf', folderId: y2026.id, mimeType: 'application/pdf', size: 188_204 });
  const sheet = client.addFile({ name: 'November floor plan.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 52_118 });
  const ins = client.addFile({ name: 'Insurance card.jpg', mimeType: 'image/jpeg', size: 1_204_993 });
  return { titles: titles.id, contracts: contracts.id, y2026: y2026.id, scan: scan.id, deal: deal.id, sheet: sheet.id, ins: ins.id };
}

/** One Markdown doc in the root (demo and doc tests). Returns its id. */
export function seedDoc(client, folderId = null) {
  const notesText = '# Vendor call: Copart Dallas\n\nTue Dec 1 · with Dana (account rep)\n\n## Takeaways\n\n- Buyer fee drops to **$395** once we pass 20 units a month.\n- Title delays: ask for the *expedited* option at checkout.\n\n## To do\n\n- [x] Send W-9\n- [ ] Set up second buyer login\n- [ ] Compare fees with Manheim before Friday\n';
  const notes = client.addFile({ name: 'Vendor call notes.md', mimeType: 'text/markdown', size: notesText.length });
  client.db.texts.set(notes.id, notesText);
  if (folderId != null) notes.folderId = folderId;
  return notes.id;
}
