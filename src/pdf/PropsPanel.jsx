import { Button } from '../Button.jsx';
import { CloseIcon, DeleteIcon } from './icons.jsx';

/*
 * PH-236: the right-hand Properties panel (wide screens only). It shows the same style controls as the ribbon's
 * Format tab for the item picked with the Select tool, stacked by section, and Delete; with nothing picked it says
 * how to pick something. `sections` come from formatSections().
 */
export function PropsPanel({ mark, name, sections, onDelete, deleteLabel, busy, onClose }) {
  return (
    <aside className="mk-pdf-props" aria-label="Properties">
      <div className="mk-pdf-panel-head">
        <span>Properties</span>
        <Button variant="ghost" size="xs" icon={CloseIcon} label="Hide Properties panel" onClick={onClose} />
      </div>
      <div className="mk-pdf-panel-body">
        {!mark ? (
          <div className="mk-pdf-props-empty">
            <b>Nothing selected</b>
            <span>Pick a mark, shape or text box with the Select tool to style it here.</span>
          </div>
        ) : (
          <>
            <p className="mk-pdf-props-name">{name}</p>
            {sections.map((sec) => (
              <section key={sec.name} className="mk-pdf-props-sec" aria-label={sec.name}>
                <h3>{sec.name}</h3>
                <div className="mk-pdf-props-row">{sec.node}</div>
              </section>
            ))}
            {!sections.length && <p className="mk-pdf-hint">Nothing to style on this item.</p>}
            <Button variant="soft-danger" size="sm" icon={DeleteIcon} onClick={onDelete} disabled={busy}>{deleteLabel}</Button>
          </>
        )}
      </div>
    </aside>
  );
}
