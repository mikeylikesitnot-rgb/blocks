import { Children, Fragment, cloneElement, useEffect, useRef, useState } from 'react';
import { readPref, writePref } from '../prefs.js';
import { Button } from '../Button.jsx';
import { Tabs } from '../Layout.jsx';
import { Select } from '../Inputs.jsx';
import { cx } from '../cx.js';
import {
  CompressIcon, CursorIcon, DateIcon, DeleteIcon, DrawIcon, EditIcon, ExcelIcon, ExtractIcon, FindIcon, GridIcon,
  HighlightIcon, ImageIcon, InitialsIcon, LeftIcon, NoteIcon, PagesIcon, RightIcon, RotateLeftIcon, RotateRightIcon,
  ScanIcon, SignIcon, SplitIcon, StampIcon, TextFileIcon, TypeIcon, WordIcon, AddIcon, PrintIcon, RectIcon, OvalIcon, LineIcon,
  ArrowIcon, CalloutIcon, TextFieldIcon, CheckboxIcon, DateFieldIcon, SignFieldIcon, DetectIcon, PageNumberIcon, HeaderFooterIcon,
  WatermarkIcon, BatesIcon, BlankPageIcon, CombineIcon, CropIcon, DuplicateIcon, ReplaceIcon, ResizeIcon, LockIcon, UnlockIcon,
  SummaryIcon, ChatIcon, CarIcon, UpIcon, DownIcon, PropertiesIcon,
} from './icons.jsx';

export const RIBBON_TABS = [
  { value: 'home', label: 'Home' },
  { value: 'edit', label: 'Edit' },
  { value: 'pages', label: 'Pages' },
  { value: 'sign', label: 'Sign' },
  { value: 'convert', label: 'Convert' },
];
/** PH-234: shown only when the app passes `ai`. */
export const SMART_TAB = { value: 'smart', label: 'Smart Tools' };
/** PH-236: shown only while an item is picked; the ribbon switches to it and back. */
export const FORMAT_TAB = { value: 'format', label: 'Format' };
/** Fields only (BLK-121): the one tab the ribbon has. */
export const FIELDS_TAB = { value: 'fields', label: 'Fields' };
const RIBBON_PREF = 'mk-pdf-ribbon';

/** One ribbon tool: icon over label, or (`small`, stacked three high) icon beside label. `pressed` is set only for
    tools that stay on (modes). */
function Tool({ icon, label, ariaLabel, onClick, pressed, disabled, title, accent, small }) {
  return (
    <Button variant="ghost" size="sm" icon={icon} onClick={onClick} disabled={disabled} title={title}
      aria-label={ariaLabel} aria-pressed={pressed}
      className={cx('mk-pdf-tool', small && 'mk-pdf-tool-sm', pressed && 'mk-pdf-tool-on', accent && 'mk-pdf-tool-accent')}>
      {label}
    </Button>
  );
}

const flat = (kids) => Children.toArray(kids).flatMap((k) => (k?.type === Fragment ? flat(k.props.children) : [k]));

/*
 * A named group, Office/Nitro style (PH-235): up to three tools are all large; a bigger group shows its first two
 * large and stacks the rest small, three to a column. `plain` groups (Format controls) lay their children out as is.
 */
function Group({ name, children, plain }) {
  const tools = plain ? null : flat(children);
  const big = tools ? (tools.length <= 3 ? tools.length : 2) : 0;
  return (
    <div className={cx('mk-pdf-group', plain && 'mk-pdf-group-plain')} role="group" aria-label={name}>
      <div className="mk-pdf-group-row">
        {plain ? children : (
          <>
            {tools.slice(0, big)}
            {tools.length > big && <div className="mk-pdf-group-stack">{tools.slice(big).map((t) => cloneElement(t, { small: true }))}</div>}
          </>
        )}
      </div>
      <span className="mk-pdf-group-name" aria-hidden>{name}</span>
    </div>
  );
}

/*
 * The ribbon: Home · Edit · Pages · Sign · Convert tabs, each a row of named groups of tools.
 * `a` carries the workbench's state and actions; tools that can't run right now are disabled.
 * a.format ({ key, name, sections, onDelete, deleteLabel }) adds the Format tab while an item is picked.
 * a.props ({ open, onToggle }) shows the Properties panel toggle at the end of the tab row (wide screens only).
 * The ribbon can be minimised to its tabs (⌃ button or double-click a tab, remembered on this device); a tab then
 * opens as a pop-over that closes once a tool is used, on Esc, or on a click elsewhere (PH-235).
 */
