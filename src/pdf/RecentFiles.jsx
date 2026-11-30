import { Button } from '../Button.jsx';
import { formatBytes } from '../Attachments.jsx';
import { timeAgo } from '../time.jsx';
import { CloseIcon, PdfFileIcon } from './icons.jsx';

/* PH-227: the documents kept in this browser, on the workbench's empty screen. A row reopens its document
   with its marks; Remove forgets one; Clear all (confirmed by the caller) forgets them all. */
export function RecentFiles({ items, onOpen, onRemove, onClearAll, disabled = false }) {
  if (!items?.length) return null;
  const now = new Date();
  return (
    <section className="mk-pdf-recent" aria-labelledby="mk-pdf-recent-h">
      <div className="mk-pdf-recent-head">
        <h3 id="mk-pdf-recent-h">Recent files</h3>
        <Button variant="ghost" size="sm" onClick={onClearAll} disabled={disabled}>Clear all</Button>
      </div>
      <ul className="mk-pdf-recent-list">
        {items.map((r) => (
          <li key={r.id} className="mk-pdf-recent-item">
            <button type="button" className="mk-pdf-recent-open" onClick={() => onOpen(r)} disabled={disabled}
              title={new Date(r.opened).toLocaleString()}>
              <PdfFileIcon className="mk-pdf-recent-icon" />
              <span className="mk-pdf-recent-text">
                <b className="mk-pdf-recent-name">{r.name}{r.files > 1 ? ` + ${r.files - 1} more` : ''}</b>
                <span className="mk-pdf-recent-meta">
                  {r.pages} page{r.pages === 1 ? '' : 's'} · {formatBytes(r.size)} · opened {timeAgo(r.opened, now)}
                </span>
              </span>
            </button>
            <Button variant="ghost" size="sm" icon={CloseIcon} label={`Remove ${r.name} from Recent`}
              className="mk-pdf-recent-remove" onClick={() => onRemove(r)} disabled={disabled} />
          </li>
        ))}
      </ul>
    </section>
  );
}
