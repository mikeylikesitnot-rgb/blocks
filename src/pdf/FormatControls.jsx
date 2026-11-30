import { Select } from '../Inputs.jsx';
import { MARK_COLORS, TEXT_SIZES } from './marks.js';
import { FILL_OPACITIES, STROKE_WIDTHS } from './shapes.js';
import { fieldLabel } from './fields.js';
import { Swatches } from './MarkTools.jsx';

const FILL_COLORS = [...MARK_COLORS, { value: '#ffffff', label: 'White' }];
const SHAPE_NAMES = { rect: 'Rectangle', oval: 'Oval', line: 'Line', arrow: 'Arrow', callout: 'Callout' };
const MARKUP_NAMES = { hl: 'Highlight', ul: 'Underline', st: 'Strikethrough' };

/** What the picked item is called in the Format tab and the Properties panel. */
export function markName(m) {
  if (!m) return '';
  if (m.type === 'shape') return SHAPE_NAMES[m.shape] || 'Shape';
  if (m.type === 'markup') return MARKUP_NAMES[m.style] || 'Text markup';
  if (m.type === 'field') return fieldLabel(m.kind);
  return {
    hl: 'Highlight', ink: 'Drawing', text: 'Text', stamp: 'Stamp', note: 'Note', image: 'Image', sig: 'Signature',
    edit: 'Edited line', remove: m.redact ? 'Redaction' : 'Deletion',
  }[m.type] || 'Item';
}

const sizePick = (label, value, onChange, list = TEXT_SIZES, unit = 'pt') => (
  <Select aria-label={label} className="mk-pdf-size-pick" value={value} onChange={(e) => onChange(Number(e.target.value))}>
    {list.map((s) => <option key={s} value={s}>{s} {unit}</option>)}
  </Select>
);

/*
 * PH-236: the style controls for the picked mark, as named sections. The ribbon's Format tab shows each as a group;
 * the Properties panel stacks them. Every change goes through onStyle (one undo step each). Items with nothing to
 * style (stamps, notes, images, signatures, fields, removals) get no sections.
 */
export function formatSections(m, onStyle) {
  if (!m) return [];
  if (m.type === 'shape') {
    const line = m.shape === 'line' || m.shape === 'arrow';
    const out = [{
      name: 'Stroke',
      node: <>
        <Swatches label="Stroke colour" value={m.color} onChange={(v) => onStyle({ color: v })} />
        {sizePick('Stroke width', m.width, (v) => onStyle({ width: v }), STROKE_WIDTHS)}
      </>,
    }];
    if (!line) {
      out.push({
        name: 'Fill',
        node: <>
          <Swatches label="Fill colour" colors={FILL_COLORS} none="No fill" value={m.fill} onChange={(v) => onStyle({ fill: v })} />
          {m.fill && (
            <Select aria-label="Fill opacity" className="mk-pdf-size-pick" value={m.fillOpacity ?? 1} onChange={(e) => onStyle({ fillOpacity: Number(e.target.value) })}>
              {FILL_OPACITIES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          )}
        </>,
      });
    }
    if (m.shape === 'callout') out.push({ name: 'Text', node: sizePick('Text size', m.size || 12, (v) => onStyle({ size: v })) });
    return out;
  }
  if (m.type === 'text') {
    return [{
      name: 'Text',
      node: <>
        <Swatches label="Text colour" value={m.color} onChange={(v) => onStyle({ color: v })} />
        {sizePick('Text size', m.size, (v) => onStyle({ size: v }))}
      </>,
    }];
  }
  if (m.type === 'hl' || m.type === 'markup') return [{ name: 'Colour', node: <Swatches label="Mark colour" value={m.color} onChange={(v) => onStyle({ color: v })} /> }];
  if (m.type === 'ink') return [{ name: 'Pen', node: <Swatches label="Pen colour" value={m.color} onChange={(v) => onStyle({ color: v })} /> }];
  return [];
}
