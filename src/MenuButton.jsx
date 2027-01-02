import { useId, useRef, useState } from 'react';
import { cx } from './cx.js';
import { ChevronDownIcon } from './icons.jsx';
import { Menu } from './Menu.jsx';

export { visibleMenuItems } from './Menu.jsx';

const BTN = { primary: 'mk-btn-primary', secondary: 'mk-btn-secondary', ghost: 'mk-btn-ghost' };

/**
 * A button that opens a short list of actions (row "⋯", a toolbar's "More").
 * items: [{ label, onClick, danger?, disabled?, hidden?, icon? }] and 'sep' for a divider, plus
 * everything Menu takes: shortcut, checked/radio, keepOpen, { heading }, and items (a submenu).
 * Closes on a pick, Esc (handled here, so a Modal around it stays open), Tab
 * or a click outside. Opening focuses the first item; ↑ ↓ Home End move, a one-letter
 * shortcut runs its item, other letters jump, → and ← open
 * and close submenus. `pages` as on Menu.
 * An icon-only `label` needs `ariaLabel` and usually `caret={false}`.
 * The menu is a Popover: never clipped by a scrolling parent, flipped above the button near the
 * bottom of the window, kept inside its edges, and it follows the button as the page scrolls.
 * `fixed` closes it on any scroll instead (a thumbnail strip, a side panel).
 * `buttonProps` go on the trigger (e.g. tabIndex, data attributes).
 * `className` adds to the trigger's button classes (a red label, a width); `unstyled` drops them, so
 * `className` alone styles the trigger (an app's own button system, a link-like trigger).
 */
export function MenuButton({
  label, ariaLabel, items, caret = true, align = 'end',
  variant = 'secondary', size = 'sm', className, menuClassName, disabled = false, fixed = false, buttonProps, pages, unstyled = false,
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef(null);
  const menuId = useId();
  const btnId = useId();
  const btnClass = unstyled ? className
    : cx('mk-btn', BTN[variant] || BTN.secondary, size !== 'md' && `mk-btn-${size}`, !caret && 'mk-btn-icon', className);

  return (
    <div className="mk-menu-wrap">
      <button
        {...buttonProps}
        ref={btn}
        id={btnId}
        type="button"
        className={btnClass}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={ariaLabel}
        title={ariaLabel}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
      >
        {label}
        {caret && <ChevronDownIcon className="mk-menu-caret" aria-hidden />}
      </button>
      <Menu anchorRef={btn} open={open} items={items} id={menuId} labelledBy={btnId} pages={pages}
        placement={align === 'end' ? 'bottom-end' : 'bottom-start'} closeOnScroll={fixed}
        className={cx(align === 'end' && 'mk-menu-end', fixed && 'mk-menu-fixed', menuClassName)}
        onClose={(why) => { setOpen(false); if (why === 'pick') btn.current?.focus(); }} />
    </div>
  );
}
