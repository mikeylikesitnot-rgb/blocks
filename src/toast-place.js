/* Where the toast stack sits once someone drags it (BLK-159). Six places: top or bottom, then
   left, center or right. Phones only use top-center and bottom-center, since toasts there span the
   width. Saved per device: phone and desktop widths each keep their own place. */

export const TOAST_PLACES = ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'];
const COLUMNS = ['left', 'center', 'right'];
const DEFAULT_KEY = 'mk.toastPlace';

/** Turn any value into a place; anything that isn't one of the six is null (the usual spot). */
export function parsePlace(raw, phone = false) {
  if (!TOAST_PLACES.includes(raw)) return null;
  if (!phone) return raw;
  return raw.startsWith('top') ? 'top-center' : 'bottom-center';
}

/** The place nearest a point: top or bottom half, then the left, middle or right third (always center on phones). */
export function nearestPlace(x, y, view, phone = false) {
  const row = y < view.height / 2 ? 'top' : 'bottom';
  if (phone) return `${row}-center`;
  const third = view.width / 3;
  const column = x < third ? 'left' : x < third * 2 ? 'center' : 'right';
  return `${row}-${column}`;
}

/** Arrow keys step to the next place: Up and Down swap top and bottom, Left and Right walk the columns. Other keys: null. */
export function stepPlace(place, key, phone = false) {
  const [row, column] = (place || (phone ? 'bottom-center' : 'bottom-right')).split('-');
  if (key === 'ArrowUp') return `top-${column}`;
  if (key === 'ArrowDown') return `bottom-${column}`;
  if (phone || (key !== 'ArrowLeft' && key !== 'ArrowRight')) return null;
  const at = COLUMNS.indexOf(column) + (key === 'ArrowLeft' ? -1 : 1);
  return `${row}-${COLUMNS[Math.min(Math.max(at, 0), COLUMNS.length - 1)]}`;
}

const storeKey = (key, phone) => `${key || DEFAULT_KEY}.${phone ? 'phone' : 'desktop'}`;

export function loadPlace(phone, key) {
  try { return parsePlace(localStorage.getItem(storeKey(key, phone)), phone); } catch { return null; }
}

/** null forgets the place, so the stack goes back to its usual spot. */
export function savePlace(phone, place, key) {
  try {
    if (place) localStorage.setItem(storeKey(key, phone), place);
    else localStorage.removeItem(storeKey(key, phone));
  } catch { /* storage off: the stack just doesn't remember */ }
}
