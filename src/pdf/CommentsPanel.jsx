import { useEffect, useState } from 'react';
import { Button } from '../Button.jsx';
import { Select } from '../Inputs.jsx';
import { cx } from '../cx.js';
import { MARK_KINDS, commentGroups, kindCounts, markDate } from './comments.js';
import {
  ArrowIcon, CalloutIcon, DeleteIcon, DrawIcon, EditIcon, HighlightIcon, LineIcon, NoteIcon, OvalIcon, RectIcon, SignIcon,
  StampIcon, TypeIcon,
} from './icons.jsx';

const ICONS = { note: NoteIcon, markup: HighlightIcon, text: TypeIcon, ink: DrawIcon, stamp: StampIcon, shape: RectIcon, image: SignIcon, remove: DeleteIcon };
const SHAPE_ICONS = { rect: RectIcon, oval: OvalIcon, line: LineIcon, arrow: ArrowIcon, callout: CalloutIcon };
const iconFor = (row) => (row.type === 'edit' ? EditIcon : row.type === 'shape' ? SHAPE_ICONS[row.shape] || RectIcon : ICONS[row.kind] || NoteIcon);

/*
 * Comments panel (PH-229): every mark in the document grouped by page, with its type, words and when it was made
 * (marks from before PH-229 have no date). A type filter; a click scrolls to the mark and picks it; Delete removes it
 * (a pending deletion or redaction is undone instead).
 */
export function CommentsPanel({ pages, selected, onPick, onDelete }) {
  const [kind, setKind] = useState('all');
  const counts = kindCounts(pages);
  const shown = counts[kind] ? kind : 'all';
  // The last mark of the filtered type went: back to All (so a later mark of that type doesn't bring the filter back).
  useEffect(() => { if (kind !== 'all' && !counts[kind]) setKind('all'); }, [kind, counts[kind]]);
  const groups = commentGroups(pages, shown);
  if (!counts.all) return <p className="mk-pdf-panel-empty">No comments or marks yet. Notes, highlights, shapes, signatures and other marks show here.</p>;
  return (
    <div className="mk-pdf-comments">
      <Select aria-label="Show" value={shown} onChange={(e) => setKind(e.target.value)} className="mk-pdf-comments-filter">
        <option value="all">All marks ({counts.all})</option>
        {MARK_KINDS.filter((k) => counts[k.value]).map((k) => <option key={k.value} value={k.value}>{k.label} ({counts[k.value]})</option>)}
      </Select>
      {groups.map((g) => (
        <section key={g.key} aria-label={`Page ${g.pageIndex + 1}`}>
          <p className="mk-pdf-comments-page">Page {g.pageIndex + 1}</p>
          <ul className="mk-pdf-hits">
            {g.marks.map((row) => {
              const Icon = iconFor(row);
              const date = markDate(row.created);
              const del = row.removal ? `Undo ${row.mode === 'redact' ? 'redaction' : 'deletion'}` : `Delete ${row.name.toLowerCase()}`;
              return (
                <li key={row.id} className={cx('mk-pdf-comment', selected === row.id && 'mk-pdf-comment-on')}>
                  <Button variant="ghost" size="sm" className="mk-pdf-hit mk-pdf-comment-main" aria-pressed={selected === row.id}
                    onClick={() => onPick(g.pageIndex, row.id)}>
                    <Icon className="mk-pdf-comment-icon" />
                    <span className="mk-pdf-comment-body">
                      <b>{row.name}</b>
                      {row.text && <span className="mk-pdf-comment-text">{row.text}</span>}
                      {date && <span className="mk-pdf-comment-date">{date}</span>}
                    </span>
                  </Button>
                  <Button variant="ghost" size="xs" icon={DeleteIcon} label={del} title={del} className="mk-pdf-comment-del"
                    onClick={() => onDelete(row.id)} />
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
