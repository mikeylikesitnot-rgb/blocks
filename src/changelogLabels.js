/* The Changelog's words, in English and Spanish. Entry text itself is never translated. */

const day = (s) => new Date(`${s}T00:00:00Z`);
const valid = (s) => !Number.isNaN(day(s).getTime());
const thisYear = (s) => Number(s.slice(0, 4)) === new Date().getFullYear();
const part = (s, locale, opts) => day(s).toLocaleDateString(locale, { ...opts, timeZone: 'UTC' });

const enDay = (s) => (valid(s) ? part(s, 'en-US', { month: 'short', day: 'numeric', ...(thisYear(s) ? {} : { year: 'numeric' }) }) : s);
const esDay = (s) => {
  if (!valid(s)) return s;
  const base = `${day(s).getUTCDate()} de ${part(s, 'es', { month: 'short' }).replace('.', '')}`;
  return thisYear(s) ? base : `${base} de ${s.slice(0, 4)}`;
};

const EN = {
  whatsNew: 'What’s new',
  types: { feature: 'New', fix: 'Fixed', improvement: 'Improved' },
  newToYou: 'New to you',
  sinceLastVisit: (n) => `${n} new since your last visit`,
  newCount: (n) => `${n} new`,
  newChanges: (n) => `${n} new ${n === 1 ? 'change' : 'changes'}`,
  changes: (n) => `${n} ${n === 1 ? 'change' : 'changes'}`,
  smaller: (n) => `${n} smaller ${n === 1 ? 'change' : 'changes'}`,
  staff: 'Staff',
  staffNote: 'Staff can see this too',
  seeAll: 'See all changes',
  moreNew: (n) => `${n} more new`,
  week: (s) => `Week of ${enDay(s)}`,
  day: enDay,
  undated: 'Date unknown',
  older: 'Show older changes',
  openPage: 'Open page',
  emptyTitle: 'No changes yet',
  emptyBody: 'Shipped features and fixes will show up here.',
  filteredTitle: 'Nothing matches these filters',
  clearFilters: 'Clear filters',
  errorTitle: 'Couldn’t load this',
  retry: 'Try again',
  close: 'Close',
  search: 'Search changes',
  type: 'Type',
  allTypes: 'All types',
  shown: (n, all) => `${n} of ${all}`,
  fullDay: (s) => (valid(s) ? part(s, 'en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : s),
  loading: 'Loading',
  screenshot: (title) => `Screenshot: ${title}`,
  screen: (n) => `Screen ${n}`,
  before: 'Before',
  after: 'After',
  slider: 'Slider',
  side: 'Side by side',
  compareView: 'compare view',
  openShot: (which) => `Open ${which.toLowerCase()}`,
  showShot: (which) => `Show ${which.toLowerCase()}`,
  openFull: (name, which) => `Open ${name}${which} full size`,
  both: (name, before, after) => `${name}${before} and ${after}`,
  drag: (name, before, after) => `${name}drag to compare ${before} and ${after}`,
};

const ES = {
  whatsNew: 'Novedades',
  types: { feature: 'Nuevo', fix: 'Corregido', improvement: 'Mejorado' },
  newToYou: 'Nuevo para ti',
  sinceLastVisit: (n) => `${n} ${n === 1 ? 'novedad' : 'novedades'} desde tu última visita`,
  newCount: (n) => `${n} ${n === 1 ? 'nuevo' : 'nuevos'}`,
  newChanges: (n) => `${n} ${n === 1 ? 'cambio nuevo' : 'cambios nuevos'}`,
  changes: (n) => `${n} ${n === 1 ? 'cambio' : 'cambios'}`,
  smaller: (n) => `${n} ${n === 1 ? 'cambio menor' : 'cambios menores'}`,
  staff: 'Personal',
  staffNote: 'El personal también lo ve',
  seeAll: 'Ver todos los cambios',
  moreNew: (n) => `${n} más ${n === 1 ? 'nuevo' : 'nuevos'}`,
  week: (s) => `Semana del ${esDay(s)}`,
  day: esDay,
  undated: 'Fecha desconocida',
  older: 'Ver cambios anteriores',
  openPage: 'Abrir página',
  emptyTitle: 'Aún no hay novedades',
  emptyBody: 'Aquí aparecerán las funciones nuevas y las correcciones.',
  filteredTitle: 'Nada coincide con estos filtros',
  clearFilters: 'Borrar filtros',
  errorTitle: 'No se pudo cargar',
  retry: 'Reintentar',
  close: 'Cerrar',
  search: 'Buscar cambios',
  type: 'Tipo',
  allTypes: 'Todos los tipos',
  shown: (n, all) => `${n} de ${all}`,
  fullDay: (s) => (valid(s) ? part(s, 'es', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : s),
  loading: 'Cargando',
  screenshot: (title) => `Captura: ${title}`,
  screen: (n) => `Pantalla ${n}`,
  before: 'Antes',
  after: 'Después',
  slider: 'Deslizar',
  side: 'Lado a lado',
  compareView: 'vista de comparación',
  openShot: (which) => `Abrir ${which.toLowerCase()}`,
  showShot: (which) => `Mostrar ${which.toLowerCase()}`,
  openFull: (name, which) => `Abrir ${name}${which} en tamaño completo`,
  both: (name, before, after) => `${name}${before} y ${after}`,
  drag: (name, before, after) => `${name}arrastra para comparar ${before} y ${after}`,
};

/**
 * Every word the Changelog pieces show: 'es' (or 'es-MX') is Spanish, anything else English.
 *   changelogLabels('es', { whatsNew: 'Qué hay de nuevo' })
 */
export function changelogLabels(locale = 'en', overrides) {
  const base = /^es\b/i.test(String(locale || '')) ? ES : EN;
  if (!overrides) return base;
  return { ...base, ...overrides, types: { ...base.types, ...overrides.types } };
}
