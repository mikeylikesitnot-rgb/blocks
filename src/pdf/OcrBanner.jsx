import { Button } from '../Button.jsx';
import { Badge } from '../Badge.jsx';

/*
 * Above the page in Read view: offers to read a scanned page (OCR), shows
 * progress with Cancel while reading, and how sure the reading was afterwards.
 */
export function OcrBanner({ pageNumber, scanned, result, unreadScans, reading, onRead, onReadAll, onCancel, onReadAgain }) {
  if (reading) {
    const pct = reading.total ? Math.round(((reading.done + (reading.part || 0)) / reading.total) * 100) : 0;
    return (
      <div className="mk-pdf-ocr">
        <div className="mk-pdf-ocr-text">
          <b>Reading page {Math.min(reading.done + 1, reading.total)} of {reading.total}…</b>
          <span>English · about 10 seconds a page · in this browser</span>
        </div>
        <div className="mk-pdf-ocr-bar" role="progressbar" aria-label="Reading" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <i style={{ width: `${pct}%` }} />
        </div>
        <Button variant="secondary" size="sm" onClick={onCancel}>Cancel</Button>
      </div>
    );
  }
  if (result) {
    const unsure = (result.textLines || result.lines).filter((l) => l.low).length;
    const turned = result.rotate && result.rotate % 360;
    return (
      <div className="mk-pdf-ocr mk-pdf-ocr-done">
        <div className="mk-pdf-ocr-text">
          <b>Page {pageNumber} was read · {Math.round(result.conf)}% sure</b>
          <span>{turned
            ? 'The download is searchable and export includes it. Edit text and Find & replace work on upright pages only.'
            : unsure
              ? `${unsure} line${unsure === 1 ? ' is' : 's are'} unsure: check names and numbers in Edit text.`
              : 'Search, copy and Edit text work on it; the download keeps the text.'}</span>
        </div>
        <Badge text="Searchable" tone="success" />
        <Button variant="ghost" size="sm" onClick={onReadAgain}>Read again</Button>
      </div>
    );
  }
  if (!scanned) return null;
  return (
    <div className="mk-pdf-ocr">
      <div className="mk-pdf-ocr-text">
        <b>Page {pageNumber} is a scan.</b>
        <span>Read it to make the text searchable, copyable and editable.</span>
      </div>
      <Button variant="secondary" size="sm" onClick={onRead}>Read this page</Button>
      {unreadScans > 1 && <Button size="sm" onClick={onReadAll}>Read all {unreadScans} scanned pages</Button>}
    </div>
  );
}
