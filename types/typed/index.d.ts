// Copied from typed/index.d.ts by `npm run types`. Edit that file, not this one.
// Hand-written types for @mn/blocks. They win over the generated ones for the names they declare
// (scripts/types.mjs); everything else in the entry is generated from the source.
// First written in Project Hub (web/src/blocks.d.ts) and moved here (BLK-107).

import type { ComponentType, ReactNode, HTMLAttributes, ButtonHTMLAttributes, InputHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes, ForwardRefExoticComponent, RefAttributes, CSSProperties, SVGProps, PointerEvent as ReactPointerEvent, KeyboardEvent as ReactKeyboardEvent } from "react";

/** Fired when a block changes the URL itself (useUrlState, patchUrl), so others re-read it. */
export const URL_EVENT: string;
/** Blocks NavMenu helper: the sum of numeric counts a folded menu section shows. */
export function foldTotal(items: { count?: number | string | null; hot?: boolean }[]): { total: number; hot: boolean };
/** PH-188: browser tab title, app first (from PageTitleProvider); the deepest screen wins. */
export const TITLE_STATUS: { busy: string; attention: string; done: string; new: string };
export type TitleStatusKey = keyof typeof TITLE_STATUS;
export interface PageTitleOptions { app?: string; status?: TitleStatusKey | string | null; sep?: string; max?: number }
export function pageTitle(parts: (string | null | undefined | false)[] | string, o?: PageTitleOptions): string;
export function usePageTitle(parts: (string | null | undefined | false)[] | string, o?: PageTitleOptions): string;
/** Blocks v0.78.0: names the app and tab icon once; the icon gets a dot for the showing page's status. */
export const TITLE_DOT: { busy: string; attention: string; done: string; new: string };
export const PageTitleProvider: ComponentType<{ app: string; icon?: string; children?: ReactNode }>;
export function useFavicon(href: string | null | undefined, o?: { dot?: string | null; size?: number }): void;

type Icon = ComponentType<{ className?: string }>;
export type Tone = "neutral" | "info" | "success" | "warning" | "danger" | "accent";
export type ButtonVariant = "primary" | "accent" | "danger" | "secondary" | "soft" | "soft-danger" | "ghost";

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> {
  variant?: ButtonVariant; size?: "xs" | "sm" | "md" | "lg";
  icon?: Icon; iconRight?: Icon; loading?: boolean;
  /** Icon-only: becomes aria-label + tooltip. Otherwise a tooltip. */
  label?: string; block?: boolean;
  /** Renders an <a>. */
  href?: string; target?: string; rel?: string;
  type?: "button" | "submit" | "reset";
}
export const Button: ForwardRefExoticComponent<ButtonProps & RefAttributes<HTMLButtonElement>>;

export interface BadgeProps { text?: string; children?: ReactNode; tone?: Tone; tones?: Record<string, Tone>; dot?: boolean; size?: "xs" | "sm"; className?: string; title?: string; /** No background, just the coloured text. */ plain?: boolean }
export function Badge(p: BadgeProps): ReactNode;

/** Other props go on the outer element (`as`, default <section>). */
export function Panel(p: Omit<HTMLAttributes<HTMLElement>, "title"> & { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children?: ReactNode; flush?: boolean; className?: string; bodyClassName?: string; as?: string | ComponentType<any> }): ReactNode;
export interface ChoiceItem<V extends string = string> { value: V; label: ReactNode; icon?: Icon; count?: number; disabled?: boolean; title?: string }
export function Tabs<V extends string = string>(p: { items: ChoiceItem<V>[]; value: V; onChange: (v: V) => void; label?: string; className?: string }): ReactNode;
export function StatCard(p: { label: ReactNode; value?: ReactNode; /** A number that counts up; `format` turns it into text. */ count?: number; format?: (n: number) => ReactNode; sub?: ReactNode; note?: ReactNode; title?: string; delta?: number; deltaSuffix?: string; deltaLabel?: string; invert?: boolean; onClick?: () => void; pressed?: boolean; disabled?: boolean; className?: string }): ReactNode;
export function StatGrid(p: { children?: ReactNode; cols?: number; className?: string; label?: string }): ReactNode;
/** Blocks v0.86.0: a pipeline's stages as one row of clickable StatCards. */
export function StageCards(p: { stages: { key: string; label: ReactNode; value?: ReactNode; count?: number; sub?: ReactNode; title?: string }[]; active?: string | null; onPick?: (key: string) => void; emptyClickable?: boolean; label?: string; cols?: number; className?: string }): ReactNode;
export function Segmented<V extends string = string>(p: { items: ChoiceItem<V>[]; value: V; onChange: (v: V) => void; label?: string; className?: string }): ReactNode;

