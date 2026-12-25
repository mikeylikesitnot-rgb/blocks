/* The files pdf.js loads while it reads a PDF: image decoders (fax, JBIG2 and JPEG 2000 scans), character maps (Chinese,
   Japanese, Korean), the standard fonts and a colour profile. Without them those scans are blank and that text is missing.
   pdfAssets() is a Vite plugin that serves them from node_modules in dev and writes them into the build; pass the same
   folder to the workbench: <PdfWorkbench assetsUrl="/pdfjs/" />. They sit in a folder named after the pdf.js version, so
   a cached decoder never meets another version's worker. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const FOLDERS = ['cmaps', 'iccs', 'standard_fonts', 'wasm'];
const TYPES = { '.wasm': 'application/wasm', '.js': 'text/javascript' };

/** { 'cmaps/78-H.bcmap': '/abs/file', … } and the pdf.js version, from the pdfjs-dist this app has installed. */
export function pdfAssetFiles() {
  const pkg = createRequire(import.meta.url).resolve('pdfjs-dist/package.json');
  const dir = path.dirname(pkg);
  const files = {};
  for (const folder of FOLDERS) for (const name of fs.readdirSync(path.join(dir, folder))) files[`${folder}/${name}`] = path.join(dir, folder, name);
  return { version: JSON.parse(fs.readFileSync(pkg, 'utf8')).version, files };
}

/** Vite plugin. `folder`: where the files are served from, under the site's root. */
export function pdfAssets({ folder = 'pdfjs' } = {}) {
  const at = String(folder).replace(/^\/+|\/+$/g, '');
  return {
    name: 'mn-blocks-pdf-assets',
    configureServer(server) {
      const { version, files } = pdfAssetFiles();
      // Under the site's base, as in the build.
      server.middlewares.use(`${server.config.base.replace(/\/+$/, '')}/${at}/${version}`, (req, res, next) => {
        let name = '';
        try { name = decodeURIComponent((req.url || '').split('?')[0].replace(/^\//, '')); } catch { /* not a file of ours */ }
        if (!Object.hasOwn(files, name)) { next(); return; }
        res.setHeader('Content-Type', TYPES[path.extname(name)] || 'application/octet-stream');
        fs.createReadStream(files[name]).pipe(res);
      });
    },
    generateBundle() {
      const { version, files } = pdfAssetFiles();
      for (const [name, file] of Object.entries(files)) this.emitFile({ type: 'asset', fileName: `${at}/${version}/${name}`, source: fs.readFileSync(file) });
    },
  };
}
