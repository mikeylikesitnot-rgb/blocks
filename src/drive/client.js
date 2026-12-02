/*
 * Talks to driveRouter (@mn/blocks/server/drive). <Drive> takes any object with these
 * methods, so a test or the demo can pass a fake.
 *   const client = driveClient('/api/drive');
 * A failed call throws an Error with .status (410 = gone/expired, 413 = too large...).
 */
export function driveClient(apiBase = '/api/drive', { fetch: fetchFn, headers = {}, XMLHttpRequest: Xhr } = {}) {
  const base = String(apiBase).replace(/\/$/, '');
  const call = async (method, path, body) => {
    const f = fetchFn || globalThis.fetch;
    const res = await f(`${base}${path}`, {
      method,
      credentials: 'include',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty body */ }
    if (!res.ok) {
      const err = new Error(data?.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  };
  const qs = (o) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(o)) if (v != null && v !== '') p.set(k, String(v));
    const s = p.toString();
    return s ? `?${s}` : '';
  };
  return {
    list: ({ folderId = null, search = '' } = {}) => call('GET', `/${qs({ folderId, search })}`),
    folders: () => call('GET', '/folders'),
    createFolder: (name, parentId = null) => call('POST', '/folders', { name, parentId }),
    updateFolder: (id, patch) => call('PUT', `/folders/${id}`, patch),
    deleteFolder: (id) => call('DELETE', `/folders/${id}`),
    updateFile: (id, patch) => call('PUT', `/files/${id}`, patch),
    deleteFile: (id) => call('DELETE', `/files/${id}`),
    trash: () => call('GET', '/trash'),
    restore: (type, id) => call('POST', `/trash/${type}/${id}/restore`),
    purge: (type, id) => call('DELETE', `/trash/${type}/${id}`),
    shares: (type, id) => call('GET', `/shares${qs({ type, id })}`),
    share: (type, id, expiresInDays = null) => call('POST', '/shares', { type, id, expiresInDays }),
    revoke: (shareId) => call('DELETE', `/shares/${shareId}`),
    openShare: (token) => call('GET', `/shares/open/${encodeURIComponent(token)}`),
    downloadUrl: (id) => `${base}/files/${id}/download`,
    previewUrl: (id) => `${base}/files/${id}/preview`,
    /** A .md doc as text: {file, text, version}. */
    readText: (id) => call('GET', `/files/${id}/text`),
    /** Save a doc. version = the one readText/saveText returned; a stale one fails with .status 409. */
    async saveText(id, text, version) {
      // Raw text, not JSON: an app-wide express.json() limit must not cap a doc.
      const f = fetchFn || globalThis.fetch;
      const res = await f(`${base}/files/${id}/text`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'text/markdown; charset=utf-8', ...(version != null ? { 'X-Doc-Version': String(version) } : {}), ...headers },
        body: text,
      });
      let data = null;
      try { data = await res.json(); } catch { /* empty body */ }
      if (!res.ok) throw Object.assign(new Error(data?.error || `Save failed (${res.status})`), { status: res.status });
      return data;
    },
    /** New .md doc in a folder (an upload of the text). Resolves to the new file. */
    createDoc(name, text = '', folderId = null) {
      const blob = new Blob([text], { type: 'text/markdown' });
      return this.upload(blob, folderId, { name });
    },
    /** Raw-body upload with progress (0-100). Resolves to the new file. */
    upload(file, folderId = null, { onProgress, name } = {}) {
      return new Promise((resolve, reject) => {
        const X = Xhr || globalThis.XMLHttpRequest;
        const xhr = new X();
        xhr.open('POST', `${base}/files${qs({ folderId, name: name || file.name })}`);
        xhr.withCredentials = true;
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');
        xhr.setRequestHeader('X-File-Type', file.type || 'application/octet-stream');
        for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
        if (onProgress && xhr.upload) {
          xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
        }
        xhr.onload = () => {
          let data = null;
          try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
          if (xhr.status >= 200 && xhr.status < 300) return resolve(data);
          const err = new Error(data?.error || (xhr.status === 413 ? 'That file is too large' : `Upload failed (${xhr.status})`));
          err.status = xhr.status;
          reject(err);
        };
        xhr.onerror = () => reject(Object.assign(new Error('Upload failed: check your connection'), { status: 0 }));
        xhr.send(file);
      });
    },
  };
}