export const Input: ForwardRefExoticComponent<InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean; "data-autofocus"?: boolean } & RefAttributes<HTMLInputElement>>;
export const Textarea: ForwardRefExoticComponent<TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean } & RefAttributes<HTMLTextAreaElement>>;
/** className goes on the wrapper; the rest on the <select>. */
export const Select: ForwardRefExoticComponent<SelectHTMLAttributes<HTMLSelectElement> & { active?: boolean } & RefAttributes<HTMLSelectElement>>;
export const SearchInput: ForwardRefExoticComponent<Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value"> & { value: string; onChange: (v: string) => void } & RefAttributes<HTMLInputElement>>;
export function Field(p: { label?: ReactNode; hint?: ReactNode; error?: ReactNode; htmlFor?: string; className?: string; children: ReactNode }): ReactNode;

export function EmptyState(p: { variant?: "empty" | "filtered" | "error"; icon?: Icon; title?: ReactNode; body?: ReactNode; action?: ReactNode; onClear?: () => void; onRetry?: () => void; clearLabel?: string; retryLabel?: string; compact?: boolean; className?: string }): ReactNode;
export function Skeleton(p: { className?: string; style?: CSSProperties }): ReactNode;
export function SkeletonStats(p: { count?: number }): ReactNode;
export function SkeletonRows(p: { rows?: number; cols?: number; label?: string }): ReactNode;
export function Banner(p: { children?: ReactNode; tone?: Tone; onRetry?: () => void; className?: string; id?: string }): ReactNode;
export const ErrorBanner: typeof Banner;

export interface FilterOption { value: string; label: string; count?: number }
export function FilterMenu(p: { label: string; allLabel?: string; options: FilterOption[]; value: string[]; onChange: (v: string[]) => void; className?: string; align?: "start" | "end"; search?: boolean | number; searchPlaceholder?: string }): ReactNode;
export function filterSummary(label: string, options: FilterOption[], value: string[], allLabel?: string): string;
// PH-149: the AI usage Calls list's filters.
export function RangeFilter(p: {
  label: string; allLabel?: string; value: [number | null, number | null]; bounds: [number, number]; step?: number;
  onChange: (min: number | null, max: number | null) => void; format?: (n: number) => string; formatValue?: (n: number) => string;
  upTo?: string; unit?: string; className?: string; align?: "start" | "end";
}): ReactNode;
export function useSavedFilters(prefKey: string, keys: string[], o?: { load?: (k: string) => Promise<unknown>; save?: (k: string, v: unknown) => Promise<unknown>; linkKeys?: string[] }): {
  filters: Record<string, string | null | undefined>; setFilters: (changes: Record<string, string | null>) => void; resetFilters: (extra?: Record<string, string | null>) => void;
};
export function listParam(v: string | null | undefined): string[];
export function listValue(values: string[]): string | null;
export function rangeParam(params: Record<string, string | null | undefined> | URLSearchParams | string, minKey: string, maxKey: string, legacyKey?: string | null): [number | null, number | null];
export function rangeBounds(values: number[], step?: number, picked?: (number | null)[]): [number, number];

