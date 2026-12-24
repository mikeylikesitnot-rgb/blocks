import { useEffect, useRef } from 'react';
import { Button } from './Button.jsx';
import { Input } from './Inputs.jsx';
import { ArrowDownIcon, ArrowUpIcon, XIcon } from './icons.jsx';
import { cx } from './cx.js';

/**
 * A small find box: words, "2 of 5", previous, next, close. Give it what useFindText returns.
 *   <FindBar value={words} onChange={setWords} onClose={close} {...useFindText(ref, words)} />
 * Enter goes to the next match, Shift+Enter back, Esc closes. `note`: a short line under it.
 */
export function FindBar({
  value, onChange, onClose, count = 0, index = -1, next, prev, note, autoFocus = true, className = '',
  label = 'Find in this page', nextLabel = 'Next match', prevLabel = 'Previous match', closeLabel = 'Close find',
  countText = (i, n) => (n ? `${i} of ${n}` : 'No match'),
}) {
  const box = useRef(null);
  useEffect(() => { if (autoFocus) { const el = box.current?.querySelector('input'); el?.focus({ preventScroll: true }); el?.select(); } }, [autoFocus]);
  const onKeyDown = (e) => {
    if (e.nativeEvent?.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose?.(); }
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); (e.shiftKey ? prev : next)?.(); }
  };
  return (
    <div ref={box} role="search" aria-label={label} data-no-find="" className={cx('mk-findbar', className)} onKeyDown={onKeyDown}>
      <div className="mk-findbar-row">
        <Input value={value} aria-label={label} placeholder={label} autoComplete="off" onChange={(e) => onChange(e.target.value)} />
        <span className="mk-findbar-count" role="status">{value.trim() ? countText(index + 1, count) : ''}</span>
        <Button size="sm" variant="ghost" icon={ArrowUpIcon} label={prevLabel} title={prevLabel} disabled={!count} onClick={prev} />
        <Button size="sm" variant="ghost" icon={ArrowDownIcon} label={nextLabel} title={nextLabel} disabled={!count} onClick={next} />
        <Button size="sm" variant="ghost" icon={XIcon} label={closeLabel} title={closeLabel} onClick={onClose} />
      </div>
      {note && <p className="mk-findbar-note">{note}</p>}
    </div>
  );
}
