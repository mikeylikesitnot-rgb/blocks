import { useId } from 'react';
import { Button } from './Button.jsx';
import { Field, Select } from './Inputs.jsx';
import { useTabPins } from './tabPins.js';

/**
 * The settings for pinned tabs (BLK-158): one select per pin, and a reset to the defaults. Picking a
 * page that is already in another slot swaps the two. Saved at once (this browser only); every bar
 * on the page and in the app's other tabs updates.
 *   <TabPinSettings pages={[{ value: 'home', label: 'Home' }, ...]} defaults={['home', 'leads', 'cars']} />
 * Give it the same `count`, `defaults` and `storageKey` as the bar (SidebarLayout's pinTabs or useTabPins).
 * Your settings page supplies the heading and the words around it.
 */
export function TabPinSettings({ pages = [], defaults = [], count = 3, storageKey = 'tabbar', slotLabel = (n) => `Tab ${n}`, resetLabel, onReset, className = '' }) {
  const id = useId();
  const values = pages.map((p) => String(p.value));
  const { pins, setPins, reset } = useTabPins({ pages: values, defaults, count, storageKey });
  const nameOf = (v) => pages.find((p) => String(p.value) === v)?.label ?? v;

  const pick = (slot, value) => {
    const next = [...pins];
    const other = next.indexOf(value);
    if (other >= 0) next[other] = next[slot];
    next[slot] = value;
    setPins(next);
  };

  const label = resetLabel ?? `Reset to ${defaults.map((d) => nameOf(String(d))).join(', ')}`;
  return (
    <div className={['mk-tabpins', className].filter(Boolean).join(' ')}>
      <div className="mk-tabpins-grid">
        {pins.map((value, slot) => (
          <Field key={slot} label={slotLabel(slot + 1)} htmlFor={`${id}-${slot}`}>
            <Select id={`${id}-${slot}`} value={value} onChange={(e) => pick(slot, e.target.value)}>
              {pages.map((p) => <option key={String(p.value)} value={String(p.value)}>{p.label}</option>)}
            </Select>
          </Field>
        ))}
      </div>
      <Button size="sm" variant="secondary" onClick={() => { reset(); onReset?.(); }}>{label}</Button>
    </div>
  );
}