export function Ribbon({ a }) {
  const [tab, setTab] = useState(a.fieldsOnly ? 'fields' : 'home');
  const [min, setMin] = useState(() => !!readPref(RIBBON_PREF)?.min);
  const [peek, setPeek] = useState(false);
  const wrap = useRef(null);
  const toggleMin = () => setMin((m) => { writePref(RIBBON_PREF, m ? null : { min: true }); return !m; });
  useEffect(() => { if (!min) setPeek(false); }, [min]);
  useEffect(() => {
    if (!peek) return undefined;
    const away = (e) => { if (!wrap.current?.contains(e.target)) setPeek(false); };
    // Esc closes it wherever focus is (Safari doesn't focus a tab on click).
    const esc = (e) => { if (e.key === 'Escape') setPeek(false); };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc); };
  }, [peek]);
  // The Format tab comes with a picked item and goes with it, back to the tab that was open.
  const formatKey = a.format?.key ?? null;
  const before = useRef('home');
  useEffect(() => {
    if (formatKey != null) { setTab((t) => { if (t !== 'format') before.current = t; return 'format'; }); return; }
    setTab((t) => (t === 'format' ? before.current : t));
  }, [formatKey]);
  const read = a.view === 'read';
  const mode = (value, icon, label) => (
    <Tool key={value} icon={icon} label={label} pressed={read && a.tool === value} disabled={!read || a.busy}
      title={read ? undefined : 'Switch to Read view to use this tool'} onClick={() => a.setTool(value)} />
  );
  // Signature and Initials are plain tools, not a menu: a menu inside the sideways-scrolling ribbon would be clipped.
  const signTools = (
    <>
      <Tool icon={SignIcon} label="Signature" onClick={() => a.onSign('signature')} disabled={!read || a.busy} accent
        title={read ? undefined : 'Switch to Read view to sign'} />
      <Tool icon={InitialsIcon} label="Initials" onClick={() => a.onSign('initials')} disabled={!read || a.busy}
        title={read ? undefined : 'Switch to Read view to sign'} />
    </>
  );
  const readScans = (
    <Tool icon={ScanIcon} label="Read scans" onClick={a.readScans} disabled={!a.canRead || !a.unread || a.busy}
      title={!a.canRead ? 'Reading scans is not set up here' : !a.unread ? 'No unread scanned pages' : `Read ${a.unread} scanned page${a.unread === 1 ? '' : 's'}`} />
  );
  const exp = (kind, icon, label) => <Tool icon={icon} label={label} onClick={() => a.exportAs(kind)} disabled={a.busy} />;
  const none = a.none || a.busy;

  const groups = {
    home: (
      <>
        <Group name="Tools">
          {mode('select', CursorIcon, 'Select')}
          {mode('edittext', EditIcon, 'Edit text')}
          {mode('hl', HighlightIcon, 'Highlight')}
          {mode('text', TypeIcon, 'Text')}
        </Group>
        <Group name="Mark up">
          {mode('ink', DrawIcon, 'Draw')}
          {mode('note', NoteIcon, 'Note')}
          {mode('stamp', StampIcon, 'Stamp')}
          {mode('date', DateIcon, 'Date')}
        </Group>
        <Group name="Sign">{signTools}</Group>
        <Group name="File">
          <Tool icon={CombineIcon} label="Combine" onClick={a.combine} disabled={a.busy} title="Combine PDFs and photos into one document" />
          <Tool icon={PrintIcon} label="Print" onClick={a.print} disabled={a.busy} title="Print (⌘P)" />
        </Group>
      </>
    ),
    edit: (
      <>
        <Group name="Text">
          {mode('edittext', EditIcon, 'Edit text')}
          <Tool icon={FindIcon} label="Find & replace" onClick={a.onFind} disabled={a.busy} />
          {mode('text', TypeIcon, 'Text')}
          {mode('date', DateIcon, 'Date')}
        </Group>
        <Group name="Mark up">
          {mode('hl', HighlightIcon, 'Highlight')}
          {mode('ink', DrawIcon, 'Draw')}
          {mode('note', NoteIcon, 'Note')}
          {mode('stamp', StampIcon, 'Stamp')}
        </Group>
        <Group name="Shapes">
          {mode('rect', RectIcon, 'Rectangle')}
          {mode('oval', OvalIcon, 'Oval')}
          {mode('line', LineIcon, 'Line')}
          {mode('arrow', ArrowIcon, 'Arrow')}
          {mode('callout', CalloutIcon, 'Callout')}
        </Group>
        <Group name="Scans">{readScans}</Group>
      </>
    ),
    pages: (
      <>
        <Group name="Turn">
          <Tool icon={RotateLeftIcon} label="Rotate left" onClick={() => a.rotate(-90)} disabled={none} />
          <Tool icon={RotateRightIcon} label="Rotate right" onClick={() => a.rotate(90)} disabled={none} />
        </Group>
        <Group name="Order">
          <Tool icon={LeftIcon} label="Move earlier" ariaLabel="Move page earlier" onClick={a.moveEarlier} disabled={!a.canEarlier || a.busy} />
          <Tool icon={RightIcon} label="Move later" ariaLabel="Move page later" onClick={a.moveLater} disabled={!a.canLater || a.busy} />
        </Group>
        <Group name="Insert">
          <Tool icon={CombineIcon} label="Combine" onClick={a.combine} disabled={a.busy} title="Combine PDFs and photos into one document" />
          <Tool icon={BlankPageIcon} label="Blank page" onClick={a.blank} disabled={a.busy} title="Insert a blank page before or after this one" />
          <Tool icon={AddIcon} label="Insert PDF" onClick={a.insert} disabled={a.busy} title="Add a PDF or photo after the current page" />
        </Group>
        <Group name="Pages">
          <Tool icon={DuplicateIcon} label="Duplicate" onClick={a.duplicate} disabled={a.busy} title="Copy the picked pages (with their marks) right after them" />
          <Tool icon={ReplaceIcon} label="Replace" onClick={a.replace} disabled={a.busy} title="Replace the picked pages with pages from another file" />
          <Tool icon={DeleteIcon} label="Delete" onClick={a.remove} disabled={none} />
          <Tool icon={ExtractIcon} label="Extract" onClick={() => a.extract()} disabled={none} />
          <Tool icon={SplitIcon} label="Split" onClick={a.split} disabled={a.busy || a.pageCount < 2} title={a.pageCount < 2 ? 'Split needs at least two pages' : undefined} />
        </Group>
        <Group name="Page size">
          <Tool icon={CropIcon} label="Crop" onClick={a.crop} disabled={a.busy} pressed={read && a.tool === 'crop'}
            title="Drag a box on a page, then crop this page, the picked pages or all" />
          <Tool icon={ResizeIcon} label="Resize" onClick={a.resize} disabled={a.busy} title="Scale pages to Letter or A4" />
        </Group>
        <Group name="Stamp">
          <Tool icon={PageNumberIcon} label="Page numbers" onClick={() => a.stamp('pages')} disabled={a.busy} />
          <Tool icon={HeaderFooterIcon} label="Header & footer" onClick={() => a.stamp('hf')} disabled={a.busy} />
          <Tool icon={WatermarkIcon} label="Watermark" onClick={() => a.stamp('watermark')} disabled={a.busy} />
          <Tool icon={BatesIcon} label="Bates numbers" onClick={() => a.stamp('bates')} disabled={a.busy} />
        </Group>
        <Group name="Size"><Tool icon={CompressIcon} label="Compress" onClick={a.compress} disabled={a.busy} /></Group>
        <Group name="View">
          <Tool icon={GridIcon} label="Grid" ariaLabel="Pages grid" pressed={a.view === 'pages'}
            onClick={() => a.setView(a.view === 'pages' ? 'read' : 'pages')} />
          <Tool icon={PagesIcon} label="Read" ariaLabel="Read view" pressed={read} onClick={() => a.setView('read')} />
        </Group>
      </>
    ),
    sign: (
      <>
        <Group name="Sign">
          {signTools}
          {mode('date', DateIcon, 'Date')}
        </Group>
        <Group name="Fill">
          {mode('select', CursorIcon, 'Fill form')}
          {mode('text', TypeIcon, 'Text')}
        </Group>
        <Group name="Form">
          {mode('field-text', TextFieldIcon, 'Text field')}
          {mode('field-checkbox', CheckboxIcon, 'Checkbox')}
          {mode('field-date', DateFieldIcon, 'Date field')}
          {mode('field-signature', SignFieldIcon, 'Signature field')}
          <Tool icon={DetectIcon} label="Detect fields" onClick={a.detectFields} disabled={!read || a.busy}
            title={read ? 'Find blank lines and boxes on this page and suggest fields' : 'Switch to Read view to detect fields'} />
        </Group>
      </>
    ),
    fields: a.fieldsOnly && (
      <>
        <Group name="Fields">
          {mode('select', CursorIcon, 'Select')}
          {mode('field-signature', SignFieldIcon, 'Signature')}
          {mode('field-initials', InitialsIcon, 'Initials')}
          {mode('field-date', DateFieldIcon, 'Date')}
          {mode('field-text', TextFieldIcon, 'Text')}
          {mode('field-checkbox', CheckboxIcon, 'Checkbox')}
          <Tool icon={DetectIcon} label="Detect fields" onClick={a.detectFields} disabled={!read || a.busy}
            title={read ? 'Find blank lines and boxes on this page and suggest fields' : 'Switch to Read view to detect fields'} />
        </Group>
        <Group name="Signer" plain>
          <label className="mk-pdf-signer-pick">
            <span className="mk-pdf-signer-dot" style={{ background: a.fieldsOnly.signers.find((x) => x.value === a.fieldsOnly.signer)?.color }} aria-hidden />
            <Select aria-label="New fields are for" value={a.fieldsOnly.signer ?? ''} onChange={(e) => a.fieldsOnly.setSigner(e.target.value)}>
              {a.fieldsOnly.signers.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
            </Select>
          </label>
        </Group>
      </>
    ),
    convert: (
      <>
        <Group name="Export">
          {exp('docx', WordIcon, 'Word')}
          {exp('xlsx', ExcelIcon, 'Excel')}
          {exp('txt', TextFileIcon, 'Text')}
          {exp('png', ImageIcon, 'Images')}
        </Group>
        <Group name="Scans">{readScans}</Group>
        <Group name="Protect">
          <Tool icon={LockIcon} label="Protect…" onClick={a.protect} disabled={a.busy}
            title="Password to open, and no printing / copying / editing, on download (AES-256)" />
          <Tool icon={UnlockIcon} label="Remove protection" onClick={a.unprotect} disabled={a.busy || !a.isProtected}
            title={a.isProtected ? 'Download without a password' : 'This PDF is not protected'} />
        </Group>
      </>
    ),
    smart: (
      <>
        <Group name="AI">
          <Tool icon={SummaryIcon} label="Summarise" onClick={() => a.smart('summary')} disabled={a.busy}
            title="Summarise this document (sends its text only, after you click)" />
          <Tool icon={ChatIcon} label="Ask the document" onClick={() => a.smart('ask')} disabled={a.busy}
            title="Ask questions about this document (sends its text only, after you click)" />
        </Group>
        <Group name="Vehicle">
          <Tool icon={CarIcon} label="Pull vehicle fields" onClick={() => a.smart('vehicle')} disabled={a.busy}
            title="Find VIN, year, make, model, mileage and history in the text, then check and send them" />
        </Group>
        <Group name="Scans">{readScans}</Group>
      </>
    ),
    format: a.format && (
      <>
        {a.format.sections.map((sec) => <Group key={sec.name} name={sec.name} plain>{sec.node}</Group>)}
        {!a.format.sections.length && (
          <Group name={a.format.name} plain><span className="mk-pdf-hint mk-pdf-format-none">Nothing to style on this item.</span></Group>
        )}
        <Group name="Arrange">
          <Tool icon={DeleteIcon} label={a.format.deleteLabel} onClick={a.format.onDelete} disabled={a.busy} />
        </Group>
      </>
    ),
  };
  const tabs = a.fieldsOnly
    ? [FIELDS_TAB, ...(a.format ? [FORMAT_TAB] : [])]
    : [...RIBBON_TABS, ...(a.ai ? [SMART_TAB] : []), ...(a.format ? [FORMAT_TAB] : [])];
  const shown = tabs.some((t) => t.value === tab) ? tab : tabs[0].value;
  const open = !min || peek;

  return (
    <div ref={wrap} className={cx('mk-pdf-ribbonwrap', min && 'mk-pdf-ribbon-min', a.format && 'mk-pdf-has-format')}
      onKeyDown={(e) => { if (e.key === 'Escape' && peek) { e.preventDefault(); setPeek(false); } }}>
      <div className="mk-pdf-tabrow" onDoubleClick={(e) => { if (e.target.closest('[role="tab"]')) toggleMin(); }}>
        <Tabs className="mk-pdf-tabs" label="Ribbon" items={tabs} value={shown}
          onChange={(v) => { setTab(v); if (min) setPeek((p) => (v === shown ? !p : true)); }} />
        <span className="mk-pdf-tabrow-end">
          {a.props && (
            <Button variant="ghost" size="xs" icon={PropertiesIcon} label={a.props.open ? 'Hide Properties panel' : 'Show Properties panel'}
              aria-pressed={a.props.open} className={cx('mk-pdf-props-toggle', a.props.open && 'mk-pdf-tool-on')} onClick={a.props.onToggle} />
          )}
          <Button variant="ghost" size="xs" icon={min ? DownIcon : UpIcon} label={min ? 'Expand the ribbon' : 'Minimise the ribbon'}
            aria-expanded={!min} className="mk-pdf-ribbon-fold" onClick={toggleMin} />
        </span>
      </div>
      {open && (
        <div className={cx('mk-pdf-ribbon', min && 'mk-pdf-ribbon-peek')} role="toolbar" aria-label={`${tabs.find((t) => t.value === shown).label} tools`}
          onClick={(e) => { if (min && e.target.closest('button')) setPeek(false); }}>
          {groups[shown]}
        </div>
      )}
    </div>
  );
}
