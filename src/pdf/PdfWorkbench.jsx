import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../Button.jsx';
import { Banner } from '../States.jsx';
import { FileDrop, formatBytes } from '../Attachments.jsx';
import { Modal, useConfirm, useToast } from '../Overlay.jsx';
import { Textarea } from '../Inputs.jsx';
import { MenuButton } from '../MenuButton.jsx';
import { cx } from '../cx.js';
import {
  baseName, clampZoom, insertPages, keptZoom, keysPast, movePage, nextZoom, pagesFor, pushHistory, redoStep, removePages, rotatePages,
  scrollWindow, selectedInOrder, undoStep, ZOOM_BASE,
} from './model.js';
import { blankPdf, buildPdf, formFieldCount, splitPdf, zipFiles } from './ops.js';
import {
  formFieldNames, imageToPdfBytes, isScanned, jpegCodec, openPdf, pageAsJpeg, pageAsPng, pageFields, pageGeometry, pageImages, pageRules,
  pageTextLines, pageWithout, samplePage, saveFile,
} from './render.js';
import {
  cleanPage, cropFromFrac, duplicatePages, fitFor, fracOfRect, keptRect, outSize, pageFrame, paperSize, replacePagesWith, setOnPages, turnOf,
} from './pagetools.js';
import { BlankPageDialog, CombineDialog, ReplaceDialog, ResizeDialog } from './PageDialogs.jsx';
import { CropLayer } from './CropLayer.jsx';
import { cutLines, isRemoval, pageList, permanentNote, removalCounts } from './redact.js';
import { readPage, stopOcr } from './ocr.js';
import { clearPrint, openPrinted, printPdf } from './print.js';
import { toDocx, toText, toXlsx } from './export.js';
import { OcrBanner } from './OcrBanner.jsx';
import { addMark, boxFrom, editMark, markCount, markIdsPast, newMarkId, removeMark, removeMarks, shortDate, updateMark, uprightSize } from './marks.js';
import { FIELD_VALUES, detectFields, exportFields, fieldCount, fieldMark, fieldNames, importFields, sameSpot, suggestName } from './fields.js';
import { docState, highestId, newWorkId, pdfStore, recentRow, viewState } from './keep.js';
import { RecentFiles } from './RecentFiles.jsx';
import { lineBox } from './TextLines.jsx';
import { FindReplace } from './FindReplace.jsx';
import { PageCanvas } from './PageCanvas.jsx';
import { CompressDialog, DownloadDialog, ExportDialog, PrintDialog, SplitDialog } from './Dialogs.jsx';
import { EditLayer } from './EditLayer.jsx';
import { MarkTools } from './MarkTools.jsx';
import { SignDialog } from './SignDialog.jsx';
import { Ribbon } from './Ribbon.jsx';
import { PasswordPrompt, ProtectDialog, UnprotectDialog } from './ProtectDialog.jsx';
import { decryptPdf, encryptPdf, newProtection, randomPassword, readProtection, unlock } from './crypt.js';
import { StatusBar } from './StatusBar.jsx';
import { BookmarksPanel, SearchPanel } from './SidePanels.jsx';
import { CommentsPanel } from './CommentsPanel.jsx';
import { StampDialog } from './StampDialog.jsx';
import { SmartTools } from './SmartTools.jsx';
import { formatSections, markName } from './FormatControls.jsx';
import { PropsPanel } from './PropsPanel.jsx';
import { readPref, writePref } from '../prefs.js';
import { docText, ocrTurnedLines, pageTextFor } from './smart.js';
import { StampLayer } from './StampLayer.jsx';
import { cleanStamp, stampIdsPast, stampPlan, newStampId } from './stamps.js';
import { withCreated } from './comments.js';
import { drawableMark, lineBounds } from './shapes.js';
import {
  LockIcon, BookmarkIcon, CloseIcon, CommentsIcon, DeleteIcon, DownloadIcon, ExtractIcon, OpenIcon, PagesIcon, PdfFileIcon, AddIcon, PrintIcon, RedoIcon, RotateLeftIcon,
  RotateRightIcon, SearchIcon, UndoIcon, BlankPageIcon, CombineIcon, CropIcon, DuplicateIcon, LeftIcon, MoreIcon, ReplaceIcon, ResizeIcon, RightIcon,
} from './icons.jsx';
import './pdf.css';

const ACCEPT = ['application/pdf', '.pdf', 'image/jpeg', 'image/png', '.jpg', '.jpeg', '.png'];
const isPhoto = (f) => /^image\/(jpeg|png)$/.test(f.type) || /\.(jpe?g|png)$/i.test(f.name || '');
const PANELS = [
  { value: 'pages', label: 'Pages', icon: PagesIcon },
  { value: 'search', label: 'Search', icon: SearchIcon },
  { value: 'bookmarks', label: 'Bookmarks', icon: BookmarkIcon },
  { value: 'comments', label: 'Comments', icon: CommentsIcon },
];
// Phones get the side panel as a drawer over the page, closed until asked for.
const narrow = () => typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 640px)').matches;
const PAGE_GAP = 16; // px between pages in the Read view's continuous scroll
// PH-235/236: saved on this device. The Read view's layout, whether the Properties panel is open, side panel widths.
const LAYOUT_PREF = 'mk-pdf-layout';
const PROPS_PREF = 'mk-pdf-props';
const PANEL_PREF = 'mk-pdf-panels';
const PANEL_MIN = 160;
const PANEL_MAX = 480;
const panelDefault = (p) => (p === 'search' || p === 'bookmarks' ? 260 : 196);
const clampPanel = (w) => Math.max(PANEL_MIN, Math.min(PANEL_MAX, Math.round(w)));
// The Properties panel shows only when the workbench itself is wide (the window before it is measured); narrower
// ones use the ribbon's Format tab.
const WIDE = '(min-width: 1100px)';
const wideNow = () => typeof window !== 'undefined' && !!window.matchMedia?.(WIDE).matches;
const LETTER = { view: [0, 0, 612, 792], rotate: 0 }; // a page whose geometry isn't read yet
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const MIME = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', txt: 'text/plain;charset=utf-8', png: 'application/zip' };
let nextSrc = 1;
/** The kept download protection (PH-233), checked: a file's own needs that file's lock (its password was given again). */
function keptProtect(p, lockMap) {
  if (!p || typeof p !== 'object') return null;
  if (p.kind === 'file') return lockMap.has(p.src) ? { kind: 'file', src: p.src } : null;
  if (p.kind !== 'new') return null;
  const r = p.restrictions || {};
  return { kind: 'new', open: !!p.open, restrictions: { print: !!r.print, copy: !!r.copy, edit: !!r.edit } };
}

/* Read a PDF and organise its pages, all in the browser: merge, reorder, rotate,
   delete, extract, split and compress; fill its form, mark it up and sign it. Needs pdfjs-dist, pdf-lib and fflate
   (optional peers) and an OverlayProvider above it. Laid out like a desktop PDF editor: top bar, ribbon,
   options strip, side panel (Pages / Search / Bookmarks), the page, and a status bar. `fill` makes it take
   its container's full height (give the container a height) instead of a fixed-height work area.
   Work is kept in this browser (PH-227): `store` is where (default IndexedDB, database `mn-blocks-pdf`, or
   `mn-blocks-pdf:<storageKey>`; any object with the keep.js store methods, e.g. memoryPdfStore()); `store={false}`
   keeps nothing, so a reload clears the page as before. `assetsUrl` is the folder with pdf.js's decoders and fonts
   (pdfAssets() in @mn/blocks/server/pdf-assets fills it); without it many scans are blank. */
