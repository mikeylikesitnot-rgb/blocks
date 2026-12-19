import { cloneElement, isValidElement, useEffect, useId, useRef, useState } from 'react';
import { Popover } from './Popover.jsx';

/**
 * A short hint shown next to a control: after `delay` ms (500) of hovering, or at once when
 * it gets keyboard focus. Hides on Esc, blur, pointer leave or a press. Never on touch screens,
 * so it must never be the only place a label lives: an icon-only button still needs its own
 * aria-label (Button's `label`).
 *   <Tooltip label="Archive (E)"><Button variant="ghost" label="Archive" icon={ArchiveIcon} /></Tooltip>
 * The child gets aria-describedby while the tip shows. `placement` as on Popover, default 'top'.
 */
export function Tooltip({ label, children, placement = 'top', delay = 500 }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);
  const timer = useRef(0);
  const pressed = useRef(false); // focus that follows a press (mouse, tap) shows nothing
  const id = useId();
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!label) return children;

  const show = (now) => {
    clearTimeout(timer.current);
    if (now) setOpen(true);
    else timer.current = setTimeout(() => setOpen(true), delay);
  };
  const hide = () => { clearTimeout(timer.current); setOpen(false); };
  const child = isValidElement(children) && open ? cloneElement(children, { 'aria-describedby': id }) : children;

  return (
    <span
      ref={wrap}
      className="mk-tooltip-wrap"
      onPointerEnter={(e) => { if (e.pointerType !== 'touch') show(false); }}
      onPointerLeave={hide}
      onPointerDown={() => { pressed.current = true; hide(); }}
      onFocus={() => { if (!pressed.current) show(true); }}
      onBlur={() => { pressed.current = false; hide(); }}
    >
      {child}
      <Popover anchorRef={wrap} open={open} onClose={hide} placement={placement} offset={6} id={id} role="tooltip" className="mk-tooltip">
        {label}
      </Popover>
    </span>
  );
}