/** Every typed word must match (prefix of a word; digits anywhere). */
export function matchesQuery(query: string, fields: (string | number | null | undefined)[]): boolean;
/** "$1,250": whole dollars with commas. */
export function money(n: number): string;
/** PH-267: n inside [min, max] (either null = open); a missing or non-number n is outside a set range. */
export function inRange(n: number | string | null | undefined, range?: [number | null, number | null]): boolean;
/** Wraps each typed word in <mark class="mk-mark">; the plain string when nothing matches. */
export function highlight(text: string, query: string): ReactNode;
/** A string kept in the URL query (?key=value), via history.replaceState. */
export function useUrlState(key: string, fallback?: string): [string, (v: string) => void];
/** PH-129: sortable table, card list on phones. */
export interface DataColumn<R> {
  key: string; label: ReactNode; render?: (value: any, row: R) => ReactNode; sortValue?: (row: R) => string | number;
  sortable?: boolean; align?: "left" | "right" | "center"; mobile?: "title" | "subtitle" | "badge" | "hide" | string; className?: string; width?: string | number;
}
export function DataTable<R>(p: {
  columns: DataColumn<R>[]; data: R[]; rowKey: (r: R) => string | number; onRowClick?: (r: R) => void; rowClassName?: (r: R) => string | undefined;
  /** v0.117.0: extra attributes (data-*, title) for a row and its phone card. */
  rowAttrs?: (r: R) => Record<string, unknown> | undefined;
  /** v0.117.0: grouped rows. Groups keep their order in `data`; sorting works inside each. Uncontrolled unless collapsed + onToggleGroup. */
  groupBy?: (r: R) => string | number; groupLabel?: (key: string, rows: R[]) => string; renderGroup?: (key: string, rows: R[]) => ReactNode; stickyGroups?: boolean;
  collapsed?: Record<string, boolean>; onToggleGroup?: (key: string) => void;
  /** v0.120.0: rows that open. renderExpanded draws the panel; uncontrolled unless expanded + onToggleExpanded. expandColumn={false}: no chevron, a control of yours opens it. */
  renderExpanded?: (r: R) => ReactNode; expanded?: Record<string, boolean>; onToggleExpanded?: (key: string | number, r: R) => void;
  expandLabel?: (r: R) => string; expandColumn?: boolean;
  /** false turns sorting off. Pass sortBy/sortDir/onSort to control it (e.g. server-side sorting). */
  sortable?: boolean; sortBy?: string | null; sortDir?: "asc" | "desc"; onSort?: (key: string, dir: "asc" | "desc") => void;
  defaultSort?: { key: string; dir: "asc" | "desc" };
  /** Own the column order with onReorder, or let the table keep it (`reorderable`, remembered under `storageKey`). */
  onReorder?: (from: number, to: number) => void; reorderable?: boolean; storageKey?: string;
  loading?: boolean; empty?: ReactNode; filtered?: boolean; onClearFilters?: () => void;
  stickyHeader?: boolean; dense?: boolean; maxHeight?: string | number; mobileCards?: boolean; singleLayout?: boolean; label?: string; className?: string;
}): ReactNode;
/** PH-129: which columns a table shows and in what order (this browser). */
export interface ColumnDef { key: string; label: string; hidden?: boolean; on?: boolean; locked?: boolean; noMove?: boolean; disabled?: boolean }
export interface ColumnMenu { columns: unknown; onToggle: unknown; onMove: unknown; onMoveTo?: unknown; onReset?: unknown }
export function useColumnOrder(prefKey: string, columns: ColumnDef[], o?: { storageKey?: string }): {
  columns: ColumnDef[]; allColumns: ColumnDef[]; order: string[]; isShown: (key: string) => boolean;
  onReorder: (from: number, to: number) => void; menu: ColumnMenu;
};
export function ColumnOrder(p: ColumnMenu & { label?: string; align?: "start" | "end"; className?: string; buttonClassName?: string }): ReactNode;
/** A list kept in the URL as one comma-separated param. */
export function useUrlList(key: string): [string[], (v: string[]) => void];
export const SearchIcon: ComponentType<SVGProps<SVGSVGElement>>;
export const XIcon: ComponentType<SVGProps<SVGSVGElement>>;
export const ChevronDownIcon: ComponentType<SVGProps<SVGSVGElement>>;
export const ChevronRightIcon: ComponentType<SVGProps<SVGSVGElement>>;
export const AlertIcon: ComponentType<SVGProps<SVGSVGElement>>;
export const CheckCircleIcon: ComponentType<SVGProps<SVGSVGElement>>;
export const InfoIcon: ComponentType<SVGProps<SVGSVGElement>>;