export function PdfWorkbench({
  workerSrc, assetsUrl, ocr, maxSize = 200e6, maxPages = 500, warnSize = 100e6, title, fill = false, className = '',
  store, storageKey, ai, file = null, fieldsOnly = null,
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [files, setFiles] = useState([]); // [{ id, name, size }]
  const [pages, setPages] = useState([]);
  const [history, setHistory] = useState([]);
  const [future, setFuture] = useState([]); // Redo (PH-228): page lists Undo stepped back from
  // PH-231: stamps are document-level settings (numbers are worked out when the PDF is written). Undo and Redo steps
  // are { pages, stamps } snapshots, so applying, editing or removing a stamp is one step like any page change.
  const [stamps, setStamps] = useState([]);
  const stampsRef = useRef(stamps);
  stampsRef.current = stamps;
  const [stampKind, setStampKind] = useState(null); // the Stamp dialog is open on this kind
  const [stampDraft, setStampDraft] = useState(null); // the stamp being set up, previewed on the pages
  const [selected, setSelected] = useState([]);
  const [current, setCurrent] = useState(0);
  const [view, setView] = useState('read');
  const [error, setError] = useState('');
  const [opening, setOpening] = useState(false);
  const [dialog, setDialog] = useState(null); // 'split' | 'compress' | 'print' | 'download' | PH-232: 'combine' | 'blank' | 'resize' | 'replace'
  const [target, setTarget] = useState({ i: 0, keys: [] }); // PH-232: the page and picked pages a page dialog acts on
  const [cropDraft, setCropDraft] = useState(null); // PH-232 Crop tool: { key, frac } the box being set up
  const [scanCount, setScanCount] = useState(null); // null = still checking
  const scanCache = useRef(new Map()); // `${src}:${index}` -> scanned?
  const root = useRef(null);
  const bytes = useRef(new Map()); // src id -> Uint8Array
  const docs = useRef(new Map()); // src id -> pdf.js document
  const [docsVersion, setDocsVersion] = useState(0);
  const openInput = useRef(null);
  const addInput = useRef(null);
  const anchor = useRef(null);
  const viewBox = useRef(null);
  const [availWidth, setAvailWidth] = useState(640); // room for the page at Fit width
  const [zoom, setZoom] = useState('fit'); // 'fit' or a percent of an 8.5in page
  const [panel, setPanel] = useState(() => (narrow() ? null : 'pages'));
  // Story 2: markup, forms and signing (Read view only).
  const [tool, setTool] = useState('select');
  const [opts, setOpts] = useState({ hlColor: '#ffd60a', inkColor: '#0b2a6b', textColor: '#0b2a6b', textSize: 12, stamp: 'PAID',
    shapeColor: '#c4161c', shapeWidth: 2, shapeFill: null, shapeFillOpacity: 1 });
  const [markSel, setMarkSel] = useState(null);
  const [layout, setLayoutState] = useState(() => (readPref(LAYOUT_PREF)?.layout === 'single' ? 'single' : 'continuous'));
  const [propsOpen, setPropsOpen] = useState(() => readPref(PROPS_PREF)?.open !== false);
  const [panelW, setPanelW] = useState(() => readPref(PANEL_PREF) || {});
  const [isWide, setWide] = useState(wideNow);
  const hasPages = pages.length > 0;
  useEffect(() => {
    const el = root.current;
    if (el && typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(([e]) => setWide(e.contentRect.width >= 1100));
      ro.observe(el);
      return () => ro.disconnect();
    }
    const mq = typeof window !== 'undefined' ? window.matchMedia?.(WIDE) : null;
    if (!mq?.addEventListener) return undefined;
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [hasPages]);
  const [placing, setPlacing] = useState(null); // { src, w, h, kind } waiting for a click
  const [signKind, setSignKind] = useState(null); // 'signature' | 'initials' while the dialog is open
  const [noteEdit, setNoteEdit] = useState(null); // { key, id, text, isNew }
  const [formValues, setFormValues] = useState({}); // src -> { fieldName: value }
  const [lockForms, setLockForms] = useState(false);
  // Story 3: edit text. Lines and colour samplers are read once per source page.
  const [lineCounts, setLineCounts] = useState({}); // page key -> lines found (Edit text strip)
  // Story 4: reading scans (OCR) and exports.
  const ocrRef = useRef(new Map()); // `${src}:${index}` -> { words, lines, view, rotate, conf }
  const [ocrVersion, setOcrVersion] = useState(0);
  const [reading, setReading] = useState(null); // { done, total } while reading
  const readRun = useRef(0); // each read gets a number; Cancel or a newer read retires the old one
  const cancelRead = useRef(null); // rejects the read in progress (tesseract leaves a terminated job pending)
  const [announce, setAnnounce] = useState(''); // one live region for screen readers
  const [scanKeys, setScanKeys] = useState(null); // Set of `${src}:${index}` pages with no text
  const [exportKind, setExportKind] = useState(null);
  const [smartMode, setSmartMode] = useState(null); // PH-234: the Smart Tools drawer is open on this tool
  const [findOpen, setFindOpen] = useState(false);
  const lineCache = useRef(new Map()); // `${src}:${index}` -> Promise<{ lines, view }>
  const imageCache = useRef(new Map()); // `${src}:${index}` -> Promise<image placements> (Select tool)
  // PH-230: form fields I make. Their values are form values under FIELD_VALUES; names stay unique next to the file's own.
  const ruleCache = useRef(new Map()); // `${src}:${index}` -> Promise<{ hlines, rects }> (Detect fields)
  const [formNames, setFormNames] = useState({}); // src id -> the file's own field names
  const [suggest, setSuggest] = useState(null); // { key, rot, items } suggested fields on one page
  const signTarget = useRef(null); // { key, mark } while signing into a signature field
  // PH-227: keep work in this browser. Failures only show a banner; the page keeps working.
  // Fields only (BLK-121) keeps nothing: the app holds the layout.
  const keepStore = useMemo(() => (store === false || fieldsOnly ? null : store || pdfStore(storageKey)), [store, storageKey, fieldsOnly]);
  const [keepError, setKeepError] = useState(false);
  const [recent, setRecent] = useState([]);
  const workId = useRef(null); // the kept document now open
  const openedAt = useRef(0);
  const touched = useRef(false); // the person opened something, so the restore on mount stands down
  const pending = useRef({}); // debounced writes waiting to run: { doc, view }
  const bytesDone = useRef(new Map()); // work id -> Promise<boolean>: its files' bytes are stored
  const bytesFailed = useRef(new Set()); // work ids whose bytes couldn't be stored: nothing more is written for them
  const persisted = useRef(false);
  const keeping = !!keepStore && !keepError;
  /** Run a storage step; a failure (full, blocked, no IndexedDB) sets the banner instead of throwing. A later success
      clears it, unless the open document's files never made it into storage. */
  const keep = (fn) => (keepStore
    ? Promise.resolve().then(fn).then((v) => { setKeepError(bytesFailed.current.has(workId.current)); return v; }, () => { setKeepError(true); })
    : Promise.resolve());
  /** Run the waiting writes now (leaving a document, hiding the tab, unmounting). */
  const flushSaves = () => Promise.all(Object.values(pending.current).map((w) => w()));
  /** Store a document's original bytes; its state is only written once they are in. */
  const saveBytesFor = (id, map) => {
    const prev = bytesDone.current.get(id) || Promise.resolve(true);
    const done = prev.then(async (ok) => {
      if (!ok || !keepStore) return false;
      try {
        for (const [src, b] of map) await keepStore.saveBytes(id, src, b);
        // Ask the browser not to clear kept files under storage pressure (it may say no; nothing else changes).
        if (!persisted.current) { persisted.current = true; navigator.storage?.persist?.().catch(() => {}); }
        return true;
      } catch {
        bytesFailed.current.add(id);
        setKeepError(true);
        return false;
      }
    });
    bytesDone.current.set(id, done);
    return done;
  };

  // Close every pdf.js document when the workbench goes away (its last change is written first).
  useEffect(() => () => { flushSaves(); for (const d of docs.current.values()) d.destroy(); stopOcr(); clearPrint(); }, []);

  // `file` (BLK-121): open this File when it is given (once per File), instead of waiting for Open.
  const openedFile = useRef(null);
  const pendingFields = useRef(null);
  useEffect(() => {
    if (!file || openedFile.current === file) return;
    openedFile.current = file;
    touched.current = true;
    pendingFields.current = fieldsOnly?.fields?.length ? importFields(fieldsOnly.fields) : null;
    openFiles([file]);
  }, [file]); // openFiles is a fresh function each render; the File is what matters
  // Fields only: the layout the app passed goes onto the pages once they are read.
  useEffect(() => {
    const byPage = pendingFields.current;
    if (!byPage || !pages.length) return;
    pendingFields.current = null;
    setPages((ps) => ps.map((p, i) => { const add = byPage[Number.isInteger(p.index) ? p.index : i]; return add ? { ...p, marks: [...(p.marks || []), ...add] } : p; }));
  }, [pages.length]);
  const signers = fieldsOnly?.signers?.length ? fieldsOnly.signers : null;
  const [signer, setSigner] = useState(() => signers?.[0]?.value ?? null);

  // Room in the page view (less its padding), so Fit width and Fit page fill it.
  const [availHeight, setAvailHeight] = useState(800);
  useEffect(() => {
    const el = viewBox.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const cs = getComputedStyle(el);
      const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const padV = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      setAvailWidth(Math.max(200, Math.floor(el.clientWidth - pad)));
      if (el.clientHeight) setAvailHeight(Math.max(120, Math.floor(el.clientHeight - padV)));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [view, pages.length > 0]);
  // Each page's geometry (its own crop box and /Rotate), read once per source page, so pages not drawn yet hold
  // their real place in the scroll, and crop and resize (PH-232) know the page's size. Until read, a page is Letter.
  const geoms = useRef(new Map()); // `${src}:${index}` -> { view, rotate }
  const [shapesVersion, setShapesVersion] = useState(0);
  const geomOf = (p) => geoms.current.get(`${p.src}:${p.index}`) || LETTER;
  /** The geometry, read now if it isn't yet (Letter if it can't be). */
  const loadGeom = async (p) => {
    const k = `${p.src}:${p.index}`;
    if (!geoms.current.has(k)) {
      try { geoms.current.set(k, await pageGeometry(docs.current.get(p.src), p.index)); } catch { return LETTER; }
    }
    return geoms.current.get(k);
  };
  // With the Crop tool on, the Read view shows every page whole, so a box can be drawn anywhere on it.
  const cropping = view === 'read' && tool === 'crop';
  const frameOf = (p, whole = cropping) => pageFrame(geomOf(p), whole ? { rotate: p.rotate } : p);
  const shapeOf = (p) => frameOf(p).aspect;
  /** Width of a page on screen: Fit width and percents give every page the same width; Fit page fits each whole page. */
  const widthOf = (p) => {
    if (zoom === 'fit') return availWidth;
    if (zoom === 'page') return Math.max(60, Math.min(availWidth, Math.floor(availHeight / shapeOf(p))));
    return Math.round((ZOOM_BASE * zoom) / 100);
  };
  const heightOf = (p) => Math.round(widthOf(p) * shapeOf(p));
  const percentOf = (p) => Math.round((widthOf(p) / ZOOM_BASE) * 100);
  const zoomBy = (dir) => zoomTo(nextZoom(percentOf(pages[current] || pages[0] || { rotate: 0 }), dir));

  /* Zoom keeps a point still: the cursor for ⌘+wheel and pinch, the middle of the view for the keys and menu.
     The page under it and where on that page are noted now, and put back under it once the new size is laid out. */
  const zoomAnchor = useRef(null);
  const slotAt = (y) => {
    const els = viewBox.current?.querySelectorAll('[data-mk-pdf-slot]') || [];
    let found = els[0];
    for (const el of els) { if (el.offsetTop <= y) found = el; else break; }
    return found;
  };
  const zoomTo = (z, at) => {
    const next = z === 'fit' || z === 'page' ? z : clampZoom(z);
    if (next === zoom) return; // no change, so no re-layout would use (and clear) an anchor
    const el = viewBox.current;
    if (el && el.clientHeight && view === 'read') {
      const r = el.getBoundingClientRect();
      const cx = at ? at.x - r.left : el.clientWidth / 2;
      const cy = at ? at.y - r.top : el.clientHeight / 2;
      const slot = slotAt(el.scrollTop + cy);
      if (slot && slot.offsetHeight) {
        zoomAnchor.current = {
          key: slot.dataset.mkPdfKey, cx, cy,
          fx: (el.scrollLeft + cx - slot.offsetLeft) / slot.offsetWidth,
          fy: (el.scrollTop + cy - slot.offsetTop) / slot.offsetHeight,
        };
      }
    }
    setZoom(next);
  };

  const totalSize = files.reduce((n, f) => n + f.size, 0);
  const name = files[0]?.name || 'document.pdf';
  // PH-233 Protect. locks: src id -> { lock, original } for files that came protected (lock.state holds the file key; in
  // memory only). protect: what downloads get: null, { kind: 'file', src } (that file's own protection again) or
  // { kind: 'new', open, restrictions } (AES-256 with the passwords in `secrets`). Only `protect` is kept in the
  // browser, never a password or key: after a reload a protected file asks for its password again, and new
  // protection asks for its passwords again before the next download.
  const locks = useRef(new Map());
  const [protect, setProtectState] = useState(null);
  const protectRef = useRef(null);
  const setProtect = (p) => { protectRef.current = p; setProtectState(p); };
  const secrets = useRef(null); // { userPassword, ownerPassword, restrictions }
  const [pwAsk, setPwAsk] = useState(null); // { name, check, cancel } while a protected file waits for its password
  const askRef = useRef(null); // the prompt now showing: { done(result) }; a newer prompt or unmount settles it

  /** Every undoable action lands here: the page list before it goes on the Undo stack, and Redo is emptied. */
  const futureRef = useRef(future);
  futureRef.current = future;
  const clearedFuture = useRef([]); // what the last action emptied out of Redo (an empty new mark puts it back)
  const record = (prev) => {
    const snap = { pages: prev, stamps: stampsRef.current }; // taken now: the updater below runs later
    setHistory((h) => pushHistory(h, snap)); clearedFuture.current = futureRef.current; setFuture([]);
  };
  const change = (next) => {
    record(pages);
    setPages(next);
  };

  /** A protected PDF's plain copy (PH-233): { data, lock, original }, asking for its password until it is right;
      null when the person cancels. A file that isn't protected comes back as it is. */
  const unlockBytes = async (data, fileName) => {
    let info = null;
    try { info = await readProtection(data); } catch (err) { if (err.code === 'UNSUPPORTED') throw new Error(`${fileName}: ${err.message}`); }
    if (!info) return { data, lock: null };
    const attempt = async (pw) => {
      try {
        const got = await decryptPdf(data, pw, info); // a wrong password is checked on the settings, without a parse
        return { data: got.bytes, lock: got.lock, original: data };
      } catch (err) {
        if (err.code === 'PASSWORD') return null;
        throw new Error(`${fileName} could not be unlocked: ${err.message}`);
      }
    };
    const open = await attempt(''); // only owner restrictions: opens without asking
    if (open) return open;
    askRef.current?.done(null); // an older prompt still waiting is cancelled
    return new Promise((resolve, reject) => {
      let settled = false;
      const me = {
        done: (result, err) => {
          if (settled) return;
          settled = true;
          if (askRef.current === me) { askRef.current = null; setPwAsk(null); }
          if (err) reject(err); else resolve(result);
        },
      };
      askRef.current = me;
      setPwAsk({
        name: fileName,
        check: async (pw) => {
          try {
            const got = await attempt(pw);
            if (got) me.done(got);
            return !!got || settled; // a late answer for a prompt that was cancelled changes nothing
          } catch (err) { me.done(null, err); return true; }
        },
        cancel: () => me.done(null),
      });
    });
  };
  useEffect(() => () => { askRef.current?.done(null); }, []);

  /** Read files without touching what is open; the caller keeps them (commit) or nothing changes. */
  const readFiles = async (list, base) => {
    const added = [];
    const newFiles = [];
    const newBytes = new Map();
    const newDocs = new Map();
    const newLocks = new Map();
    try {
      for (const file of list) {
        if (file.size > maxSize) { toast.error(`${file.name} is over ${formatBytes(maxSize)}.`); continue; }
        let data;
        if (isPhoto(file)) {
          // A photo becomes a one-page PDF, turned upright.
          try { data = new Uint8Array(await imageToPdfBytes(file)); } catch (err) { toast.error(err.message || `${file.name} could not be read.`); continue; }
        } else {
          data = new Uint8Array(await file.arrayBuffer());
        }
        const un = await unlockBytes(data, file.name);
        if (!un) continue; // Cancel on the password prompt: this file is left out
        data = un.data;
        const doc = await openPdf(data, workerSrc, assetsUrl);
        if (base + added.length + doc.numPages > maxPages) {
          doc.destroy();
          toast.error(`${file.name} would go past ${maxPages} pages.`);
          continue;
        }
        if (file.size > warnSize) toast.info(`${file.name} is large (${formatBytes(file.size)}); pages may draw slowly.`);
        const id = `s${nextSrc++}`;
        newBytes.set(id, data);
        newDocs.set(id, doc);
        if (un.lock) newLocks.set(id, { lock: un.lock, original: un.original });
        const fileName = isPhoto(file) ? String(file.name).replace(/\.(jpe?g|png)$/i, '.pdf') : file.name;
        newFiles.push({ id, name: fileName, size: un.original?.length || data.length, fields: await formFieldCount(data), ...(un.lock ? { protected: true } : null) });
        added.push(...pagesFor(id, doc.numPages));
      }
    } catch (err) {
      for (const d of newDocs.values()) d.destroy();
      throw err;
    }
    return { added, newFiles, newBytes, newDocs, newLocks };
  };
  /** What is kept in the browser for these files: a protected file's original (still encrypted) bytes, never the plain copy. */
  const keptBytes = (newBytes, newLocks) => new Map([...newBytes].map(([id, b]) => [id, newLocks?.get(id)?.original || b]));
  /** The protection a download gets from the files just opened: the first protected one's own. */
  const fileProtect = (newFiles, newLocks) => {
    const f = newFiles.find((x) => newLocks?.has(x.id));
    return f ? { kind: 'file', src: f.id } : null;
  };

  const run = async (fn) => {
    setOpening(true); setError('');
    try { await fn(); } catch (err) { setError(err.message || 'Something went wrong.'); } finally { setOpening(false); }
  };

  /** Swap in another document (or none): old pdf.js documents close, caches empty, Undo starts fresh. */
  const showDoc = ({ newDocs = new Map(), newBytes = new Map(), newFiles = [], newPages = [], ocrMap = new Map(), newLocks = new Map(), newProtect = null }) => {
    for (const d of docs.current.values()) d.destroy();
    locks.current = newLocks;
    secrets.current = null;
    setProtect(newProtect);
    if (reading) { readRun.current += 1; cancelRead.current?.(); cancelRead.current = null; setReading(null); }
    docs.current = newDocs;
    bytes.current = newBytes;
    scanCache.current = new Map();
    lineCache.current = new Map();
    imageCache.current = new Map();
    geoms.current = new Map();
    ocrRef.current = ocrMap;
    setOcrVersion((v) => v + 1);
    setDocsVersion((v) => v + 1);
    anchor.current = null;
    setFiles(newFiles);
    setPages(newPages);
    setHistory([]); setFuture([]);
    setStamps([]); stampsRef.current = []; setStampKind(null); setStampDraft(null); setCropDraft(null);
    setMarkSel(null); setPlacing(null); setDialog(null); setFindOpen(false); setNoteEdit(null);
  };

  const openFiles = (list) => run(async () => {
    if (!list.length) return;
    touched.current = true;
    // While work is kept, the open document stays in Recent, so there is nothing to lose.
    if (history.length && !keeping && !(await confirm({ title: 'Open another PDF?', body: 'Changes to this one that you have not downloaded will be lost.', confirmLabel: 'Open', danger: true }))) return;
    // Read first: a file that fails leaves the open document as it was.
    // The same file is already kept: offer the kept copy (with its marks) instead of storing it again.
    if (keeping && list.length === 1) {
      const rows = await keepStore.list().catch(() => []);
      const same = rows.find((r) => r.files === 1 && r.name === list[0].name && r.size === list[0].size);
      if (same && await confirm({ title: 'Open your kept copy?', body: `${same.name} is in Recent files with your work on it. Open that, or open the file fresh as a new entry.`, confirmLabel: 'Open kept copy', cancelLabel: 'Open fresh' })) {
        try { await restoreWork(same.id); return; } catch (err) {
          if (err?.code === 'CANCELLED') return; // Cancel on its password prompt cancels the open
          /* the kept copy is unreadable: open the file fresh */
        }
      }
    }
    const { added, newFiles, newBytes, newDocs, newLocks } = await readFiles(list, 0);
    if (!added.length) return;
    await flushSaves(); // the document being left keeps its last change
    const newProtect = fileProtect(newFiles, newLocks);
    showDoc({ newDocs, newBytes, newFiles, newPages: added, newLocks, newProtect });
    if (newProtect) toast.info('This PDF is protected. Downloads keep its protection; Convert → Remove protection takes it off.');
    setFormValues({}); setLockForms(false); setTool('select');
    setSelected(added[0] ? [added[0].key] : []);
    setCurrent(0);
    setZoom('fit');
    // Keep the original bytes once, then mark it as the document to put back after a reload.
    const id = newWorkId();
    workId.current = id;
    openedAt.current = Date.now();
    if (keepStore) {
      saveBytesFor(id, keptBytes(newBytes, newLocks)).then((ok) => {
        if (ok) keep(async () => { if (workId.current === id) await keepStore.setLast(id); });
        else keepStore.remove(id).catch(() => {}); // no half-kept entry in Recent
      });
    }
  });

  /** Put a kept document back exactly: files, pages, marks, form values, read text, page, tool, view and zoom. */
  const restoreWork = async (id, { unlessTouched = false } = {}) => {
    const got = await keepStore.load(id);
    const st = got?.state;
    if (st && st.v !== 1) throw new Error('It was kept by a newer version of this page.');
    if (!st?.files?.length || !st.pages?.length) throw new Error('It is no longer kept in this browser.');
    const srcs = new Set(st.files.map((f) => f.id));
    const keptPages = st.pages.filter((p) => p && srcs.has(p.src)).map((p) => cleanPage({ ...p, marks: Array.isArray(p.marks) ? p.marks.filter(drawableMark) : [] }));
    if (!keptPages.length) throw new Error('It is no longer kept in this browser.');
    const newDocs = new Map();
    const newBytes = new Map();
    const newLocks = new Map();
    try {
      for (const f of st.files) {
        const data = got.bytes.get(f.id);
        if (!data) throw new Error(`The kept copy of ${f.name} is missing.`);
        let u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
        // A protected file is kept encrypted: its password is asked for again (PH-233).
        const un = await unlockBytes(u8, f.name);
        if (!un) { const e = new Error(`${f.name} needs its password.`); e.code = 'CANCELLED'; throw e; }
        if (un.lock) newLocks.set(f.id, { lock: un.lock, original: un.original });
        u8 = un.data;
        newBytes.set(f.id, u8);
        newDocs.set(f.id, await openPdf(u8, workerSrc, assetsUrl));
      }
    } catch (err) {
      for (const d of newDocs.values()) d.destroy();
      throw err;
    }
    // The person opened something else while this was loading (restore on mount): theirs wins.
    if (unlessTouched && touched.current) { for (const d of newDocs.values()) d.destroy(); return; }
    // New pages, marks and files get ids past the restored ones.
    nextSrc = Math.max(nextSrc, highestId(st.files.map((f) => f.id), 's') + 1);
    keysPast(highestId(keptPages.map((p) => p.key), 'p'));
    // Form values of created fields are keyed by mark id: a deleted field's value mustn't pass to a new mark.
    markIdsPast(highestId([...keptPages.flatMap((p) => p.marks.map((m) => m.id)), ...Object.keys(st.formValues?.[FIELD_VALUES] || {})], 'm'));
    await flushSaves();
    showDoc({
      newDocs, newBytes, newFiles: st.files, newPages: keptPages, ocrMap: new Map(Array.isArray(st.ocr) ? st.ocr : []),
      newLocks, newProtect: st.protect === undefined ? fileProtect(st.files, newLocks) : keptProtect(st.protect, newLocks),
    });
    const at = Math.max(0, Math.min(keptPages.length - 1, Number(st.current) || 0));
    setFormValues(st.formValues || {}); setLockForms(!!st.lockForms);
    const keptStamps = (Array.isArray(st.stamps) ? st.stamps : []).map(cleanStamp).filter((x) => x?.id);
    stampIdsPast(highestId(keptStamps.map((x) => x.id), 'st'));
    setStamps(keptStamps); stampsRef.current = keptStamps;
    setTool(typeof st.tool === 'string' && st.tool !== 'crop' ? st.tool : 'select');
    setView(st.view === 'pages' ? 'pages' : 'read');
    setZoom(keptZoom(st.zoom));
    if (!narrow() && st.panel !== undefined) setPanel(st.panel);
    if (st.opts) setOpts((o) => ({ ...o, ...st.opts }));
    setCurrent(at);
    setSelected([keptPages[at].key]);
    bytesDone.current.set(id, Promise.resolve(true));
    workId.current = id;
    openedAt.current = Date.now();
    keep(() => keepStore.setLast(id));
  };
  const openRecent = (r) => run(async () => {
    touched.current = true;
    try { await restoreWork(r.id); } catch (err) { throw new Error(`Couldn’t reopen ${r.name}: ${err.message}`); }
  });
  const removeRecent = (r) => keep(async () => { await keepStore.remove(r.id); setRecent(await keepStore.list()); });
  const clearRecent = async () => {
    if (!(await confirm({ title: 'Clear all recent files?', body: 'Every PDF kept in this browser is removed, with its marks. Files on your computer are not touched.', confirmLabel: 'Clear all', danger: true }))) return;
    keep(async () => { await keepStore.clear(); setRecent(await keepStore.list()); });
  };
  /** Close the document: it stays in Recent (when kept) and the empty screen shows. */
  const closeDoc = async () => {
    if (history.length && !keeping && !(await confirm({ title: 'Close this PDF?', body: 'Changes you have not downloaded will be lost.', confirmLabel: 'Close', danger: true }))) return;
    await flushSaves();
    workId.current = null;
    showDoc({});
    setFormValues({}); setLockForms(false); setTool('select'); setSelected([]); setCurrent(0); setError('');
    keep(async () => { await keepStore.setLast(null); setRecent(await keepStore.list()); });
  };

  // On mount: put back the document that was open, then list Recent files.
  useEffect(() => {
    // A different store (another person's storageKey): the open document goes back to its own store and closes.
    if (workId.current) {
      flushSaves();
      pending.current = {};
      workId.current = null;
      showDoc({});
      setFormValues({}); setLockForms(false); setSelected([]); setCurrent(0);
    }
    if (!keepStore) return undefined;
    let gone = false;
    touched.current = false;
    keep(async () => {
      const id = await keepStore.last();
      if (id && !gone && !touched.current) {
        await run(async () => {
          try { await restoreWork(id, { unlessTouched: true }); } catch (err) {
            await keepStore.setLast(null);
            throw new Error(`Couldn’t reopen your last PDF: ${err.message}`);
          }
        });
      }
      const rows = await keepStore.list();
      if (!gone) setRecent(rows);
    });
    return () => { gone = true; };
  }, [keepStore]);

  // Write the open document a moment after each change (undo history is not kept: a reload starts it fresh).
  // Two parts: the document (pages, marks, form values, read text) and the small view (page, tool, zoom…), so
  // turning a page doesn't rewrite every mark. Nothing is written until the document's files are stored.
  const debounced = (part, make) => {
    const id = workId.current;
    if (!keepStore || !id || !pages.length) return undefined;
    const write = () => {
      if (pending.current[part] === write) delete pending.current[part];
      return (bytesDone.current.get(id) || Promise.resolve(true)).then((ok) => (ok && !bytesFailed.current.has(id) ? keep(() => make(id)) : undefined));
    };
    pending.current[part] = write;
    const t = setTimeout(write, 400);
    return () => clearTimeout(t);
  };
  useEffect(() => {
    const snap = { files, pages, formValues, lockForms, ocr: ocrRef.current, stamps, protect };
    const opened = openedAt.current;
    return debounced('doc', (id) => keepStore.save(id, recentRow(snap.files, snap.pages, opened), docState(snap)));
  }, [keepStore, files, pages, formValues, lockForms, ocrVersion, stamps, protect]);
  useEffect(() => {
    const snap = viewState({ current, tool, view, zoom, panel, opts });
    return debounced('view', (id) => keepStore.saveView(id, snap));
  }, [keepStore, pages.length > 0, current, tool, view, zoom, panel, opts]);
  // Leaving the tab or closing it writes the last change straight away.
  useEffect(() => {
    const flush = () => { flushSaves(); };
    const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHide);
    return () => { window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', onHide); };
  }, []);

  /** Files read by readFiles join the open document (pdf.js documents, bytes kept in the browser, the file list). */
  const commitFiles = ({ newFiles, newBytes, newDocs, newLocks }) => {
    for (const [id, d] of newDocs) docs.current.set(id, d);
    for (const [id, b] of newBytes) bytes.current.set(id, b);
    for (const [id, l] of newLocks || []) locks.current.set(id, l);
    if (newLocks?.size && !protectRef.current) {
      toast.info('The added file was password-protected; this document downloads without a password. Convert → Protect… protects it.');
    }
    setDocsVersion((v) => v + 1);
    const id = workId.current;
    if (id && keepStore) saveBytesFor(id, keptBytes(newBytes, newLocks));
    setFiles((f) => [...f, ...newFiles]);
  };
  /** Add files' pages at position `at` (default: after the current page). */
  const addFiles = (list, at = null, message = null) => run(async () => {
    const ps = latest.current;
    const { added, ...got } = await readFiles(list, ps.length);
    if (!added.length) return;
    commitFiles(got);
    const pos = at ?? (ps.length ? current + 1 : 0);
    apply((cur) => insertPages(cur, pos, added), true);
    setSelected(added.map((p) => p.key));
    setCurrent(pos);
    requestJump();
    toast(message ? message(added.length, pos) : `${plural(added.length, 'page')} added after page ${pos}`);
  });

  /** Is this page a scan (no text layer)? Checked once per source page. */
  const scanned = async (p) => {
    const k = `${p.src}:${p.index}`;
    if (!scanCache.current.has(k)) {
      try { scanCache.current.set(k, await isScanned(docs.current.get(p.src), p.index)); } catch { return false; } // a page that can't be read isn't a scan
    }
    return scanCache.current.get(k);
  };

  // Find the scanned pages (no text) in the background, for the Read banner and Export.
  const pageKeys = pages.map((p) => `${p.src}:${p.index}`).join('|');
  useEffect(() => {
    let gone = false;
    (async () => {
      const found = new Set();
      for (const p of pages) {
        if (gone) return;
        try { if (await scanned(p)) found.add(`${p.src}:${p.index}`); } catch { /* treat as text */ }
      }
      if (!gone) setScanKeys(found);
    })();
    return () => { gone = true; };
  }, [pageKeys, docsVersion]);

  // Read every page's shape in the background (in order, a batch at a time), for the scroll's placeholders.
  useEffect(() => {
    let gone = false;
    (async () => {
      let n = 0;
      for (const p of pages) {
        if (gone) return;
        const k = `${p.src}:${p.index}`;
        if (geoms.current.has(k)) continue;
        try {
          const g = await pageGeometry(docs.current.get(p.src), p.index);
          if (g?.view?.length === 4) geoms.current.set(k, g);
        } catch { /* stays Letter-shaped */ }
        n += 1;
        if (n % 25 === 0 && !gone) setShapesVersion((x) => x + 1);
      }
      if (n && !gone) setShapesVersion((x) => x + 1);
    })();
    return () => { gone = true; };
  }, [pageKeys, docsVersion]);

  // Count scanned pages when Compress opens; the dialog says "Checking…" until done.
  useEffect(() => {
    if (dialog !== 'compress') return undefined;
    let gone = false;
    setScanCount(null);
    (async () => {
      let n = 0;
      // Pages with marks or read text keep full quality, so they aren't counted.
      for (const p of pages) if (!p.marks?.length && !ocrRef.current.has(`${p.src}:${p.index}`) && await scanned(p)) n += 1;
      if (!gone) setScanCount(n);
    })().catch(() => { if (!gone) setScanCount(0); });
    return () => { gone = true; };
  }, [dialog, pages]);

  /** Undo and Redo (PH-228) swap whole page lists (with the stamps, PH-231), so they cover every undoable action: marks, page changes, stamps,
      deletions and redactions. */
  const step = (got) => {
    if (!got) return;
    const { pages: ps, stamps: sts } = got.pages;
    setHistory(got.history);
    setFuture(got.future);
    setPages(ps);
    latest.current = ps;
    setStamps(sts); stampsRef.current = sts;
    const keys = new Set(ps.map((p) => p.key));
    setSelected((s) => s.filter((k) => keys.has(k)));
    setCurrent((c) => Math.min(c, Math.max(0, ps.length - 1)));
    anchor.current = null;
  };
  const snapshot = () => ({ pages: latest.current, stamps: stampsRef.current });
  const undo = () => step(undoStep(history, future, snapshot()));
  const redo = () => step(redoStep(history, future, snapshot()));
  /** Apply (add, or replace the one with the same id) or remove a stamp: one undo step each. */
  const changeStamps = (next) => { record(latest.current); setStamps(next); stampsRef.current = next; };
  const applyStamp = (s) => {
    const cur = stampsRef.current;
    const had = s.id && cur.some((x) => x.id === s.id);
    const st = had ? s : { ...s, id: newStampId(), created: Date.now() };
    changeStamps(had ? cur.map((x) => (x.id === st.id ? st : x)) : [...cur, st]);
    toast(had ? 'Stamp updated · Undo takes it back' : 'Stamp applied · Undo takes it off');
  };
  const removeStamp = (id) => changeStamps(stampsRef.current.filter((x) => x.id !== id));

  const rotate = (delta, keys = selected) => change(rotatePages(pages, keys, delta));
  const removeKeys = (keys) => {
    if (!keys.length) return;
    if (keys.length >= pages.length) { toast.error('A PDF needs at least one page. Use Extract to keep only some.'); return; }
    const next = removePages(pages, keys);
    const n = keys.length;
    change(next);
    setCurrent((c) => Math.min(c, Math.max(0, next.length - 1)));
    setSelected(next[0] ? [next[Math.min(current, next.length - 1)].key] : []);
    anchor.current = null;
    toast(`${n} page${n === 1 ? '' : 's'} deleted · Undo brings ${n === 1 ? 'it' : 'them'} back`);
  };
  const remove = () => removeKeys(selected);
  const move = (from, to) => {
    if (to < 0 || to >= pages.length) return;
    change(movePage(pages, from, to));
    setCurrent(to);
    anchor.current = to;
  };

  /** Form values, Lock form, read text and deletions/redactions go into every file this workbench writes. */
  // Stamps count every page by its place in the open document, at the moment the PDF is written.
  const stampOutput = () => ({ list: stampsRef.current, total: latest.current.length, file: name, date: shortDate(), numbers: new Map(latest.current.map((p, i) => [p.key, i + 1])) });
  const output = (report = {}) => ({
    stamps: stampOutput(),
    forms: new Map(Object.entries(formValues)),
    lockForms,
    fieldValues: formValues[FIELD_VALUES] || {},
    textLayers: new Map([...ocrRef.current].map(([k, r]) => [k, r.words])),
    // A page the removal engine can't clean safely is redrawn as an image with the areas painted over.
    renderPage: (p, rects) => pageWithout(docs.current.get(p.src), p.index, rects, { values: formValues[p.src] }),
    codec: jpegCodec,
    shownDoc: (src) => docs.current.get(src), // pages are copied by their identity, not their place
    report,
  });
  /** After a save: name the pages that had to become images, and why. `saved`: the pages in the file, when it isn't all of them. */
  const noteFallback = (report, saved) => {
    const numbers = (list) => (saved ? (list || []).map((n) => pages.findIndex((p) => p.key === saved[n - 1].key) + 1) : list);
    const said = [
      noteImages(numbers(report.fallback), 'so the removed content is really gone'),
      noteImages(numbers(report.damaged), 'because part of the page is damaged in this PDF and would have gone missing'),
      noteBlank(numbers(report.unreadable)),
    ].filter(Boolean);
    if (said.length) setAnnounce(said.join(' '));
  };
  const noteBlank = (pagesOut) => {
    const list = [...new Set(pagesOut)];
    if (!list.length) return '';
    const one = list.length === 1;
    const named = pageList(list);
    const msg = `${named[0].toUpperCase()}${named.slice(1)} ${one ? 'is' : 'are'} damaged in this PDF and can’t be read, so ${one ? 'it was saved as a blank page' : 'they were saved as blank pages'}.`;
    toast.info(msg);
    return msg;
  };
  const noteImages = (pagesOut, why) => {
    const fb = [...new Set(pagesOut)]; // split ranges can overlap
    if (!fb.length) return '';
    const one = fb.length === 1;
    const list = pageList(fb);
    const msg = `${list[0].toUpperCase()}${list.slice(1)} ${one ? 'was' : 'were'} saved as ${one ? 'an image' : 'images'} (200 dpi) ${why}; ${one ? 'its' : 'their'} text can’t be selected, and links and form fields on ${one ? 'it' : 'them'} no longer work.`;
    toast.info(msg);
    return msg;
  };
  const removals = removalCounts(pages);
  const permanent = permanentNote(removals);
  /** A PDF on its way out gets the protection set for downloads (PH-233). */
  const seal = async (out) => {
    const p = protectRef.current;
    if (!p) return out;
    if (p.kind === 'file') {
      const l = locks.current.get(p.src);
      if (!l) throw new Error('The protected file’s password is needed again: reopen it, or Remove protection.');
      return encryptPdf(out, l.lock.state);
    }
    const s = secrets.current;
    if (!s) { setTimeout(() => setDialog('protect'), 0); throw new Error('Enter the passwords again in Protect (they are not kept after a reload).'); }
    return encryptPdf(out, await newProtection(s));
  };
  const save = async (bytesOut, fileName) => saveFile(fileName, await seal(bytesOut));
  /** Protect…: new AES-256 protection for downloads; the passwords stay in memory only. */
  const applyProtect = ({ userPassword, ownerPassword, restrictions }) => {
    secrets.current = { userPassword, ownerPassword: ownerPassword || randomPassword(), restrictions };
    setProtect({ kind: 'new', open: !!userPassword, restrictions: { ...restrictions } });
    setDialog(null);
    toast(userPassword ? 'Downloads will need the password to open (AES-256)' : 'Downloads will carry the restrictions (AES-256)');
  };
  const fileLock = protect?.kind === 'file' ? locks.current.get(protect.src)?.lock || null : null;
  /** Remove protection of the file's own: its password (the owner password when it opens without one). */
  const checkRemove = async (pw) => {
    if (!fileLock) return false;
    const got = await unlock(fileLock.state, pw);
    return !!got && (fileLock.openPassword || got.as === 'owner');
  };
  const removeProtect = () => {
    setProtect(null);
    secrets.current = null;
    setDialog(null);
    toast('Protection removed · downloads open without a password');
  };
  const protectInfo = !protect ? null : protect.kind === 'file'
    ? (fileLock && { kind: 'file', open: fileLock.openPassword, restrictions: fileLock.restrictions, method: fileLock.method })
    : { ...protect, method: 'AES-256', needsPasswords: !secrets.current };
  const downloadAll = async () => {
    const report = {};
    const out = await buildPdf(bytes.current, pages, output(report));
    await save(out, name);
    if (protectRef.current?.kind === 'file') toast('Downloaded with its own password · Convert → Remove protection saves it without');
    noteFallback(report);
  };
  const download = () => {
    if (protect?.kind === 'new' && !secrets.current) { setDialog('protect'); return; } // passwords to re-enter first
    if (permanent) setDialog('download'); else run(downloadAll);
  };
  const extract = (keys = selected) => run(async () => {
    const picked = selectedInOrder(pages, keys);
    const report = {};
    await save(await buildPdf(bytes.current, picked, output(report)), `${baseName(name)} pages.pdf`);
    toast(`Saved ${picked.length} page${picked.length === 1 ? '' : 's'} as a new PDF`);
    noteFallback(report, picked);
  });
  /** Print (PH-228): built like a download (marks flattened, form values, removals applied), printed from a hidden frame. */
  const printScope = async (scope) => {
    const targets = scope === 'current' ? [pages[current]].filter(Boolean) : scope === 'selected' ? selectedInOrder(pages, selected) : pages;
    if (!targets.length) return;
    const report = {};
    const out = await buildPdf(bytes.current, targets, output(report));
    const how = await printPdf(out);
    if (how === 'tab') toast('Opened the PDF in a new tab; print it from there.');
    noteFallback(report, targets);
    return how;
  };
  const split = async (groups) => {
    const report = {};
    const parts = await splitPdf(bytes.current, pages, groups, name, output(report));
    for (const part of parts) part.bytes = await seal(part.bytes);
    saveFile(`${baseName(name)} split.zip`, zipFiles(parts), 'application/zip');
    toast(`Split into ${parts.length} file${parts.length === 1 ? '' : 's'}`);
    noteFallback(report);
  };
  const buildCompressed = async (mode) => {
    const report = {};
    const built = await buildCompressedWith(mode, report);
    noteFallback(report);
    return built;
  };
  const buildCompressedWith = async (mode, report) => {
    if (mode === 'light') return buildPdf(bytes.current, pages, output(report));
    const replace = new Map();
    for (const p of pages) {
      // A scanned page with marks keeps its quality: the redraw would lose the marks' placement.
      if (p.marks?.length || p.crop || p.fit || ocrRef.current.has(`${p.src}:${p.index}`)) continue;
      const doc = docs.current.get(p.src);
      if (await scanned(p)) replace.set(p.key, await pageAsJpeg(doc, p.index, p.rotate));
    }
    return buildPdf(bytes.current, pages, { ...output(report), replace });
  };

  /* ── Page tools (PH-232): combine, blank page, duplicate, replace, crop, resize. Each is one undo step. ── */
  /** Open a page dialog for page i and the picked pages (the picked pages when page i is one of them, else page i). */
  const keysAt = (i) => {
    const key = pages[i]?.key;
    if (!key) return [];
    return selected.includes(key) ? selectedInOrder(pages, selected).map((p) => p.key) : [key];
  };
  // From the ribbon: the picked pages when several are picked (as Delete and Extract do), else the current page.
  const ribbonKeys = () => (selected.length > 1 ? selectedInOrder(pages, selected).map((p) => p.key) : keysAt(current));
  const openPageDialog = (kind, i = current, keys = keysAt(i)) => { setTarget({ i, keys }); setDialog(kind); };
  /** The pages a dialog's scope means: this page, the picked ones, or all. */
  const scopeKeys = (scope, t = target) => {
    const ps = latest.current;
    if (scope === 'all') return ps.map((p) => p.key);
    if (scope === 'selected') return t.keys.filter((k) => ps.some((p) => p.key === k));
    return ps[t.i] ? [ps[t.i].key] : [];
  };
  /** A PDF or photo's page count, for the Combine list (a photo is one page). */
  const countPages = async (file) => {
    if (isPhoto(file)) return 1;
    if (file.size > maxSize) throw new Error(`Over ${formatBytes(maxSize)}.`);
    let data = new Uint8Array(await file.arrayBuffer());
    let info = null;
    try { info = await readProtection(data); } catch (err) { if (err.code === 'UNSUPPORTED') throw err; }
    if (info) {
      // Only owner restrictions: it opens without a password, so count it; otherwise it asks on Combine.
      try { data = (await decryptPdf(data, '')).bytes; } catch (err) { if (err.code === 'PASSWORD') return { locked: true }; throw err; }
    }
    const d = await openPdf(data, workerSrc, assetsUrl);
    try { return d.numPages; } finally { d.destroy(); }
  };
  /** Combine: the files in order replace the open document (it stays in Recent when kept) or go after the current page. */
  const combine = async (list, mode) => {
    if (mode === 'append' && pages.length) await addFiles(list, current + 1, (n) => `${plural(list.length, 'file')} combined · ${plural(n, 'page')} added after page ${current + 1}`);
    else await openFiles(list);
  };
  /** Insert blank page: a one-page PDF made here, added as a file (so it is kept like any other). Blank pages of the
      same size share one file. */
  const insertBlank = async ({ size, where }) => {
    const ps = latest.current;
    const cur = ps[target.i] || ps[current];
    if (!cur) return;
    let w;
    let h;
    if (size === 'same') ({ w, h } = outSize(await loadGeom(cur), cur));
    else ({ w, h } = paperSize(size));
    w = Math.round(w * 100) / 100;
    h = Math.round(h * 100) / 100;
    const at = ps.indexOf(cur) + (where === 'before' ? 0 : 1);
    const tag = `${w}x${h}`;
    const done = (pos) => `Blank page inserted as page ${pos + 1} · Undo takes it away`;
    const have = files.find((f) => f.blank === tag && docs.current.has(f.id));
    if (have) {
      if (ps.length + 1 > maxPages) { toast.error(`That would go past ${maxPages} pages.`); return; }
      const added = pagesFor(have.id, 1);
      apply((now) => insertPages(now, at, added), true);
      setSelected([added[0].key]); setCurrent(at); requestJump();
      toast(done(at));
      return;
    }
    const file = new File([await blankPdf(w, h)], 'Blank page.pdf', { type: 'application/pdf' });
    const { added, ...got } = await readFiles([file], ps.length);
    if (!added.length) return;
    got.newFiles = got.newFiles.map((f) => ({ ...f, blank: tag }));
    commitFiles(got);
    apply((now) => insertPages(now, at, added), true);
    setSelected([added[0].key]); setCurrent(at); requestJump();
    toast(done(at));
  };
  /** Duplicate: each picked page gets a copy right after it, with its marks (new ids; my form fields renamed name_2…). */
  const duplicate = (keys) => {
    if (!keys.length) return;
    if (latest.current.length + keys.length > maxPages) { toast.error(`That would go past ${maxPages} pages.`); return; }
    const { pages: next, added, ids } = duplicatePages(latest.current, keys, new Set(takenNames));
    apply(() => next, true);
    // A copied field starts with the original's value (values are kept by mark id, not part of Undo).
    setFormValues((fv) => {
      const vals = fv[FIELD_VALUES];
      if (!vals) return fv;
      const copy = { ...vals };
      for (const [a, b] of ids) if (a in vals) copy[b] = vals[a];
      return { ...fv, [FIELD_VALUES]: copy };
    });
    setSelected(added);
    const first = next.findIndex((p) => p.key === added[0]);
    setCurrent(first); requestJump();
    toast(`${plural(keys.length, 'page')} duplicated · Undo takes ${keys.length === 1 ? 'the copy' : 'the copies'} away`);
  };
  // Replace: the file is read when picked (shown in the dialog) and only joins the document on Replace.
  const replacing = useRef(null);
  const discardReplace = () => {
    const r = replacing.current;
    replacing.current = null;
    if (r) for (const d of r.newDocs.values()) d.destroy();
  };
  const readReplacement = async (file) => {
    discardReplace();
    const got = await readFiles([file], 0); // the page limit is checked against the pages picked, on Replace
    if (!got.added.length) {
      for (const d of got.newDocs.values()) d.destroy();
      throw new Error(`${file.name} could not be used.`);
    }
    replacing.current = got;
    return { doc: [...got.newDocs.values()][0], count: got.added.length };
  };
  const replaceWith = async (indices) => {
    const got = replacing.current;
    if (!got) return;
    replacing.current = null;
    const picked = indices.map((i) => got.added[i]).filter(Boolean);
    const keys = target.keys.filter((k) => latest.current.some((p) => p.key === k));
    if (!picked.length || !keys.length) { for (const d of got.newDocs.values()) d.destroy(); return; }
    if (latest.current.length - keys.length + picked.length > maxPages) {
      for (const d of got.newDocs.values()) d.destroy();
      throw new Error(`That would go past ${maxPages} pages.`);
    }
    commitFiles(got);
    const { pages: next, dropped } = replacePagesWith(latest.current, keys, picked);
    apply(() => next, true);
    setSelected(picked.map((p) => p.key));
    const first = next.findIndex((p) => p.key === picked[0].key);
    setCurrent(first); requestJump();
    toast(`${plural(keys.length, 'page')} replaced${dropped ? ` · ${plural(dropped, 'mark')} on ${keys.length === 1 ? 'it' : 'them'} dropped` : ''} · Undo brings ${keys.length === 1 ? 'it' : 'them'} back`);
  };
  /** Crop: the box drawn on one page goes on this page, the picked pages or all (same place on each page). */
  const applyCrop = async (scope) => {
    const d = cropDraft;
    if (!d) return;
    const ps = latest.current;
    const i = ps.findIndex((p) => p.key === d.key);
    if (i < 0) return;
    const keys = scopeKeys(scope, { i, keys: selectedInOrder(ps, selected).map((p) => p.key) });
    const vals = new Map();
    for (const p of ps.filter((x) => keys.includes(x.key))) vals.set(p.key, cropFromFrac(await loadGeom(p), p, d.frac));
    apply((now) => setOnPages(now, keys, 'crop', (p) => vals.get(p.key)), true);
    setCropDraft(null);
    setTool('select');
    const none = [...vals.values()].every((v) => !v);
    toast(`${none ? 'Crop removed from' : 'Cropped'} ${plural(keys.length, 'page')} · Undo takes it back`);
  };
  /** Remove the crop from the page the box is on (or the page being worked on). */
  const clearCrop = () => {
    const key = cropDraft?.key || focusKey;
    if (!key || !latest.current.find((p) => p.key === key)?.crop) { setCropDraft(null); return; }
    apply((now) => setOnPages(now, [key], 'crop', () => null), true);
    setCropDraft(null);
    toast('Crop removed · Undo puts it back');
  };
  /** Resize: Letter or A4 (scaled to fit, centred, marks with it) or the original size, on the scope's pages. */
  const resize = async ({ paper, scope }) => {
    const keys = scopeKeys(scope);
    const vals = new Map();
    for (const p of latest.current.filter((x) => keys.includes(x.key))) {
      vals.set(p.key, paper === 'original' ? null : fitFor(await loadGeom(p), p, paperSize(paper)));
    }
    apply((now) => setOnPages(now, keys, 'fit', (p) => vals.get(p.key)), true);
    toast(`${plural(keys.length, 'page')} ${paper === 'original' ? 'back to their own size' : `resized to ${paperSize(paper).label}`} · Undo takes it back`);
  };
  // The Crop tool's box: the draft, or the page's own crop shown as a box to adjust.
  const cropFracOf = (p) => {
    if (cropDraft?.key === p.key) return cropDraft.frac;
    if (!p.crop) return null;
    const g = geomOf(p);
    return fracOfRect(g, turnOf(g, p), keptRect(g, p));
  };
  // The Replace dialog closed any way (or the workbench went away): the file read for it is let go.
  useEffect(() => { if (dialog !== 'replace') discardReplace(); }, [dialog]);
  useEffect(() => () => discardReplace(), []);
  // Leaving the Crop tool drops a box not applied.
  useEffect(() => { if (tool !== 'crop') setCropDraft(null); }, [tool]);

  // Marks on a page. add/remove are undo steps; a drag calls begin() once, then patch().
  // Several edits can land in one event (close an empty text box, then add a mark), so each one
  // starts from `latest`, not from this render's `pages`. In the continuous Read view every drawn page
  // has its own layer, so each gets an `edit` bound to its own page (PH-228).
  const curKey = pages[current]?.key;
  const latest = useRef(pages);
  latest.current = pages;
  const apply = (fn, rec) => {
    const prev = latest.current;
    const next = fn(prev);
    latest.current = next;
    if (rec) record(prev);
    setPages(next);
  };
  const editFor = (key) => ({
    add: (mark) => apply((ps) => addMark(ps, key, withCreated(mark)), true),
    begin: () => record(latest.current),
    patch: (id, p) => apply((ps) => updateMark(ps, key, id, p), false),
    remove: (id) => apply((ps) => removeMark(ps, key, id), true),
    removeMany: (ids) => apply((ps) => removeMarks(ps, key, ids), true),
    // Box Delete: my marks inside go and the deletion is added, as one undo step.
    replaceMany: (ids, mark) => apply((ps) => addMark(removeMarks(ps, key, ids), key, withCreated(mark)), true),
    discard: (id) => apply((ps) => removeMark(ps, key, id), false),
    // A new mark left empty: take it away together with the undo step that added it.
    // An undo step begun for nothing (a text box opened and closed unchanged): take it back.
    forget: () => { setHistory((h) => h.slice(0, -1)); setFuture(clearedFuture.current); },
    cancelAdd: (id) => { setHistory((h) => h.slice(0, -1)); setFuture(clearedFuture.current); apply((ps) => removeMark(ps, key, id), false); },
  });
  /** Delete a mark wherever it is (the picked mark may be on any page in view). */
  const removeMarkById = (id) => {
    const page = latest.current.find((p) => (p.marks || []).some((m) => m.id === id));
    if (page) editFor(page.key).remove(id);
  };
  // The page last clicked or tabbed into: its layer keeps its selection and reports its lines (Edit text).
  const [activeKey, setActiveKey] = useState(null);
  const activeRef = useRef(activeKey);
  activeRef.current = activeKey;
  const focusKey = activeKey && pages.some((p) => p.key === activeKey) ? activeKey : curKey;

  const cached = (cache, p, load) => {
    const k = `${p.src}:${p.index}`;
    if (!cache.current.has(k)) cache.current.set(k, load(docs.current.get(p.src), p.index).catch((err) => { cache.current.delete(k); throw err; }));
    return cache.current.get(k);
  };
  // A page read by OCR uses the lines that were read; other pages use their own text.
  // Words waiting to be deleted or redacted are left out, so Select, Search and Export see what the download holds.
  const getLines = useCallback((p) => {
    const read = ocrRef.current.get(`${p.src}:${p.index}`);
    const got = read ? Promise.resolve({ lines: read.lines, view: read.view }) : cached(lineCache, p, pageTextLines);
    return (p.marks || []).some(isRemoval) ? got.then((t) => ({ ...t, lines: cutLines(t.lines, p.marks) })) : got;
  }, [docsVersion, ocrVersion]);
  const getImages = useCallback((p) => cached(imageCache, p, pageImages), [docsVersion]);
  const getRules = (p) => cached(ruleCache, p, pageRules);

  // The file's own field names, read once per file, so a new field never takes one of them.
  useEffect(() => {
    let gone = false;
    for (const f of files) {
      if (formNames[f.id] || !docs.current.get(f.id)) continue;
      formFieldNames(docs.current.get(f.id)).then((names) => { if (!gone) setFormNames((n) => ({ ...n, [f.id]: names })); });
    }
    return () => { gone = true; };
  }, [files, docsVersion]);
  const takenNames = useMemo(() => {
    const out = fieldNames(pages);
    for (const f of files) for (const n of formNames[f.id] || []) out.add(n);
    return out;
  }, [pages, files, formNames]);
  const setFieldValue = (id, value) => setFormValues((fv) => ({ ...fv, [FIELD_VALUES]: { ...fv[FIELD_VALUES], [id]: value } }));

  /** Detect fields: blank lines and empty boxes on the page being worked on become suggestions to accept or reject. */
  const findFields = async () => {
    const p = pages.find((x) => x.key === focusKey) || pages[current];
    if (!p) return;
    const pos = pages.indexOf(p) + 1;
    try {
      const d = docs.current.get(p.src);
      const [t, rules, own, base] = await Promise.all([
        getLines(p), getRules(p), pageFields(d, p.index).catch(() => []),
        Promise.resolve(d.getPage?.(p.index + 1)).then((pg) => pg?.rotate || 0).catch(() => 0),
      ]);
      const existing = [
        ...own.map((f) => boxFrom([f.rect[0], f.rect[1]], [f.rect[2], f.rect[3]])),
        ...(p.marks || []).filter((m) => m.type === 'field').map((m) => m.box),
      ];
      const items = detectFields({ lines: t?.lines || [], rules, view: t?.view, existing, taken: takenNames });
      if (!items.length) {
        setSuggest(null);
        toast.info(`No blank lines or empty boxes found on page ${pos}.`);
        return;
      }
      setMarkSel(null); // the picked field's popover would cover the suggestions
      setSuggest({ key: p.key, base, items });
      setAnnounce(`${items.length} suggested field${items.length === 1 ? '' : 's'} on page ${pos}`);
    } catch {
      toast.error('Fields couldn’t be detected on this page.');
    }
  };
  /** A suggestion as a field mark (its name made unique again: fields may have been made since). */
  const suggestedMark = (sg, rot, taken) => {
    const name = taken.has(sg.name) ? suggestName(sg.kind, sg.name, taken) : sg.name;
    taken.add(name);
    return withCreated(fieldMark({ kind: sg.kind, box: sg.box, rot, name }));
  };
  // Turned as the page is now (it may have been rotated since Detect); a spot that has a field by now is skipped.
  const suggestRot = (page) => (((suggest.base + (page?.rotate || 0)) % 360) + 360) % 360;
  const freeSpot = (page, sg) => !(page?.marks || []).some((m) => m.type === 'field' && sameSpot(m.box, sg.box));
  const onSuggestion = (action, sg) => {
    if (!suggest) return;
    const page = latest.current.find((p) => p.key === suggest.key);
    if (action === 'accept' && freeSpot(page, sg)) editFor(suggest.key).add(suggestedMark(sg, suggestRot(page), new Set(takenNames)));
    const rest = suggest.items.filter((x) => x.id !== sg.id);
    setSuggest(rest.length ? { ...suggest, items: rest } : null);
  };
  /** Accept all: one undo step. */
  const acceptAll = () => {
    if (!suggest) return;
    const taken = new Set(takenNames);
    const page = latest.current.find((p) => p.key === suggest.key);
    const marks = suggest.items.filter((sg) => freeSpot(page, sg)).map((sg) => suggestedMark(sg, suggestRot(page), taken));
    if (!marks.length) { setSuggest(null); return; }
    apply((ps) => marks.reduce((acc, m) => addMark(acc, suggest.key, m), ps), true);
    setSuggest(null);
    toast(`${marks.length} field${marks.length === 1 ? '' : 's'} added · Undo takes them away`);
  };
  /** Sign into a signature field: the signature is fitted into the field's box (an image mark, like any signature). */
  const signField = (key, m) => { signTarget.current = { key, mark: m }; setPlacing(null); setSignKind('signature'); };
  const placeInField = (sig) => {
    const { key, mark } = signTarget.current;
    signTarget.current = null;
    const rot = mark.rot || 0;
    const up = uprightSize(mark.box, rot);
    const k = Math.min(up.w / sig.w, up.h / sig.h);
    const sideways = rot === 90 || rot === 270;
    const w = (sideways ? sig.h : sig.w) * k;
    const h = (sideways ? sig.w : sig.h) * k;
    const box = { x: mark.box.x + (mark.box.w - w) / 2, y: mark.box.y + (mark.box.h - h) / 2, w, h };
    // fieldId: the signature fills that field, so the download leaves the (now signed) empty /Sig field out.
    editFor(key).add({ id: newMarkId(), type: 'image', kind: sig.kind, src: sig.src, rot, box, fieldId: mark.id });
  };

  /** Read scanned pages (OCR), one at a time; pages done keep their text if Cancel stops it. */
  const readPages = async (targets) => {
    if (!ocr) return 0;
    const todo = [];
    const seen = new Set();
    for (const p of targets) {
      const k = `${p.src}:${p.index}`;
      if (seen.has(k)) continue;
      seen.add(k);
      todo.push(p);
    }
    const run = ++readRun.current;
    const live = () => readRun.current === run;
    let done = 0;
    try {
      for (const p of todo) {
        if (!live()) break;
        const total = todo.length;
        setReading({ done, total, part: 0 });
        setAnnounce(`Reading page ${done + 1} of ${total}`);
        const cancelled = new Promise((_, reject) => { cancelRead.current = () => reject(new Error('cancelled')); });
        const result = await Promise.race([
          readPage(docs.current.get(p.src), p.index, ocr, (part) => { if (live()) setReading({ done, total, part }); }),
          cancelled,
        ]);
        if (!live()) break;
        // A page read again replaces its old text only now, after it succeeded.
        const k = `${p.src}:${p.index}`;
        ocrRef.current.set(k, result);
        lineCache.current.delete(k);
        setOcrVersion((v) => v + 1);
        done += 1;
      }
    } catch (err) {
      if (live()) toast.error(`Reading stopped: ${err.message || 'the reader failed'}`);
    } finally {
      if (live()) { setReading(null); cancelRead.current = null; }
    }
    if (done && live()) {
      const msg = `${done} page${done === 1 ? '' : 's'} read · Edit text and Find & replace work on ${done === 1 ? 'it' : 'them'} now`;
      toast(msg);
      setAnnounce(msg);
    }
    return done;
  };
  const cancelReading = () => {
    readRun.current += 1; // the running loop stops at its next check
    cancelRead.current?.();
    cancelRead.current = null;
    // The engine finishes the page it is on and that result is dropped; stopping the worker mid-page
    // makes tesseract.js throw, so it is only stopped when the workbench goes away.
    setReading(null);
    setAnnounce('Reading stopped. Pages already read keep their text.');
    toast('Stopped. Pages already read keep their text.');
  };
  const unreadScans = (list) => list.filter((p) => scanKeys?.has(`${p.src}:${p.index}`) && !ocrRef.current.has(`${p.src}:${p.index}`));

  /** A page's text lines for exports and Smart Tools, before pageTextFor takes out what is deleted or redacted. */
  const uncutLines = async (p) => {
    const read = ocrRef.current.get(`${p.src}:${p.index}`);
    if (!read) return (await cached(lineCache, p, pageTextLines)).lines;
    // A turned scan's lines have no letter places: its removals are applied word by word (ocrTurnedLines).
    return read.rotate ? ocrTurnedLines(read, p.marks) : (read.textLines || read.lines);
  };
  /** PH-234: the document's text for Smart Tools, as the download would hold it (removals out, edits in). */
  const collectText = async () => {
    const list = latest.current;
    const entries = [];
    for (const p of list) {
      let lines = [];
      try { lines = await uncutLines(p); } catch { /* a page that can't be read adds no text */ }
      entries.push({ lines, marks: p.marks });
    }
    return { ...docText(entries), unread: unreadScans(list).length };
  };

  /** Export: lines (with edits applied) to text, Word or Excel; or page images with every mark. */
  const runExport = async ({ kind, scope, readFirst }) => {
    const targets = scope === 'selected' ? selectedInOrder(pages, selected) : pages;
    if (!targets.length) return;
    if (readFirst) await readPages(unreadScans(targets));
    const base = baseName(name);
    if (kind === 'png') {
      const report = {};
      const built = await buildPdf(bytes.current, targets, output(report));
      const doc = await openPdf(built, workerSrc, assetsUrl);
      try {
        const files = [];
        for (let i = 0; i < targets.length; i += 1) files.push({ name: `${base} p${i + 1}.png`, bytes: await pageAsPng(doc, i, 0) });
        saveFile(`${base} pages.zip`, zipFiles(files), MIME.png);
        noteFallback({ unreadable: report.unreadable }, targets);
      } finally { doc.destroy(); }
      return;
    }
    const pagesLines = [];
    for (const p of targets) {
      pagesLines.push({ lines: pageTextFor(await uncutLines(p), p.marks) }); // as edited, without what is deleted or redacted
    }
    const out = kind === 'docx' ? toDocx(pagesLines) : kind === 'xlsx' ? toXlsx(pagesLines) : new TextEncoder().encode(toText(pagesLines));
    saveFile(`${base}.${kind}`, out, MIME[kind]);
    toast(`Exported ${targets.length} page${targets.length === 1 ? '' : 's'}`);
  };
  // Colours are read when needed and not kept: a page's drawing is several MB.
  const sampleFor = useCallback((p, boxes) => samplePage(docs.current.get(p.src), p.index, boxes), [docsVersion]);

  /** Replace all: every changed line becomes (or updates) an edit, as one undo step. */
  const replaceAll = async (changes) => {
    const colors = new Map();
    const byPage = new Map(); // page key -> changes needing colours (one drawing per page)
    for (const c of changes) {
      if ((c.page.marks || []).some((m) => m.type === 'edit' && m.lineId === c.line.id)) continue;
      if (!byPage.has(c.page.key)) byPage.set(c.page.key, []);
      byPage.get(c.page.key).push(c);
    }
    for (const list of byPage.values()) {
      try {
        const found = await sampleFor(list[0].page, list.map((c) => lineBox(c.line)));
        list.forEach((c, i) => colors.set(`${c.page.key}:${c.line.id}`, found[i]));
      } catch { /* black on white */ }
    }
    const views = new Map();
    for (const c of changes) if (!views.has(c.page.key)) views.set(c.page.key, await getLines(c.page));
    apply((ps) => {
      let next = ps;
      for (const c of changes) {
        const page = next.find((p) => p.key === c.page.key);
        if (!page) continue;
        const existing = (page.marks || []).find((m) => m.type === 'edit' && m.lineId === c.line.id);
        next = existing
          ? updateMark(next, page.key, existing.id, { text: c.text })
          : addMark(next, page.key, withCreated(editMark(c.line, c.text, { ...(colors.get(`${page.key}:${c.line.id}`) || {}), view: views.get(page.key)?.view, others: views.get(page.key)?.lines })));
      }
      return next;
    }, true);
    toast(`Replaced ${changes.length} line${changes.length === 1 ? '' : 's'} · Undo takes them all back`);
  };
  const setFormValue = (src) => (field, value) => setFormValues((fv) => ({ ...fv, [src]: { ...fv[src], [field]: value } }));
  const saveNote = () => {
    const n = noteEdit;
    setNoteEdit(null);
    if (!n) return;
    if (!n.text.trim()) {
      if (n.isNew) { setHistory((h) => h.slice(0, -1)); setFuture(clearedFuture.current); setPages((ps) => removeMark(ps, n.key, n.id)); }
      return;
    }
    if (!n.isNew) record(pages);
    setPages((ps) => updateMark(ps, n.key, n.id, { text: n.text }));
  };

  const pick = (e, i) => {
    const key = pages[i].key;
    if (e.shiftKey && anchor.current !== null) {
      const [a, b] = [Math.min(anchor.current, i), Math.max(anchor.current, i)];
      setSelected(pages.slice(a, b + 1).map((p) => p.key));
    } else if (e.metaKey || e.ctrlKey) {
      setSelected((s) => (s.includes(key) ? s.filter((k) => k !== key) : [...s, key]));
      anchor.current = i;
    } else {
      setSelected([key]);
      anchor.current = i;
    }
    setCurrent(i);
    requestJump();
  };

  /** Go to page i (status bar, search, bookmarks, keys): it becomes the current and only picked page, scrolled to. */
  const goTo = (i, { read = false } = {}) => {
    if (i < 0 || i >= pages.length) return;
    setCurrent(i);
    requestJump();
    setSelected([pages[i].key]);
    anchor.current = i;
    if (read) setView('read');
  };
  /* Continuous scroll (PH-228). Only pages in or next to the view get a canvas and a markup layer (`win`); the
     rest are placeholders of their real size. The current page follows the scroll; a change of page from anywhere
     else (page box, thumbnails, search, bookmarks, keys, Undo) scrolls to it. */
  const [win, setWin] = useState(null); // { from, to } pages drawn; null until the view is measured
  const shown = useRef({ i: -1, key: null }); // the current page the scroll position already shows
  const forceJump = useRef(false);
  const [jumpTick, setJumpTick] = useState(0);
  function requestJump() { forceJump.current = true; setJumpTick((t) => t + 1); }
  const quietUntil = useRef(0); // the scroll a jump causes doesn't pick a new current page
  const topAnchor = useRef(null); // { key, fy } the page at the top of the view, held through re-layouts
  const scrollFrame = useRef(0);
  const slotEl = (key) => viewBox.current?.querySelector(`[data-mk-pdf-key="${key}"]`);
  // Single page (PH-235) shows only the current page: the scroll can't pick another one.
  const singleRef = useRef(false);
  singleRef.current = view === 'read' && layout === 'single';
  // Turning the page in Single page hides the old one: the page being worked on and any pick on it go with it.
  useEffect(() => {
    if (!singleRef.current) return;
    const key = pages[current]?.key;
    if (activeRef.current && activeRef.current !== key) setActiveKey(null);
    setMarkSel((id) => (id && !(pages[current]?.marks || []).some((m) => m.id === id) ? null : id));
  }, [current, layout]);
  const readScroll = (pickCurrent) => {
    if (singleRef.current) return;
    const el = viewBox.current;
    if (!el || !el.clientHeight) return; // not laid out (hidden, or a test without layout): draw the current page only
    const els = Array.from(el.querySelectorAll('[data-mk-pdf-slot]'));
    if (!els.length) return;
    const slots = els.map((x) => ({ top: x.offsetTop, height: x.offsetHeight }));
    // The part of the view on screen: all of it, unless a host page lets it grow taller than the window.
    const r = el.getBoundingClientRect?.();
    const winH = window.innerHeight || 0;
    const cut = r && winH && r.height > winH ? Math.max(0, -r.top) : 0;
    const seen = r && winH && r.height > winH ? Math.max(1, Math.min(el.clientHeight - cut, winH - Math.max(0, r.top))) : el.clientHeight;
    const got = scrollWindow(slots, el.scrollTop + cut, seen, 1);
    setWin((w) => (w && w.from === got.from && w.to === got.to ? w : { from: got.from, to: got.to }));
    // The page last clicked has scrolled out of reach: the page being worked on goes back to the current one.
    const act = activeRef.current;
    if (act && !els.slice(got.from, got.to + 1).some((x) => x.dataset.mkPdfKey === act)) setActiveKey(null);
    const at = scrollWindow(slots, el.scrollTop, 1, 0).from;
    topAnchor.current = { key: els[at].dataset.mkPdfKey, fy: (el.scrollTop - slots[at].top) / (slots[at].height || 1) };
    if (!pickCurrent || Date.now() < quietUntil.current) return;
    // Scrolled to the very end: the last page is current, even when several short pages show whole.
    const i = el.scrollHeight && cut === 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 2 ? els.length - 1 : got.current;
    const key = els[i]?.dataset.mkPdfKey;
    if (!key || i === shown.current.i) return;
    shown.current = { i, key };
    setCurrent(i);
    setSelected((sl) => (sl.length <= 1 ? [key] : sl));
    anchor.current = i;
  };
  const onViewScroll = () => {
    if (scrollFrame.current) return;
    scrollFrame.current = requestAnimationFrame(() => { scrollFrame.current = 0; readScroll(true); });
  };
  useEffect(() => {
    // A host page that scrolls the workbench as a whole moves the pages too.
    const onWin = () => onViewScroll();
    window.addEventListener('scroll', onWin, { passive: true });
    return () => { window.removeEventListener('scroll', onWin); cancelAnimationFrame(scrollFrame.current); };
  }, []);
  const layoutKey = pages.map((p) => `${p.key}:${p.rotate}`).join(',');
  useLayoutEffect(() => {
    const el = viewBox.current;
    if (view !== 'read' || !el) { shown.current = { i: -1, key: null }; topAnchor.current = null; return; }
    const key = pages[current]?.key;
    const quiet = () => { quietUntil.current = Date.now() + 150; };
    if (forceJump.current || current !== shown.current.i || key !== shown.current.key) {
      // A jump: the page's top edge goes to the top of the view.
      forceJump.current = false;
      zoomAnchor.current = null;
      const s = key && slotEl(key);
      if (s) { el.scrollTop = Math.max(0, s.offsetTop - PAGE_GAP / 2); quiet(); }
      shown.current = { i: current, key };
    } else if (zoomAnchor.current) {
      // A zoom: the point under the cursor (or the middle) stays put.
      const a = zoomAnchor.current;
      zoomAnchor.current = null;
      const s = slotEl(a.key);
      if (s) {
        el.scrollLeft = s.offsetLeft + a.fx * s.offsetWidth - a.cx;
        el.scrollTop = s.offsetTop + a.fy * s.offsetHeight - a.cy;
        quiet();
      }
    } else if (topAnchor.current) {
      // Anything else that changes sizes (shapes read, panel opened, page turned): keep the same place.
      const s = slotEl(topAnchor.current.key);
      const y = s ? s.offsetTop + topAnchor.current.fy * s.offsetHeight : null;
      if (y !== null && Math.abs(el.scrollTop - y) > 1) { el.scrollTop = y; quiet(); }
    }
    readScroll(false);
  }, [current, jumpTick, view, zoom, availWidth, availHeight, shapesVersion, layoutKey, layout]);
  /* ⌘+wheel and trackpad pinch (a wheel event with ctrlKey) zoom around the cursor; Safari's pinch comes as gesture
     events. Held back from the browser only inside the workbench; wheel steps are gathered into one zoom a frame. */
  const pinch = useRef({ factor: 1, at: null, frame: 0, base: 100 });
  const pinchZoom = useRef(null);
  const nowPercent = () => percentOf(pages[current] || pages[0] || { rotate: 0 });
  /** Zoom to `percent`; false when that rounds to no change yet (the caller keeps gathering). */
  pinchZoom.current = (percent, at) => {
    if (view !== 'read') return true;
    const now = nowPercent();
    const next = clampZoom(percent);
    if (next !== now) zoomTo(next, at);
    return next !== now || next !== Math.round(percent);
  };
  const pinchStart = useRef(null);
  pinchStart.current = nowPercent;
  useEffect(() => {
    const el = root.current;
    if (!el) return undefined;
    const inView = (e) => !!e.target?.closest?.('.mk-pdf-view');
    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (!inView(e)) return;
      const p = pinch.current;
      const dy = Math.max(-50, Math.min(50, e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY));
      p.factor *= Math.exp(-dy * 0.0045); // a wheel notch is about 1.25×; a pinch sends many small steps
      p.at = { x: e.clientX, y: e.clientY };
      if (!p.frame) {
        p.frame = requestAnimationFrame(() => {
          p.frame = 0;
          if (pinchZoom.current(pinchStart.current() * p.factor, p.at)) p.factor = 1;
        });
      }
    };
    const onGestureStart = (e) => { e.preventDefault(); pinch.current.base = pinchStart.current(); };
    const onGestureChange = (e) => {
      e.preventDefault();
      if (!inView(e) || !e.scale) return;
      const p = pinch.current;
      p.target = p.base * e.scale;
      p.at = { x: e.clientX, y: e.clientY };
      if (!p.frame) {
        p.frame = requestAnimationFrame(() => { p.frame = 0; pinchZoom.current(p.target, p.at); });
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart);
    el.addEventListener('gesturechange', onGestureChange);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      cancelAnimationFrame(pinch.current.frame);
      pinch.current.frame = 0;
    };
  }, [pages.length > 0]);

  /** A press or focus inside page i makes it the page being worked on (without scrolling to it). */
  const activate = (i) => {
    const key = pages[i]?.key;
    if (!key) return;
    if (key !== activeKey) { setActiveKey(key); setMarkSel(null); }
    if (i === current) return;
    shown.current = { i, key };
    setCurrent(i);
    setSelected((sl) => (sl.length <= 1 ? [key] : sl));
    anchor.current = i;
  };

  /* Comments panel (PH-229): a click goes to the mark's page, picks the mark with the Select tool, scrolls it into
     the middle of the view once its page's layer has drawn it, and puts focus on that layer (so ⌫ and the arrows
     act on it). */
  const reveal = useRef(null);
  const pickMark = (i, id) => {
    const key = pages[i]?.key;
    if (!key) return;
    goTo(i, { read: true });
    setTool('select');
    setPlacing(null);
    setActiveKey(key);
    setMarkSel(id);
    reveal.current = { id, tries: 0 };
    if (narrow()) setPanel(null);
    setRevealTick((n) => n + 1);
  };
  const [revealTick, setRevealTick] = useState(0);
  useEffect(() => {
    let timer;
    const look = () => {
      const r = reveal.current;
      if (!r) return;
      const el = root.current?.querySelector(`[data-mk-mark="${String(r.id).replace(/["\\]/g, '')}"]`);
      if (el) {
        reveal.current = null;
        quietUntil.current = Date.now() + 150;
        // Scroll the page view only (not the host page): the mark to the middle of it.
        const view = viewBox.current;
        if (view) {
          const vr = view.getBoundingClientRect();
          const er = el.getBoundingClientRect();
          view.scrollTop += er.top + er.height / 2 - (vr.top + vr.height / 2);
          view.scrollLeft += Math.min(0, er.left - vr.left) + Math.max(0, er.right - vr.right);
        }
        el.closest('.mk-pdf-layer')?.focus({ preventScroll: true });
        return;
      }
      r.tries += 1;
      if (r.tries < 40) timer = setTimeout(look, 50); else reveal.current = null;
    };
    timer = setTimeout(look, 0);
    return () => clearTimeout(timer);
  }, [revealTick]);
  const deleteFromList = (id) => {
    removeMarkById(id);
    if (markSel === id) setMarkSel(null);
  };
  // The picked mark, for the tool strip's shape options.
  const selectedMark = markSel ? pages.find((p) => p.key === focusKey)?.marks?.find((m) => m.id === markSel)
    || pages.flatMap((p) => p.marks || []).find((m) => m.id === markSel) : null;
  /** Change the picked shape's stroke, width or fill (one undo step each). */
  const styleMark = (patch) => {
    const page = latest.current.find((p) => (p.marks || []).some((m) => m.id === markSel));
    if (!page) return;
    const e = editFor(page.key);
    e.begin();
    // A line's box is padded by its width (picking and box select use it).
    e.patch(markSel, (m) => ({
      ...m, ...patch,
      ...(m.pts && 'width' in patch ? { box: lineBounds(m.pts, patch.width, m.shape === 'arrow') } : null),
      // A text box or callout is measured again for its new text size, by its page's layer (PH-236).
      ...((m.type === 'text' || m.shape === 'callout') && 'size' in patch ? { refit: true } : null),
    }));
  };
  const deleteSelected = () => { removeMarkById(markSel); setMarkSel(null); };
  /** Read view layout from the status bar: Single page, Continuous, or the Pages grid. */
  const pickLayout = (l) => {
    if (l === 'grid') { setView('pages'); return; }
    setLayoutState(l);
    writePref(LAYOUT_PREF, l === 'single' ? { layout: 'single' } : null);
    setView('read');
    requestJump();
  };
  const toggleProps = () => setPropsOpen((o) => { writePref(PROPS_PREF, o ? { open: false } : null); return !o; });
  /** Side panel width (desktop only; phones get a drawer), dragged or arrowed on its edge and remembered per panel. */
  const widthOfPanel = (p) => clampPanel(panelW[p] || panelDefault(p));
  const setPanelWidth = (p, w, save) => setPanelW((cur) => {
    const next = { ...cur, [p]: clampPanel(w) };
    if (save) writePref(PANEL_PREF, next);
    return next;
  });
  /* The drag sizes the panel directly (no re-render, so thumbnails don't redraw every pixel) and keeps the width on
     release. Pointer capture ties the drag to the edge: listeners go with it, and a cancelled touch ends the drag. */
  const startResize = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const p = panel;
    const edge = e.currentTarget;
    const aside = edge.parentElement;
    const x0 = e.clientX;
    const w0 = widthOfPanel(p);
    let w = w0;
    edge.setPointerCapture?.(e.pointerId);
    const move = (ev) => { w = clampPanel(w0 + ev.clientX - x0); aside.style.width = `${w}px`; };
    const end = () => {
      edge.removeEventListener('pointermove', move);
      edge.removeEventListener('pointerup', end);
      edge.removeEventListener('pointercancel', end);
      setPanelWidth(p, w, true);
    };
    edge.addEventListener('pointermove', move);
    edge.addEventListener('pointerup', end);
    edge.addEventListener('pointercancel', end);
  };
  const resizeKey = (e) => {
    const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    setPanelWidth(panel, widthOfPanel(panel) + step, true);
  };

  /** A jump from the side panel; on a phone the drawer closes so the page shows. */
  const jumpFromPanel = (i) => { goTo(i, { read: true }); if (narrow()) closePanel(); };
  // In the Pages grid the Pages panel isn't shown (the grid is the pages), so its icon goes back to Read view.
  const togglePanel = (p) => {
    if (p === 'pages' && view === 'pages') { setView('read'); setPanel('pages'); return; }
    setPanel((cur) => (cur === p ? null : p));
  };
  /** Close the panel and put focus back on its rail icon, so the workbench keys keep working. */
  const closePanel = () => {
    const was = panel;
    setPanel(null);
    setTimeout(() => root.current?.querySelector(`[data-mk-pdf-panel="${was}"]`)?.focus(), 0);
  };
  const [searchQ, setSearchQ] = useState(''); // kept while other panels are open

  /* Keys work only inside the workbench, so the host page keeps its own scrolling and shortcuts.
     ←/→ (↑/↓) change page, Shift adds to the pick, Alt moves the page; Space toggles; ⌘A picks all
     and Delete removes (both only with a page focused); ⌘Z undoes, ⇧⌘Z / ⌘Y redo; ⌘P prints; ⌘+ / ⌘− / ⌘0 zoom. */
  const onKeyDown = (e) => {
    if (!pages.length || dialog || stampKind || opening) return;
    const t = e.target;
    // Esc closes the phone drawer (after a search box has used it to clear itself).
    if (e.key === 'Escape' && !e.defaultPrevented && panel && narrow() && t?.closest?.('.mk-pdf-panel')) { e.preventDefault(); closePanel(); return; }
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    // ⌘P prints and ⌘+ / ⌘− / ⌘0 zoom the page, from anywhere in the workbench (the browser's own are held back here only).
    if (mod && !e.altKey && k === 'p') { e.preventDefault(); if (!reading) setDialog('print'); return; }
    if (mod && !e.altKey && view === 'read' && (k === '=' || k === '+' || k === '-' || k === '_' || k === '0')) {
      e.preventDefault();
      if (k === '0') zoomTo('fit'); else zoomBy(k === '-' || k === '_' ? -1 : 1);
      return;
    }
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.closest?.('[data-mk-field]'))) return;
    const inList = !!t?.closest?.('[role=listbox]');
    if (mod && ((k === 'z' && e.shiftKey) || (k === 'y' && !e.shiftKey))) { e.preventDefault(); redo(); return; }
    if (mod && k === 'z') { e.preventDefault(); undo(); return; }
    // A thumbnail's ⋯ menu (PH-232) keeps its own keys.
    if (t?.closest?.('.mk-menu-wrap')) return;
    // From the page itself (no mark picked; a picked mark takes the arrows to nudge): ←/→ and PageUp/PageDown turn pages.
    if (!mod && !e.altKey && view === 'read' && t?.closest?.('.mk-pdf-view') && !markSel
      && ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'].includes(e.key)) {
      e.preventDefault();
      goTo(current + (e.key === 'ArrowRight' || e.key === 'PageDown' ? 1 : -1));
      return;
    }
    if (!inList) return;
    // The context-menu key or Shift+F10 opens the focused page's ⋯ menu.
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      const at = Number(t.closest?.('[data-mk-pdf-pos]')?.dataset.mkPdfPos);
      openThumbMenu(Number.isInteger(at) ? at : current);
      return;
    }
    if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); setSelected(pages.map((p) => p.key)); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); if (view === 'read' && markSel) { removeMarkById(markSel); setMarkSel(null); } else remove(); return; }
    if (e.key === ' ') {
      e.preventDefault();
      const key = pages[current].key;
      setSelected((s) => (s.includes(key) ? s.filter((k) => k !== key) : [...s, key]));
      return;
    }
    const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
    const fwd = e.key === 'ArrowRight' || e.key === 'ArrowDown';
    if (!back && !fwd) return;
    e.preventDefault();
    if (e.altKey) { move(current, current + (fwd ? 1 : -1)); return; }
    const next = Math.max(0, Math.min(pages.length - 1, current + (fwd ? 1 : -1)));
    if (e.shiftKey) {
      if (anchor.current === null) anchor.current = current;
      const [a, b] = [Math.min(anchor.current, next), Math.max(anchor.current, next)];
      setSelected(pages.slice(a, b + 1).map((p) => p.key));
    } else {
      setSelected([pages[next].key]);
      anchor.current = next;
    }
    setCurrent(next);
  };

  // Keep the current thumbnail in view, and move focus to it when focus is already in the list.
  useEffect(() => {
    const el = root.current?.querySelector(`[data-mk-pdf-pos="${current}"]`);
    el?.scrollIntoView?.({ block: 'nearest' });
    if (el && root.current.querySelector('[role=listbox]')?.contains(document.activeElement)) el.focus();
  }, [current, view, pages, panel]);

  const drag = useRef(null);
  const [over, setOver] = useState(null);
  const thumbs = useMemo(() => pages.map((p, i) => ({ p, i })), [pages]);
  const thumbWidth = view === 'read' ? (narrow() ? 120 : widthOfPanel('pages') - 76) : 168;
  const doc = (p) => docs.current.get(p.src);

  const fileInput = (ref, onPick, multiple) => (
    <input ref={ref} type="file" accept=".pdf,application/pdf,image/jpeg,image/png" multiple={multiple} hidden
      onChange={(e) => { const l = Array.from(e.target.files || []); e.target.value = ''; onPick(l); }} />
  );

  const notKept = keepStore && keepError && (
    <Banner tone="warning">Work isn’t being kept in this browser (storage is full or blocked). The page still works; download to keep your changes.</Banner>
  );

  if (!pages.length) {
    return (
      <div className={cx('mk-pdf', 'mk-pdf-empty', fill && 'mk-pdf-fill', className)}>
        {error && <Banner>{error}</Banner>}
        {notKept}
        <FileDrop accept={ACCEPT} maxSize={maxSize} multiple label={opening ? 'Opening…' : 'Open PDF'} disabled={opening}
          hint={`Drop PDFs or photos of documents (they are merged) · up to ${formatBytes(maxSize)} · nothing is uploaded${keeping ? '; kept in this browser until you remove it' : ''}`}
          onFiles={openFiles} onReject={(r) => toast.error(`${r[0].file.name}: ${r[0].reason}`)} />
        <div className="mk-pdf-empty-more">
          <Button variant="ghost" size="sm" icon={CombineIcon} onClick={() => setDialog('combine')} disabled={opening}>Combine files…</Button>
        </div>
        {keepStore && <RecentFiles items={recent} onOpen={openRecent} onRemove={removeRecent} onClearAll={clearRecent} disabled={opening} />}
        <CombineDialog open={dialog === 'combine'} onClose={() => setDialog(null)} docOpen={false} currentPage={1} maxSize={maxSize}
          countPages={countPages} onCombine={combine} />
        <PasswordPrompt ask={pwAsk} />
      </div>
    );
  }

  const sel = new Set(selected);
  const none = !selected.length;
  const cur = pages[current] || pages[0];
  // The page being worked on (last clicked, else the current one): the OCR banner and tool strip speak about it.
  const workPos = Math.max(0, pages.findIndex((p) => p.key === focusKey));
  const work = pages[workPos] || cur;
  const formFields = files.reduce((n, f) => n + (f.fields || 0), 0) + fieldCount(pages);
  const suggestOn = view === 'read' && suggest && pages.some((p) => p.key === suggest.key) ? suggest : null;
  const marksTotal = markCount(pages);
  const busy = opening || !!reading;
  const unread = unreadScans(pages);
  // PH-234: changes when a deletion or redaction is added or undone, so Smart Tools drops answers that may quote it.
  const removalKey = pages.flatMap((p) => (p.marks || []).filter(isRemoval).map((m) => m.id)).join(',');
  const pickTool = (t) => { setTool(t); setMarkSel(null); setPlacing(null); };
  const fmtMark = view === 'read' && tool === 'select' ? selectedMark : null;
  const fmtSections = formatSections(fmtMark, styleMark);
  const fmtDelete = fmtMark?.type === 'field' ? 'Delete field' : 'Delete';
  const ribbon = {
    view, setView, tool, setTool: pickTool, busy,
    onSign: (k) => setSignKind(k), onFind: () => setFindOpen(true),
    canRead: !!ocr, unread: unread.length, readScans: () => readPages(unread),
    none, rotate, remove, extract, split: () => setDialog('split'), compress: () => setDialog('compress'),
    moveEarlier: () => move(current, current - 1), moveLater: () => move(current, current + 1),
    canEarlier: current > 0, canLater: current < pages.length - 1, pageCount: pages.length,
    insert: () => addInput.current?.click(), exportAs: setExportKind, print: () => setDialog('print'),
    // The preview is drawn on the Read view's pages, so the Stamp dialog opens there.
    detectFields: findFields, stamp: (k) => { setView('read'); setStampKind(k); },
    // PH-232 page tools.
    combine: () => setDialog('combine'), blank: () => openPageDialog('blank'), duplicate: () => duplicate(ribbonKeys()),
    replace: () => openPageDialog('replace', current, ribbonKeys()), resize: () => openPageDialog('resize', current, ribbonKeys()),
    crop: () => { setView('read'); pickTool(view === 'read' && tool === 'crop' ? 'select' : 'crop'); },
    // PH-233.
    protect: () => setDialog('protect'), unprotect: () => setDialog('unprotect'), isProtected: !!protect,
    // PH-234: Smart Tools, only when the app passes `ai`.
    ai: !!ai, smart: (m) => setSmartMode(m),
    // PH-236: the Format tab for the picked item, and the Properties panel toggle (wide screens).
    format: fmtMark && { key: fmtMark.id, name: markName(fmtMark), sections: fmtSections, onDelete: deleteSelected, deleteLabel: fmtDelete },
    props: isWide && view === 'read' ? { open: propsOpen, onToggle: toggleProps } : null,
    fieldsOnly: fieldsOnly && signers ? { signers, signer, setSigner } : null,
  };
  // What the pages show: the applied stamps, with the one being set up in the dialog in place of the one it edits.
  const shownStamps = stampKind && stampDraft ? [...stamps.filter((x) => x.id !== stampDraft.id), stampDraft] : stamps;
  const stampItems = shownStamps.length ? stampPlan(shownStamps, pages.length, { file: name }) : null;
  const panelLabel = PANELS.find((p) => p.value === panel)?.label;
  const showPanel = panel && !(panel === 'pages' && view === 'pages'); // the grid already shows the pages

  /** A thumbnail's ⋯ menu (PH-232): page tools for that page, or for the picked pages when it is one of them. */
  const thumbMenu = (i) => {
    const keys = keysAt(i);
    const n = keys.length;
    const what = n > 1 ? `${n} pages` : `page ${i + 1}`;
    return [
      { label: 'Insert blank page…', icon: BlankPageIcon, onClick: () => openPageDialog('blank', i), disabled: busy },
      { label: 'Insert PDF after this page…', icon: AddIcon, onClick: () => { setCurrent(i); addInput.current?.click(); }, disabled: busy },
      { label: `Duplicate ${what}`, icon: DuplicateIcon, onClick: () => duplicate(keys), disabled: busy },
      { label: `Replace ${what}…`, icon: ReplaceIcon, onClick: () => openPageDialog('replace', i), disabled: busy },
      'sep',
      { label: `Rotate ${what} left`, icon: RotateLeftIcon, onClick: () => rotate(-90, keys) },
      { label: `Rotate ${what} right`, icon: RotateRightIcon, onClick: () => rotate(90, keys) },
      // Keeps the picked pages, so the strip's "Picked pages" can crop them.
      { label: 'Crop…', icon: CropIcon, onClick: () => { setCurrent(i); requestJump(); setView('read'); pickTool('crop'); }, disabled: busy },
      { label: 'Resize…', icon: ResizeIcon, onClick: () => openPageDialog('resize', i), disabled: busy },
      'sep',
      { label: 'Move earlier', icon: LeftIcon, onClick: () => move(i, i - 1), hidden: n > 1, disabled: i === 0 },
      { label: 'Move later', icon: RightIcon, onClick: () => move(i, i + 1), hidden: n > 1, disabled: i === pages.length - 1 },
      { label: `Extract ${what}`, icon: ExtractIcon, onClick: () => extract(keys), disabled: busy },
      { label: `Delete ${what}`, icon: DeleteIcon, danger: true, onClick: () => removeKeys(keys), disabled: n >= pages.length },
    ];
  };
  /** Open thumbnail i's ⋯ menu (right-click, the context-menu key, Shift+F10). */
  function openThumbMenu(i) {
    setTimeout(() => {
      const b = root.current?.querySelector(`[data-mk-pdf-pos="${i}"] [data-mk-thumbmenu]`);
      // Already open (the context-menu key also fires contextmenu): leave it open.
      if (b && b.getAttribute('aria-expanded') !== 'true') b.click();
    }, 0);
  }
  const thumbArt = (p, i) => {
    const label = `Page ${i + 1}`;
    const fr = frameOf(p, false);
    if (fr.plain) return <PageCanvas doc={doc(p)} index={p.index} rotate={p.rotate} width={thumbWidth} label={label} />;
    // Cropped or resized: the kept part, placed on the new paper.
    return (
      <span className="mk-pdf-paper mk-pdf-framed" style={{ aspectRatio: `1 / ${fr.aspect}` }}>
        <span className="mk-pdf-framed-in" style={{ left: `${fr.box.x * 100}%`, top: `${fr.box.y * 100}%`, width: `${fr.box.w * 100}%`, height: `${fr.box.h * 100}%` }}>
          <PageCanvas doc={doc(p)} index={p.index} rotate={p.rotate} width={Math.round(thumbWidth * fr.box.w)} clip={fr.crop} label={label} />
        </span>
      </span>
    );
  };

  const thumbList = (cls) => (
    <div className={cls} role="listbox" aria-label="Pages" aria-multiselectable="true">
      {thumbs.map(({ p, i }) => (
        <div key={p.key} role="option" aria-selected={sel.has(p.key)} tabIndex={i === current ? 0 : -1}
          data-mk-pdf-pos={i} draggable
          className={cx('mk-pdf-thumb', sel.has(p.key) && 'mk-pdf-sel', i === current && 'mk-pdf-cur', over === i && 'mk-pdf-over')}
          onClick={(e) => { pick(e, i); if (view === 'read' && narrow() && !e.shiftKey && !e.metaKey && !e.ctrlKey) closePanel(); }}
          onContextMenu={(e) => { e.preventDefault(); openThumbMenu(i); }}
          onDoubleClick={() => { setCurrent(i); setView('read'); }}
          onDragStart={(e) => { drag.current = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); }}
          onDragOver={(e) => { if (drag.current === null) return; e.preventDefault(); setOver(i); }}
          onDragLeave={() => setOver((o) => (o === i ? null : o))}
          onDragEnd={() => { drag.current = null; setOver(null); }}
          onDrop={(e) => {
            e.preventDefault();
            const from = drag.current;
            drag.current = null; setOver(null);
            if (from !== null && from !== i) { move(from, i); toast(`Page moved to ${i + 1}`); }
          }}>
          {thumbArt(p, i)}
          <span className="mk-pdf-num">{i + 1}{(p.crop || p.fit) && <span className="mk-pdf-num-tag">{p.fit ? ' · resized' : ' · cropped'}</span>}</span>
          {/* The menu's clicks stay here: they mustn't pick the page or close the phone drawer. */}
          {!fieldsOnly && <span className="mk-pdf-thumbmenu" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.stopPropagation()}>
            <MenuButton label={<MoreIcon />} ariaLabel={`Page ${i + 1} actions`} caret={false} variant="ghost" size="sm" fixed
              items={thumbMenu(i)} buttonProps={{ tabIndex: i === current ? 0 : -1, 'data-mk-thumbmenu': '', draggable: false }} />
          </span>}
        </div>
      ))}
    </div>
  );

  return (
    <div ref={root} className={cx('mk-pdf', 'mk-pdf-app', fill && 'mk-pdf-fill', className)} data-docs={docsVersion} onKeyDown={onKeyDown}>
      {fileInput(openInput, openFiles, true)}
      {fileInput(addInput, addFiles, true)}
      <div className="mk-pdf-top">
        <div className="mk-pdf-qat" role="toolbar" aria-label="Quick access">
          {!fieldsOnly && <Button variant="ghost" size="sm" icon={OpenIcon} label="Open…" onClick={() => openInput.current?.click()} disabled={busy} />}
          {!fieldsOnly && <Button variant="ghost" size="sm" icon={PrintIcon} label="Print…" title="Print (⌘P)" onClick={() => setDialog('print')} disabled={busy} />}
          <Button variant="ghost" size="sm" icon={UndoIcon} label="Undo" title="Undo (⌘Z)" onClick={undo} disabled={!history.length} />
          <Button variant="ghost" size="sm" icon={RedoIcon} label="Redo" title="Redo (⇧⌘Z)" onClick={redo} disabled={!future.length} />
        </div>
        <div className="mk-pdf-doc">
          <PdfFileIcon className="mk-pdf-doc-icon" />
          <div className="mk-pdf-title" title={files.map((f) => f.name).join(', ')}>
            {title && <span className="mk-pdf-apptitle">{title}</span>}
            <b className="mk-pdf-name">{name}</b>
            <span className="mk-pdf-file">
              {files.length > 1 ? `+ ${files.length - 1} more · ` : ''}{pages.length} page{pages.length === 1 ? '' : 's'}
              {formFields > 0 && ` · ${formFields} form field${formFields === 1 ? '' : 's'}`}
              {marksTotal > 0 && ` · ${marksTotal} mark${marksTotal === 1 ? '' : 's'}`}
            </span>
          </div>
          {protectInfo && (
            <button type="button" className={cx('mk-pdf-lock', protectInfo.needsPasswords && 'mk-pdf-lock-warn')} onClick={() => setDialog('protect')}
              title={protectInfo.needsPasswords ? 'Downloads are set to be protected: enter the passwords again' : `Downloads are protected (${protectInfo.method}). Click to change or remove.`}>
              <LockIcon /> {protectInfo.needsPasswords ? 'Passwords needed' : 'Protected'}
            </button>
          )}
        </div>
        <div className="mk-pdf-acts">
          {fieldsOnly ? (
            <>
              {fieldsOnly.onCancel && <Button variant="secondary" size="sm" onClick={fieldsOnly.onCancel} disabled={busy}>{fieldsOnly.cancelLabel || 'Cancel'}</Button>}
              <Button size="sm" onClick={() => fieldsOnly.onSave?.(exportFields(pages), { pages: pages.length })} disabled={busy || !pages.length}>
                {fieldsOnly.saveLabel || 'Save fields'}
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" size="sm" icon={CloseIcon} label={keeping ? 'Close PDF (kept in Recent files)' : 'Close PDF'} onClick={closeDoc} disabled={busy} />
              <Button variant="secondary" size="sm" icon={AddIcon} onClick={() => addInput.current?.click()} disabled={busy}>Add PDF</Button>
              <Button size="sm" icon={DownloadIcon} onClick={download} loading={opening}>Download</Button>
            </>
          )}
        </div>
      </div>
      <Ribbon a={ribbon} />
      <MarkTools tool={tool} view={view} opts={opts} setOpts={setOpts}
        selectedMark={view === 'read' ? selectedMark : null}
        placing={placing} onCancelPlace={() => setPlacing(null)}
        hasForm={formFields > 0 && !fieldsOnly} lockForms={lockForms} setLockForms={setLockForms} fieldsOnly={!!fieldsOnly}
        lineCount={lineCounts[focusKey] ?? null} onFind={() => setFindOpen(true)} canRead={!!ocr}
        turnedRead={!!work && !!ocrRef.current.get(`${work.src}:${work.index}`)?.rotate}
        suggest={suggestOn && { count: suggestOn.items.length, page: pages.findIndex((p) => p.key === suggestOn.key) + 1 }}
        onAcceptAll={acceptAll} onRejectAll={() => setSuggest(null)}
        crop={cropping && {
          has: !!cropDraft, picked: selected.length, busy,
          canClear: !!pages.find((p) => p.key === (cropDraft?.key || focusKey))?.crop,
          onApply: (scope) => run(() => applyCrop(scope)), onClear: clearCrop, onDone: () => pickTool('select'),
        }} />
      {error && <Banner>{error}</Banner>}
      {notKept}
      <div className="mk-sr-only" aria-live="polite">{announce}</div>
      {view === 'read' && ocr && work && (
        <OcrBanner pageNumber={workPos + 1} reading={reading}
          scanned={scanKeys?.has(`${work.src}:${work.index}`)}
          result={ocrRef.current.get(`${work.src}:${work.index}`)}
          unreadScans={unread.length}
          onRead={() => readPages([work])} onReadAll={() => readPages(unread)} onCancel={cancelReading}
          onReadAgain={() => readPages([work])} />
      )}
      <div className="mk-pdf-main">
        <div className="mk-pdf-siderail" role="toolbar" aria-label="Side panels" aria-orientation="vertical">
          {PANELS.map((p) => {
            const on = !!showPanel && panel === p.value;
            return (
              <Button key={p.value} variant="ghost" size="sm" icon={p.icon} aria-pressed={on} data-mk-pdf-panel={p.value}
                className={cx('mk-pdf-railbtn', on && 'mk-pdf-tool-on')} title={p.label} onClick={() => togglePanel(p.value)}>{p.label}</Button>
            );
          })}
        </div>
        {showPanel && (
          <aside className={cx('mk-pdf-panel', `mk-pdf-panel-${panel}`)} aria-label={panelLabel}
            style={narrow() ? undefined : { width: widthOfPanel(panel), '--mk-pdf-thumbw': `${widthOfPanel(panel) - 44}px` }}>
            <div className="mk-pdf-panel-resize" role="separator" aria-orientation="vertical" aria-label="Resize panel" tabIndex={0}
              aria-valuenow={widthOfPanel(panel)} aria-valuemin={PANEL_MIN} aria-valuemax={PANEL_MAX}
              onPointerDown={startResize} onKeyDown={resizeKey} />
            <div className="mk-pdf-panel-head">
              <span>{panelLabel}{panel === 'pages' && <span className="mk-pdf-panel-count">{pages.length}</span>}</span>
              <Button variant="ghost" size="xs" icon={CloseIcon} label="Close panel" onClick={closePanel} />
            </div>
            {panel === 'pages' && (
              <>
                <div className="mk-pdf-panel-acts" role="toolbar" aria-label="Picked pages">
                  <Button variant="ghost" size="sm" icon={RotateLeftIcon} label="Rotate picked pages left" disabled={none} onClick={() => rotate(-90)} />
                  <Button variant="ghost" size="sm" icon={RotateRightIcon} label="Rotate picked pages right" disabled={none} onClick={() => rotate(90)} />
                  <Button variant="ghost" size="sm" icon={DeleteIcon} label="Delete picked pages" disabled={none} onClick={remove} />
                  <Button variant="ghost" size="sm" icon={ExtractIcon} label="Extract picked pages" disabled={none || busy} onClick={() => extract()} />
                  <Button variant="ghost" size="sm" icon={AddIcon} label="Insert a PDF after this page" disabled={busy} onClick={() => addInput.current?.click()} />
                </div>
                {thumbList('mk-pdf-rail')}
              </>
            )}
            {panel === 'search' && (
              <div className="mk-pdf-panel-body">
                <SearchPanel q={searchQ} setQ={setSearchQ} pages={pages} getLines={getLines} onJump={jumpFromPanel}
                  unread={ocr ? unread.length : 0} onReadScans={ocr && !busy ? () => readPages(unread) : null} />
              </div>
            )}
            {panel === 'comments' && (
              <div className="mk-pdf-panel-body">
                <CommentsPanel pages={pages} selected={markSel} onPick={pickMark} onDelete={deleteFromList} />
              </div>
            )}
            {panel === 'bookmarks' && (
              <div className="mk-pdf-panel-body">
                <BookmarksPanel files={files} docFor={(id) => docs.current.get(id)} pages={pages} onJump={jumpFromPanel} />
              </div>
            )}
          </aside>
        )}
        {view === 'pages' ? thumbList('mk-pdf-grid') : (
          <div className="mk-pdf-view" ref={viewBox} onScroll={onViewScroll}
            onPointerDown={() => { if (showPanel && narrow()) setPanel(null); }}>
            <div className="mk-pdf-scroll">
              {pages.map((p, i) => {
                if (layout === 'single' && i !== current) return null;
                const w = widthOf(p);
                const h = heightOf(p);
                const drawn = i === current || (win && i >= win.from && i <= win.to);
                // PH-232: a cropped or resized page shows its kept part (on its new paper); the layers keep working
                // in the whole page's space, clipped to that part, so marks outside a crop are hidden, not lost.
                const fr = frameOf(p);
                const cw = w * fr.box.w;
                const ch = h * fr.box.h;
                const fullW = fr.plain ? w : cw / (fr.crop.r - fr.crop.l || 1);
                const layer = (lw) => (
                  <EditLayer key={`${p.key}-layer`} doc={doc(p)} page={p} width={lw} tool={cropping ? 'select' : tool} opts={opts}
                          active={p.key === focusKey}
                          placing={placing} onPlaced={() => { setPlacing(null); setTool('select'); }}
                          selected={markSel} onSelect={setMarkSel} edit={editFor(p.key)}
                          values={formValues[p.src]} setValue={setFormValue(p.src)}
                          onNote={(m, isNew) => setNoteEdit({ key: p.key, id: m.id, text: m.text || '', isNew })}
                          getLines={getLines} sampleFor={sampleFor} onLines={(n) => setLineCounts((c) => (c[p.key] === n ? c : { ...c, [p.key]: n }))}
                          linesVersion={`${ocrVersion}:${(p.marks || []).filter(isRemoval).map((m) => m.id).join(',')}`}
                          getImages={getImages} onTool={pickTool}
                          fieldValues={formValues[FIELD_VALUES]} setFieldValue={setFieldValue} takenNames={takenNames}
                          onSignField={(m) => signField(p.key, m)}
                          suggestions={suggestOn?.key === p.key ? suggestOn.items : null} onSuggestion={onSuggestion}
                          signers={fieldsOnly ? signers : null} signer={signer} />
                );
                const label = `Page ${i + 1} of ${pages.length}`;
                return (
                  <div key={p.key} className={cx('mk-pdf-slot', i === current && pages.length > 1 && 'mk-pdf-slot-cur')}
                    data-mk-pdf-slot={i} data-mk-pdf-key={p.key}
                    style={{ width: w, height: h, marginBottom: layout === 'single' ? 0 : PAGE_GAP }}>
                    {drawn && (
                      <div className={cx('mk-pdf-pagewrap', p.key === focusKey && 'mk-pdf-pagewrap-on', cropping && 'mk-pdf-cropping')}
                        style={{ width: w, ...(fr.plain ? null : { height: h }) }}
                        onPointerDownCapture={() => activate(i)} onFocusCapture={() => activate(i)}>
                        {fr.plain ? (
                          <>
                            <PageCanvas key={p.key} doc={doc(p)} index={p.index} rotate={p.rotate} width={w}
                              className="mk-pdf-big" label={label} forms />
                            <StampLayer doc={doc(p)} index={p.index} rotate={p.rotate} width={w} itemsFor={stampItems} n={i + 1} />
                            {layer(w)}
                          </>
                        ) : (
                          <>
                            <div className="mk-pdf-kept" style={{ left: fr.box.x * w, top: fr.box.y * h, width: cw, height: ch }}>
                              <PageCanvas key={p.key} doc={doc(p)} index={p.index} rotate={p.rotate} width={cw} clip={fr.crop}
                                className="mk-pdf-big" label={label} forms />
                              <div className="mk-pdf-whole" style={{ left: -fr.crop.l * fullW, top: -fr.crop.t * fullW * fr.full, width: fullW, height: fullW * fr.full }}>
                                {layer(fullW)}
                              </div>
                            </div>
                            <StampLayer doc={doc(p)} index={p.index} rotate={p.rotate} width={w} itemsFor={stampItems} n={i + 1} size={fr.out} />
                          </>
                        )}
                        {cropping && (
                          <CropLayer width={w} height={h} frac={cropFracOf(p)} draft={cropDraft?.key === p.key} pageLabel={`page ${i + 1}`}
                            onChange={(frac) => setCropDraft(frac ? { key: p.key, frac } : null)} />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {isWide && propsOpen && view === 'read' && (
          <PropsPanel mark={fmtMark} name={fmtMark ? markName(fmtMark) : ''} sections={fmtSections}
            onDelete={deleteSelected} deleteLabel={fmtDelete} busy={busy} onClose={toggleProps} />
        )}
      </div>
      <StatusBar current={current} total={pages.length} onGo={(i) => goTo(i)} selectedCount={selected.length} view={view}
        zoom={zoom} percent={percentOf(cur)} onZoom={zoomBy} onFit={() => zoomTo('fit')} onSetZoom={(z) => zoomTo(z)}
        layout={layout} onLayout={pickLayout} />
      <ExportDialog kind={exportKind} onClose={() => setExportKind(null)} selectedCount={selected.length} canRead={!!ocr}
        scansIn={(scope) => unreadScans(scope === 'selected' ? selectedInOrder(pages, selected) : pages).length}
        onExport={(o) => run(() => runExport(o))} />
      <FindReplace open={findOpen} onClose={() => setFindOpen(false)} pages={pages} getLines={getLines}
        onJump={(i) => goTo(i, { read: true })}
        onReplaceAll={replaceAll}
        onRevert={(key, id) => apply((ps) => removeMark(ps, key, id), true)} />
      <DownloadDialog open={dialog === 'download'} permanent={permanent} onClose={() => setDialog(null)}
        onDownload={() => run(downloadAll)} />
      <SignDialog open={!!signKind} kind={signKind || 'signature'} onClose={() => { signTarget.current = null; setSignKind(null); }}
        onPick={(sig) => { setSignKind(null); setMarkSel(null); if (signTarget.current) placeInField(sig); else setPlacing(sig); }} />
      <Modal open={!!noteEdit} onClose={saveNote} title="Note"
        footer={<>
          {noteEdit && !noteEdit.isNew && <Button variant="soft-danger" onClick={() => { const n = noteEdit; setNoteEdit(null); change(removeMark(pages, n.key, n.id)); setMarkSel(null); }}>Delete note</Button>}
          <Button onClick={saveNote}>Done</Button>
        </>}>
        <Textarea aria-label="Note text" autoFocus rows={4} value={noteEdit?.text || ''}
          onChange={(e) => setNoteEdit((n) => ({ ...n, text: e.target.value }))} placeholder="Shows as a comment in other PDF apps" />
      </Modal>
      <PrintDialog open={dialog === 'print'} onClose={() => setDialog(null)} current={current} total={pages.length}
        selectedCount={selected.length} removals={removals.redactions + removals.deletions} onPrint={printScope}
        onOpenTab={() => openPrinted()} />
      <StampDialog open={!!stampKind} kind={stampKind} stamps={stamps} total={pages.length} file={name}
        onApply={applyStamp} onRemove={removeStamp} onPreview={setStampDraft} onClose={() => { setStampKind(null); setStampDraft(null); }} />
      <CombineDialog open={dialog === 'combine'} onClose={() => setDialog(null)} docOpen currentPage={current + 1} maxSize={maxSize}
        countPages={countPages} onCombine={combine} />
      <BlankPageDialog open={dialog === 'blank'} onClose={() => setDialog(null)} currentPage={target.i + 1}
        currentSize={pages[target.i] ? outSize(geomOf(pages[target.i]), pages[target.i]) : null} onInsert={(o) => run(() => insertBlank(o))} />
      <ResizeDialog open={dialog === 'resize'} onClose={() => setDialog(null)} currentPage={target.i + 1} picked={target.keys.length}
        total={pages.length} onApply={(o) => run(() => resize(o))} />
      <ReplaceDialog open={dialog === 'replace'} onClose={() => setDialog(null)} targets={target.keys.length} maxSize={maxSize}
        onRead={readReplacement} onReplace={(ix) => run(() => replaceWith(ix))} onDiscard={discardReplace} />
      <SplitDialog open={dialog === 'split'} count={pages.length} onClose={() => setDialog(null)} onSplit={split} />
      <CompressDialog open={dialog === 'compress'} nowSize={{ bytes: totalSize, count: files.length }} scanCount={scanCount} onClose={() => setDialog(null)}
        onBuild={buildCompressed} onSave={(b) => run(() => save(b, `${baseName(name)} compressed.pdf`))} />
      <ProtectDialog open={dialog === 'protect'} current={protectInfo} onClose={() => setDialog(null)} onApply={applyProtect}
        onRemove={() => setDialog('unprotect')} />
      <UnprotectDialog open={dialog === 'unprotect'} needsPassword={!!fileLock} ownerOnly={!!fileLock && !fileLock.openPassword}
        onClose={() => setDialog(null)} check={checkRemove} onRemoved={removeProtect} />
      <PasswordPrompt ask={pwAsk} />
      {ai && (
        // A new document starts a new drawer (no chat, summary or matched car from the last one).
        <SmartTools key={files[0]?.id ?? 'none'} removalKey={removalKey} open={!!smartMode} mode={smartMode || 'summary'} onMode={setSmartMode} onClose={() => setSmartMode(null)} ai={ai}
          collect={collectText} file={name} canRead={!!ocr} busy={busy} onReadScans={() => readPages(unreadScans(latest.current))} />
      )}
    </div>
  );
}
