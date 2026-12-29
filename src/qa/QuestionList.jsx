import { cx } from '../cx.js';
import { Badge } from '../Badge.jsx';
import { CheckIcon } from '../icons.jsx';
import { EmptyState, SkeletonRows } from '../States.jsx';
import { highlight } from '../highlight.jsx';
import { Ago } from '../time.jsx';
import { dropBoldMarks } from './format.js';

export { timeAgo, Ago } from '../time.jsx';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Someone is stuck on it: the server's word (its store may not count every answer), else blocking with no answer. */
export const isWaiting = (q) => q.waiting ?? Boolean(q.meta?.blocking && !q.accepted && !q.closed && !(q.answerCount ?? q.answers?.length));

/** A question's one status, as [label, Badge tone]: the first that applies. */
function statusOf(q) {
  if (q.archived) return ['Archived', 'neutral'];
  if (q.accepted) return ['Answered', 'success'];
  if (q.closed) return ['Closed', 'neutral'];
  if (isWaiting(q)) return ['Waiting on you', 'warning'];
  if (q.answerCount > 0) return ['Has an answer', 'info'];
  return ['Open', 'neutral'];
}

/** The tick box that picks a row for a bulk action (QuestionList onSelect). */
function SelectBox({ q, selected, onSelect }) {
  return (
    <label className="mk-qa-sel">
      <input type="checkbox" checked={selected} onChange={(e) => onSelect(q, e.target.checked)} />
      <span className="mk-sr-only">Select “{q.title}”</span>
    </label>
  );
}

/** One question on two lines (QuestionList compact): status, title, then who, when and a few tags. */
function CompactRow({ q, href, open, onTag, query, select }) {
  const [status, tone] = statusOf(q);
  return (
    <li className={cx('mk-qa-crow', select && 'mk-qa-crow-selectable')}>
      {select}
      <Badge tone={tone} dot className="mk-qa-crow-status">{status}</Badge>
      <div className="mk-qa-crow-main">
        <h3 className="mk-qa-row-title"><a href={href || '#'} onClick={open}>{highlight(q.title, query)}</a></h3>
        {/* While searching, the match may only be in the text. */}
        {query && q.excerpt && <p className="mk-qa-row-excerpt">{highlight(dropBoldMarks(q.excerpt), query)}</p>}
        <div className="mk-qa-crow-foot">
          <span className="mk-qa-crow-by" title={q.authorName}>{q.meta?.project || q.authorName}</span>
          <Ago value={q.createdAt} />
          {q.score > 0 && <span>{plural(q.score, 'vote', 'votes')}</span>}
          {q.views > 0 && <span>{plural(q.views, 'view', 'views')}</span>}
          <TagList tags={q.tags} onTag={onTag} max={2} />
        </div>
      </div>
    </li>
  );
}

/**
 * The board's question rows: votes, answers (green when one is accepted) and
 * views beside the title, excerpt, tags, author and time. Stacks on phones.
 *   <QuestionList items={list.items} onOpen={(q) => go(q.id)} onTag={addTag} query={q} />
 * compact: two lines a question instead (status, title, who, when, two tags); votes and views only
 * above zero, the excerpt only while searching.
 * hrefFor(q) makes each title a real link (open in a new tab); onOpen still handles a plain click.
 * onSelect(q, checked) puts a tick box on each row for bulk actions (BLK-155); selected is a Set of the
 * ticked ids. An archived question shows Archived as its status.
 */
export function QuestionList({
  items = [], loading = false, error, onRetry, onOpen, onTag, hrefFor, query = '',
  filtered = false, onClearFilters, empty, compact = false, selected = null, onSelect = null, className = '',
}) {
  if (loading && !items.length) return <SkeletonRows rows={5} cols={3} />;
  if (error && !items.length) return <EmptyState variant="error" body={error.message || String(error)} onRetry={onRetry} />;
  if (!items.length) {
    return filtered
      ? <EmptyState variant="filtered" title="No questions match" onClear={onClearFilters} />
      : empty || <EmptyState title="No questions yet" body="Ask the first one." />;
  }
  return (
    <ul className={cx('mk-qa-list', className)} aria-busy={loading || undefined}>
      {items.map((q) => {
        const href = hrefFor?.(q);
        const open = (e) => {
          if (!onOpen) return;
          if (href && (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1)) return;
          e.preventDefault();
          onOpen(q);
        };
        const select = onSelect ? <SelectBox q={q} selected={Boolean(selected?.has(q.id))} onSelect={onSelect} /> : null;
        if (compact) return <CompactRow key={q.id} q={q} href={href} open={open} onTag={onTag} query={query} select={select} />;
        return (
          <li key={q.id} className="mk-qa-row">
            {select}
            <div className="mk-qa-stats" aria-label={`${plural(q.score, 'vote', 'votes')}, ${plural(q.answerCount, 'answer', 'answers')}, ${plural(q.views, 'view', 'views')}`}>
              <span className="mk-qa-stat"><b>{q.score}</b> {q.score === 1 || q.score === -1 ? 'vote' : 'votes'}</span>
              <span className={cx('mk-qa-stat', q.answerCount > 0 && 'mk-qa-stat-answered', q.accepted && 'mk-qa-stat-accepted')}>
                {q.accepted && <CheckIcon className="mk-icon" aria-hidden />}
                <b>{q.answerCount}</b> {q.answerCount === 1 ? 'answer' : 'answers'}
              </span>
              <span className="mk-qa-stat mk-qa-stat-views">{plural(q.views, 'view', 'views')}</span>
            </div>
            <div className="mk-qa-row-main">
              <h3 className="mk-qa-row-title">
                <a href={href || '#'} onClick={open}>{highlight(q.title, query)}</a>
                {q.closed && <span className="mk-qa-closed"> [closed]</span>}
                {q.archived && <span className="mk-qa-closed"> [archived]</span>}
              </h3>
              {isWaiting(q) && (
                <Badge tone="warning" className="mk-qa-blocking">Blocking a session</Badge>
              )}
              {q.excerpt && <p className="mk-qa-row-excerpt">{highlight(q.excerpt, query)}</p>}
              <div className="mk-qa-row-foot">
                <TagList tags={q.tags} onTag={onTag} />
                <span className="mk-qa-byline">{q.authorName} · <Ago value={q.createdAt} prefix="asked " /></span>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Tags as small pills; with onTag each one is a button that filters by it. max shows that many, then "+3". */
export function TagList({ tags = [], onTag, max = Infinity }) {
  if (!tags.length) return null;
  const more = tags.slice(max);
  return (
    <ul className="mk-qa-tag-list" aria-label="Tags">
      {tags.slice(0, max).map((t) => (
        <li key={t}>
          {onTag
            ? <button type="button" className="mk-qa-tag mk-qa-tag-btn" onClick={() => onTag(t)} title={`Show questions tagged ${t}`}>{t}</button>
            : <span className="mk-qa-tag">{t}</span>}
        </li>
      ))}
      {more.length > 0 && <li className="mk-qa-tag-more" title={more.join(', ')}>+{more.length}<span className="mk-sr-only"> more: {more.join(', ')}</span></li>}
    </ul>
  );
}

export default QuestionList;