/** v0.100.0: a pane beside the page (docked from `breakpoint`, a full-screen dialog below it). */
export function SidePane(p: {
  open: boolean; onClose: () => void; title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; footer?: ReactNode; children?: ReactNode;
  label?: string; side?: "right" | "left"; breakpoint?: number; resizable?: boolean; width?: number | null; defaultWidth?: number;
  minWidth?: number; maxWidth?: number; onWidthChange?: (w: number | null) => void; persistKey?: string;
  closeLabel?: string; backLabel?: string; className?: string; bodyClassName?: string;
}): ReactNode;
export function SidePaneLayout(p: { pane?: ReactNode; children?: ReactNode; className?: string; mainClassName?: string }): ReactNode;
/** v0.119.0: a list and its content side by side, with a divider to drag and a way to hide the list. */
export function SplitPane(p: {
  side: ReactNode; children?: ReactNode; sideLabel?: string; defaultWidth?: number; minWidth?: number; maxWidth?: number; minMain?: number;
  hidden?: boolean; defaultHidden?: boolean; onHiddenChange?: (hidden: boolean) => void; onWidthChange?: (w: number | null) => void;
  persistKey?: string; resizeLabel?: string; className?: string; sideClassName?: string; mainClassName?: string;
}): ReactNode;
export function SplitPaneToggle(p: { hideLabel?: string; showLabel?: string; size?: "xs" | "sm" | "md" | "lg"; className?: string }): ReactNode;
export function useSplitPane(): { hidden: boolean; setHidden: (hidden: boolean) => void; width: number; sideId: string } | null;
export function Modal(p: { open: boolean; onClose?: () => void; title?: ReactNode; subtitle?: ReactNode; children?: ReactNode; footer?: ReactNode; size?: "sm" | "md" | "lg" | "xl" | "full"; side?: "center" | "right"; closeLabel?: string; className?: string }): ReactNode;
export type ToastPlace = "top-left" | "top-center" | "top-right" | "bottom-left" | "bottom-center" | "bottom-right";
/** v0.145.0 movableToasts: drag the toast stack to one of six places, saved per device under toastPlaceKey;
    defaultToastPlace is where it starts before anyone moves it. */
export function OverlayProvider(p: {
  children?: ReactNode; movableToasts?: boolean; toastPlaceKey?: string;
  defaultToastPlace?: ToastPlace | { phone?: ToastPlace; desktop?: ToastPlace } | null;
}): ReactNode;
export const TOAST_PLACES: readonly ToastPlace[];
export function nearestPlace(x: number, y: number, view: { width: number; height: number }, phone?: boolean): ToastPlace;
export function stepPlace(place: ToastPlace | null, key: string, phone?: boolean): ToastPlace | null;
export function useToastPlace(): { movable: boolean; place: ToastPlace | null; setPlace: (p: ToastPlace | null) => void };
type ToastDragHandlers = { onPointerDown?: (e: ReactPointerEvent<HTMLElement>) => void };
export function useToastDrag(): { handlers: ToastDragHandlers; grip: { "data-grip"?: true; onKeyDown?: (e: ReactKeyboardEvent<HTMLElement>) => void }; movable: boolean };
export function ToastDock(p: { children?: ReactNode }): ReactNode;
export interface ConfirmOptions { title: string; body?: ReactNode; confirmLabel?: string; cancelLabel?: string; danger?: boolean }
export function useConfirm(): (o: ConfirmOptions | string) => Promise<boolean>;
export function useAlert(): (o: { title: string; body?: ReactNode } | string) => Promise<boolean>;
type ToastOptions = { ms?: number; action?: { label: string; onClick: () => void } };
type ToastFn = (message: ReactNode, opts?: number | ToastOptions) => void;
export function useToast(): ToastFn & { success: ToastFn; error: ToastFn; info: ToastFn };

export type Theme = "system" | "light" | "dark";
export function useTheme(): [Theme, (t: Theme) => void];
export function ThemeSwitch(p: { className?: string; icons?: boolean; compact?: boolean }): ReactNode;

