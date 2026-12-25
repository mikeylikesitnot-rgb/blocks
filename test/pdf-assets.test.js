// @vitest-environment node
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build, createServer } from 'vite';
import { pdfAssetFiles, pdfAssets } from '../server/pdf-assets.js';

const { version, files } = pdfAssetFiles();

describe('pdfAssets', () => {
  it('has the scan decoders, the character maps and the fonts', () => {
    for (const name of ['wasm/jbig2.wasm', 'wasm/openjpeg.wasm', 'cmaps/90ms-RKSJ-H.bcmap', 'standard_fonts/FoxitDingbats.pfb']) expect(fs.existsSync(files[name]), name).toBe(true);
  });
  it.each(['/', '/app/'])('serves them in dev under base %s, and nothing else from the disk', async (base) => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-assets-')));
    const server = await createServer({ root, base, configFile: false, logLevel: 'silent', plugins: [pdfAssets()], server: { port: 0, host: '127.0.0.1' } });
    try {
      await server.listen();
      const at = `http://127.0.0.1:${server.httpServer.address().port}${base}pdfjs/${version}/`;
      const got = await fetch(`${at}wasm/jbig2.wasm`);
      expect(got.headers.get('content-type')).toBe('application/wasm');
      expect((await got.arrayBuffer()).byteLength).toBe(fs.statSync(files['wasm/jbig2.wasm']).size);
      for (const bad of ['wasm/..%2f..%2fpackage.json', '%2e%2e%2fpackage.json', 'constructor', '%zz']) expect(await (await fetch(at + bad)).text()).not.toContain('"pdfjs-dist"');
    } finally { await server.close(); fs.rmSync(root, { recursive: true, force: true }); }
  });
  it('writes them into the build, in a folder named after the pdf.js version', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-assets-')));
    try {
      fs.writeFileSync(path.join(root, 'index.html'), '<p>x</p>');
      await build({ root, configFile: false, logLevel: 'silent', plugins: [pdfAssets({ folder: '/lib/pdf/' })] });
      for (const name of Object.keys(files)) expect(fs.existsSync(path.join(root, 'dist/lib/pdf', version, name)), name).toBe(true);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
