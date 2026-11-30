import { useEffect, useState } from 'react';
import { Button } from '../Button.jsx';
import { Input } from '../Inputs.jsx';
import { MenuButton } from '../MenuButton.jsx';
import { CheckIcon } from '../icons.jsx';
import { parsePageBox, ZOOM_STEPS } from './model.js';
import {
  DownIcon, FitPageIcon, FitWidthIcon, MinusIcon, AddIcon, UpIcon, FirstPageIcon, LastPageIcon, SinglePageIcon, ContinuousIcon, GridIcon,
} from './icons.jsx';

const BlankIcon = () => <span className="mk-icon" aria-hidden />;

const LAYOUTS = [
  { value: 'single', label: 'Single page', icon: SinglePageIcon },
  { value: 'continuous', label: 'Continuous', icon: ContinuousIcon },
  { value: 'grid', label: 'Pages grid', icon: GridIcon },
];

/*
 * Bottom bar, Nitro style (PH-235): first / previous / typed page box / next / last and how many pages are picked
 * on the left; the page layout switch (Single page, Continuous, Pages grid), then zoom out, a zoom slider, the zoom
 * menu, zoom in, Fit page and Fit width on the right. layout is 'single', 'continuous' or 'grid'.
 * zoom is 'fit' (Fit width), 'page' (Fit page) or a percent; percent is what it works out to right now.
 * The zoom menu offers Fit page, Fit width and 50–400% (PH-228); a pinch can land between steps.
 */
export function StatusBar({ current, total, onGo, selectedCount, zoom, percent, onZoom, onFit, onSetZoom, view, layout, onLayout }) {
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
      <Button variant="ghost" size="sm" icon={FirstPageIcon} label="First page" className="mk-pdf-status-wide" disabled={current <= 0} onClick={() => onGo(0)} />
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
      <Button variant="ghost" size="sm" icon={LastPageIcon} label="Last page" className="mk-pdf-status-wide" disabled={current >= total - 1} onClick={() => onGo(total - 1)} />
      <span className={selectedCount > 1 ? 'mk-pdf-count' : 'mk-sr-only'} aria-live="polite">
        {selectedCount > 1 ? `${selectedCount} selected` : `Page ${current + 1} of ${total}`}
      </span>
      <span className="mk-pdf-spacer" />
      {onLayout && (
        <div className="mk-pdf-layouts mk-pdf-status-wide" role="group" aria-label="Page layout">
          {LAYOUTS.map((l) => {
            const on = l.value === 'grid' ? view === 'pages' : read && layout === l.value;
            return <Button key={l.value} variant="ghost" size="sm" icon={l.icon} label={l.label} aria-pressed={on}
              className={on ? 'mk-pdf-tool-on' : undefined} onClick={() => onLayout(l.value)} />;
          })}
        </div>
      )}
      {read && (
        <div className="mk-pdf-zoom">
          <Button variant="ghost" size="sm" icon={MinusIcon} label="Zoom out" disabled={percent <= ZOOM_STEPS[0] + 1} onClick={() => onZoom(-1)} />
          <input type="range" className="mk-pdf-zoomslider mk-pdf-status-wide" aria-label="Zoom" min={ZOOM_STEPS[0]} max={ZOOM_STEPS[ZOOM_STEPS.length - 1]} step={5}
            value={Math.max(ZOOM_STEPS[0], Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], percent))} aria-valuetext={`${percent}%`}
            onChange={(e) => onSetZoom(Number(e.target.value))} />
          <MenuButton variant="ghost" size="sm" menuClassName="mk-pdf-zoommenu" align="end"
            ariaLabel={`Zoom: ${shown}`} label={<span className="mk-pdf-zoomlbl">{shown}</span>}
            items={[
              { label: 'Fit page', icon: zoom === 'page' ? CheckIcon : FitPageIcon, onClick: () => onSetZoom('page') },
              { label: 'Fit width', icon: zoom === 'fit' ? CheckIcon : FitWidthIcon, onClick: () => onSetZoom('fit') },
              'sep',
              ...ZOOM_STEPS.map((z) => ({ label: `${z}%`, icon: zoom === z ? CheckIcon : BlankIcon, onClick: () => onSetZoom(z) })),
            ]} />
          <Button variant="ghost" size="sm" icon={AddIcon} label="Zoom in" disabled={percent >= ZOOM_STEPS[ZOOM_STEPS.length - 1] - 1} onClick={() => onZoom(1)} />
          <Button variant={zoom === 'page' ? 'soft' : 'ghost'} size="sm" icon={FitPageIcon} label="Fit page" className="mk-pdf-status-wide" aria-pressed={zoom === 'page'} onClick={() => onSetZoom('page')} />
          <Button variant={zoom === 'fit' ? 'soft' : 'ghost'} size="sm" icon={FitWidthIcon} label="Fit width" aria-pressed={zoom === 'fit'} onClick={onFit} />
        </div>
      )}
    </div>
  );
}
