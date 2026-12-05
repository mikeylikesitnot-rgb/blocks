/*
 * The page -> Chrome extension channel for Facebook jobs (promoted from AutoDealer's
 * projectHubExtension.js and Project Hub's hub-extension.ts, the same code twice). The page asks the
 * extension with chrome.runtime.sendMessage, which Chrome allows when the extension's manifest lists
 * the site under externally_connectable. The extension does the Facebook part in this Chrome, with
 * this Chrome's Facebook login, and never publishes or deletes.
 *
 *   const ext = fbExtension({ id: 'ldgah…', name: 'Project Hub extension', minVersion: '0.18.0' });
 *   await ext.version();            // throws the install/update message
 *   await ext.send({ type: 'fbstats' }, 5 * 60_000);
 */

/** The Project Hub extension's pinned id (the `key` in its manifest). */
export const PROJECT_HUB_EXTENSION_ID = 'ldgahdgdlcdbiianbgfmakbpdkhholjm';
/** 0.18.0 takes photos as data: URLs and lets the hosted sites ask. */
export const FB_EXTENSION_MIN = '0.18.0';
/** 0.19.0 reads one listing's own page (details after a sync). */
export const FB_DETAILS_MIN = '0.19.0';
/** The extension's own cap on photos sent in one message. */
export const MAX_SENT_PHOTO_BYTES = 30 * 1024 * 1024;

export const olderThan = (a, b) => {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0);
  return false;
};

const toBase64 = (bytes) => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

/**
 * Photos downloaded by the page (which carries the sign-in cookie) and handed over as data: URLs, so
 * the extension never needs its own access to the site. One that can't be read, or that would take the
 * total past `cap`, is left out; the job's report counts the missing ones.
 */
export async function photoData(urls, { fetch: get = (u, i) => fetch(u, i), cap = MAX_SENT_PHOTO_BYTES } = {}) {
  const out = [];
  let total = 0;
  for (const url of urls) {
    try {
      const res = await get(url, { credentials: 'include' });
      if (!res.ok) continue;
      const type = (res.headers.get('content-type') ?? '').split(';')[0].trim();
      if (!/^image\/(jpeg|png|webp)$/.test(type)) continue;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (total + bytes.length > cap) continue;
      total += bytes.length;
      out.push(`data:${type};base64,${toBase64(bytes)}`);
    } catch { /* left out: the fill report names the missing count */ }
  }
  return out;
}

/**
 * One extension. `name` is how messages name it; `win` is injectable for tests. `version()` resolves
 * with { version, account } where account is { id, name } of the Facebook login the extension sees
 * (when it can tell; older builds can't, and account is null).
 */
export function fbExtension({ id = PROJECT_HUB_EXTENSION_ID, name = 'Project Hub extension', minVersion = FB_EXTENSION_MIN, win } = {}) {
  const installMessage = (min = minVersion) => `Install or update the ${name} (${min}+) in this Chrome to use Facebook from here.`;
  const last = { version: null, account: null };

  function send(message, ms = 10_000) {
    return new Promise((resolve, reject) => {
      const w = win ?? (typeof window !== 'undefined' ? window : {});
      const runtime = w.chrome?.runtime;
      if (!runtime?.sendMessage) return reject(new Error(installMessage()));
      let settled = false;
      const timer = setTimeout(() => { settled = true; reject(new Error(`The ${name} didn't answer. Check the Facebook tab, or try again.`)); }, ms);
      try {
        runtime.sendMessage(id, message, (reply) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const lost = runtime.lastError; // reading it tells Chrome the failure was handled
          if (reply && !lost) resolve(reply);
          else if (message?.type === 'ping') reject(new Error(installMessage()));
          else reject(new Error(`Lost touch with the ${name}${lost?.message ? ` (${lost.message})` : ''}. Check the Facebook tab.`));
        });
      } catch {
        settled = true;
        clearTimeout(timer);
        reject(new Error(installMessage()));
      }
    });
  }

  async function version(min = minVersion) {
    const reply = await send({ type: 'ping' }, 3_000).catch(() => null);
    const v = reply?.ok ? String(reply.data?.version || '') : '';
    const acct = reply?.ok && reply.data?.account?.id ? { id: String(reply.data.account.id), name: reply.data.account.name ? String(reply.data.account.name) : null } : null;
    last.version = v || null;
    last.account = acct;
    if (!v || olderThan(v, min)) throw new Error(installMessage(min));
    return { version: v, account: acct };
  }

  return { id, name, minVersion, installMessage, send, version, last };
}