export interface AttachmentItem { id: number | string; name: string; mime: string; size: number; url?: string; thumbUrl?: string; pending?: boolean; error?: string; retry?: boolean; preview?: boolean }
export interface RejectedFile { file: File; reason: string }
export function FileDrop(p: { onFiles: (files: File[]) => void; onReject?: (r: RejectedFile[]) => void; accept?: string[]; maxSize?: number; multiple?: boolean; disabled?: boolean; label?: string; hint?: string; compact?: boolean; className?: string }): ReactNode;
export function AttachmentGrid<T extends AttachmentItem>(p: { items: T[]; onRemove?: (item: T) => void; onRetry?: (item: T) => void; removeLabel?: string; className?: string }): ReactNode;
export function checkFiles(files: File[], o?: { accept?: string[]; maxSize?: number }): { ok: File[]; rejected: RejectedFile[] };
export function formatBytes(n: number): string;
export function Lightbox(p: { open: boolean; onClose: () => void; src?: string; alt?: string; title?: ReactNode; footer?: ReactNode }): ReactNode;
export function usePasteFiles(ref: { current: HTMLElement | null } | null, onFiles: (files: File[]) => void, o?: { enabled?: boolean }): void;
/** PH-139: before/after (slider or side by side); defaultPos/onModeChange/onPosChange keep the view between images. */
export function CompareImages(p: { before?: string | null; after?: string | null; label?: string; beforeLabel?: string; afterLabel?: string; defaultMode?: "slider" | "side"; defaultPos?: number; onModeChange?: (m: "slider" | "side") => void; onPosChange?: (pos: number) => void; locale?: string; className?: string }): ReactNode;
/** PH-139 */
export function timeAgo(value: string | number | Date, now?: Date, o?: { maxDays?: number }): string;
export function Ago(props: { value: string | number | Date | null | undefined; prefix?: string; maxDays?: number; className?: string }): ReactNode;
// PH-194: a short action menu (a stash's ⋯).
/** A menu row: an action, a check item (checked), a radio item (radio + checked) or a submenu (items); onClick is optional on a submenu row. */
export type MenuItem =
  | { label: ReactNode; onClick?: () => void; danger?: boolean; disabled?: boolean; hidden?: boolean; icon?: Icon;
      /** Hint shown on the right, e.g. "⌘D". */ shortcut?: string; checked?: boolean; radio?: boolean;
      /** Stay open after a pick (ticking several boxes). */ keepOpen?: boolean; items?: MenuItem[] }
  | { heading: ReactNode; hidden?: boolean }
  | "sep";
export function MenuButton(p: { label: ReactNode; ariaLabel?: string; items: MenuItem[]; caret?: boolean; align?: "end" | "start"; variant?: ButtonVariant; size?: "xs" | "sm" | "md"; /** Added to the trigger's button classes. */ className?: string; /** Drop the button classes: className alone styles the trigger. */ unstyled?: boolean; menuClassName?: string; disabled?: boolean; fixed?: boolean; /** Go on the trigger button (tabIndex, data attributes). */ buttonProps?: Record<string, unknown>; /** Submenus as pages with Back (default "auto": touch screens and under 640px). */ pages?: "auto" | boolean }): ReactNode;
/** Copies text; resolves true when it worked. Call it from the click itself. */
export function copyText(text: string): Promise<boolean>;
export function CopyButton(p: { text: string; label?: string; variant?: ButtonVariant; size?: "xs" | "sm" | "md"; toast?: boolean | string; onCopied?: () => void; children?: ReactNode; className?: string }): ReactNode;
export function Toolbar(p: { children?: ReactNode; right?: ReactNode; className?: string }): ReactNode;
/** One saved UI choice (an object) in this browser (and on the account when load/save are given). */
export function useSavedPref<T>(key: string, o?: { load?: (key: string) => Promise<unknown>; save?: (key: string, v: T | null) => Promise<unknown>; fallback?: T; clean?: (v: T) => T | null }): [T, (v: T | null) => void];

export interface SessionUser { id: string | number; email: string | null; name: string | null; role: string; via?: "local" }
export function SessionProvider(p: { apiBase?: string; children?: ReactNode }): ReactNode;
export function useSession(): { user: SessionUser | null; loading: boolean; refresh: () => Promise<void>; signOut: () => Promise<void>; setUser: (u: SessionUser | null) => void; apiBase: string };
/** The page Chrome opens for the Android app's sign-in when the server has google.app.pageUri. onAnswer returning true takes the server's answer over. */
export function AppSignInPage(p: { appName?: string; logo?: string; apiBase?: string; onAnswer?: (body: Record<string, unknown>) => boolean | void; go?: (to: string) => void }): ReactNode;
export function LoginPage(p: { appName?: string; logo?: string; subtitle?: ReactNode; apiBase?: string; onSignedIn?: (u: SessionUser) => void; footer?: ReactNode; /** Google One Tap prompt (default on). */ oneTap?: boolean; /** In the Android app: `auto` starts by itself with the account used before; `pickerOnly` never goes through Chrome. */ appSignIn?: { auto?: boolean; pickerOnly?: boolean } }): ReactNode;
export function AuthGate(p: { login?: { appName?: string; logo?: string; subtitle?: ReactNode; apiBase?: string; footer?: ReactNode; appSignIn?: { auto?: boolean; pickerOnly?: boolean } }; loading?: ReactNode; children?: ReactNode }): ReactNode;
