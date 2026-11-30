import { useEffect, useState } from 'react';
import { Button } from '../Button.jsx';
import { Input } from '../Inputs.jsx';
import { MenuButton } from '../MenuButton.jsx';
import { CheckIcon } from '../icons.jsx';
import { parsePageBox, ZOOM_STEPS } from './model.js';
import { DownIcon, FitPageIcon, FitWidthIcon, MinusIcon, AddIcon, UpIcon } from './icons.jsx';

const BlankIcon = () => <span className="mk-icon" aria-hidden />;

/*
 * Bottom bar: previous / typed page box / next, how many pages are picked, and zoom out / in / Fit width.
 * zoom is 'fit' (Fit width), 'page' (Fit page) or a percent; percent is what it works out to right now.
 * The zoom menu offers Fit page, Fit width and 50–400% (PH-228); a pinch can land between steps.
 */
export function StatusBar({ current, total, onGo, selectedCount, zoom, percent, onZoom, onFit, onSetZoom, view }) {
  const [text, setText] = useState(String(current + 1));
  useEffect(() => { setText(String(current + 1)); }, [current, total]);
  const commit = () => {
    const i = parsePageBox(text, total);
    if (i === null) setText(String(current + 1));
    else { setText(String(i + 1)); if (i !== current) onGo(i); }
  };
  const read = view === 'read';
  const shown = zoom === 'fit' ? 'Fit width' : zoom === 'page' ? 'Fit page' : `${zoom}%`;
  return (
    <div className="mk-pdf-status" role="group" aria-label="Page and zoom">
      <Button variant="ghost" size="sm" icon={UpIcon} label="Previous page" disabled={current <= 0} onClick={() => onGo(current - 1)} />
      <Input className="mk-pdf-pagebox" inputMode="numeric" aria-label="Page number" value={text}
        onChange={(e) => setText(e.target.value.replace(/[^\d]/g, '').slice(0, 4))}
        onFocus={(e) => e.target.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); commit(); }
          if (e.key === 'Escape') { e.preventDefault(); setText(String(current + 1)); }
        }} />
      <span className="mk-pdf-of">of {total}</span>
      <Button variant="ghost" size="sm" icon={DownIcon} label="Next page" disabled={current >= total - 1} onClick={() => onGo(current + 1)} />
      <span className={selectedCount > 1 ? 'mk-pdf-count' : 'mk-sr-only'} aria-live="polite">
        {selectedCount > 1 ? `${selectedCount} selected` : `Page ${current + 1} of ${total}`}
      </span>
      <span className="mk-pdf-spacer" />
      {read && (
        <div className="mk-pdf-zoom">
          <Button variant="ghost" size="sm" icon={MinusIcon} label="Zoom out" disabled={percent <= ZOOM_STEPS[0] + 1} onClick={() => onZoom(-1)} />
          <MenuButton variant="ghost" size="sm" menuClassName="mk-pdf-zoommenu" align="end"
            ariaLabel={`Zoom: ${shown}`} label={<span className="mk-pdf-zoomlbl">{shown}</span>}
            items={[
              { label: 'Fit page', icon: zoom === 'page' ? CheckIcon : FitPageIcon, onClick: () => onSetZoom('page') },
              { label: 'Fit width', icon: zoom === 'fit' ? CheckIcon : FitWidthIcon, onClick: () => onSetZoom('fit') },
              'sep',
              ...ZOOM_STEPS.map((z) => ({ label: `${z}%`, icon: zoom === z ? CheckIcon : BlankIcon, onClick: () => onSetZoom(z) })),
            ]} />
          <Button variant="ghost" size="sm" icon={AddIcon} label="Zoom in" disabled={percent >= ZOOM_STEPS[ZOOM_STEPS.length - 1] - 1} onClick={() => onZoom(1)} />
          <Button variant={zoom === 'fit' ? 'soft' : 'ghost'} size="sm" icon={FitWidthIcon} label="Fit width" aria-pressed={zoom === 'fit'} onClick={onFit} />
        </div>
      )}
    </div>
  );
}
