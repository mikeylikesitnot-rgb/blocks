import { useState } from 'react';
import { Button } from '../src/index.js';
import { PdfWorkbench, SignDialog } from '../src/pdf/index.js';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

/* PDF tab: drop any PDF. Nothing leaves the browser. `fill` lets the workbench take this box's full height,
   the way an app gives it the whole page. Try Select → drag over some words → Redact (or Delete), then Download:
   the words are gone from the file, not just covered (PH-226). Work is kept in this browser (PH-227): reload and the
   document comes back; Close shows Recent files. The demo keeps its own database (storageKey "demo"). Read view scrolls
   through every page; ⌘+wheel or a pinch zooms at the cursor, the zoom menu has Fit page; Redo (⇧⌘Z) and Print (⌘P) are
   in the top bar (PH-228). Edit tab → Shapes draws rectangles, ovals, lines, arrows and callouts; the Comments
   icon in the left rail lists every mark by page (PH-229). Sign tab → Form adds text, checkbox, date and signature
   fields you can fill straight away; Detect fields proposes fields for blank lines and boxes (PH-230). Pages tab →
   Stamp adds page numbers, headers and footers, a watermark or Bates numbers, previewed on the pages (PH-231).
   Home → Combine (or Combine files… on the empty screen) merges several PDFs and photos in an order you set; Pages tab →
   Blank page, Duplicate, Replace, Crop (drag a box) and Resize (Letter/A4); right-click a thumbnail, or its ⋯ button,
   for the same tools (PH-232). Convert tab → Protect sets a password to open and no printing / copying / editing on
   download (AES-256); opening a protected PDF asks for its password; Remove protection takes it off (PH-233).
   Smart Tools tab (PH-234): the app passes `ai`; this demo's is a stand-in that never leaves the page (it counts
   words, answers with the first matching line, finds a VIN with a regex and pretends to match and update a car). Nitro look (PH-235/236): quick-access icons left
   of the file name, large and small ribbon tools, ⌃ minimises the ribbon, the status bar has first/last page, Single
   page / Continuous / Pages grid and a zoom slider; pick a shape for the Format tab, and on a 1100px+ window the
   Properties panel on the right; drag the side panel's edge to resize it. */
const wait = () => new Promise((r) => setTimeout(r, 400));
const demoCar = { id: 7, title: '2009 BMW 328i (demo)', url: null, values: { vin: '', year: 2009, make: 'BMW', model: '328i', mileage: 120000 } };
const demoAi = {
  label: 'the demo AI', target: 'AutoDealer',
  async summarise(text, meta) {
    await wait();
    const words = text.split(/\s+/).filter(Boolean).length;
    return `${meta.file}: ${meta.textPages} of ${meta.pages} pages have text, ${words} words.\nFirst line: ${text.split('\n')[1] || ''}`;
  },
  async ask(text, question) {
    await wait();
    const key = question.toLowerCase().split(/\W+/).find((w) => w.length > 3) || '';
    return text.split('\n').find((l) => key && l.toLowerCase().includes(key)) || 'The demo AI could not find that in the text.';
  },
  async extract(text) {
    await wait();
    const vin = /\b[A-HJ-NPR-Z0-9]{17}\b/.exec(text)?.[0] || null;
    const miles = /(\d{1,3}(?:,\d{3})+|\d{4,6})\s*(?:mi|miles)/i.exec(text)?.[1] || null;
    return { vin, mileage: miles ? Number(miles.replace(/,/g, '')) : null };
  },
  async match(values) {
    await wait();
    return { car: { ...demoCar, values: { ...demoCar.values, vin: values.vin } }, writable: ['mileage'], note: 'demo match' };
  },
  async send({ fields }) {
    await wait();
    const changed = Object.entries(fields).map(([key, to]) => ({ key, label: key === 'mileage' ? 'Mileage' : key, from: demoCar.values[key], to }));
    for (const c of changed) demoCar.values[c.key] = c.to;
    return { changed };
  },
};
// SignDialog alone, as a customer signing page would use it: no Remember, an agree box, Spanish words.
function CustomerSignDemo() {
  const [open, setOpen] = useState(false);
  const [es, setEs] = useState(false);
  const [sig, setSig] = useState(null);
  const labels = es ? {
    title: 'Su firma', howToSign: 'Cómo firmar', draw: 'Dibujar', type: 'Escribir', drawHere: 'Dibuje su firma aquí', clear: 'Borrar',
    nameLabel: 'Nombre completo', namePlaceholder: 'Su nombre', needDraw: 'Dibuje su firma en el cuadro.', needType: 'Escriba su nombre.',
    needAgree: 'Marque la casilla para aceptar.', loadingFonts: 'Cargando letra…', cancel: 'Cancelar', place: 'Adoptar y firmar',
  } : { place: 'Adopt and sign' };
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
      <Button onClick={() => { setEs(false); setOpen(true); }}>Customer signs (English)</Button>
      <Button variant="secondary" onClick={() => { setEs(true); setOpen(true); }}>Customer signs (Spanish)</Button>
      {sig && <span>Picked by {sig.method}{sig.name ? ` (${sig.name})` : ''}: <img src={sig.src} alt="" style={{ height: 32, verticalAlign: 'middle' }} /></span>}
      <SignDialog open={open} onClose={() => setOpen(false)} remember={false} modes={['draw', 'type']} defaultName="Maria Lopez"
        agree={es ? 'Acepto que esta es mi firma.' : 'I agree this is my signature.'} labels={labels}
        onPick={(s) => { setSig(s); setOpen(false); }} />
    </div>
  );
}

// Fields only (BLK-121): place signing fields for two signers on a made-up PDF and see the JSON.
const SIGNERS = [{ value: 'buyer', label: 'Buyer', color: '#1a56db' }, { value: 'dealer', label: 'Dealer', color: '#c4161c' }];
function FieldsOnlyDemo() {
  const [file, setFile] = useState(null);
  const [saved, setSaved] = useState(null);
  const start = async () => {
    const { PDFDocument } = await import('pdf-lib');
    const d = await PDFDocument.create();
    d.addPage([612, 792]); d.addPage([612, 792]);
    setFile(new File([await d.save()], 'Bill of sale.pdf', { type: 'application/pdf' }));
  };
  return (
    <div style={{ marginBottom: 12 }}>
      {!file && <Button variant="secondary" onClick={start}>Place signing fields (fields only)</Button>}
      {file && (
        <div style={{ height: 'min(70vh, 760px)' }}>
          <PdfWorkbench workerSrc={workerSrc} assetsUrl="/pdfjs/" fill file={file}
            fieldsOnly={{ signers: SIGNERS, fields: saved || [], onSave: (f) => { setSaved(f); setFile(null); }, onCancel: () => setFile(null) }} />
        </div>
      )}
      {saved && <pre style={{ maxHeight: 160, overflow: 'auto', fontSize: 12 }}>{JSON.stringify(saved, null, 1)}</pre>}
    </div>
  );
}

export function PdfDemo() {
  return (
    <>
      <CustomerSignDemo />
      <FieldsOnlyDemo />
      <div style={{ height: 'min(86vh, 980px)' }}>
        <PdfWorkbench workerSrc={workerSrc} assetsUrl="/pdfjs/" title="Deal paperwork" storageKey="demo" fill ai={demoAi} />
      </div>
    </>
  );
}
