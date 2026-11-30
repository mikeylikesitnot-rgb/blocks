/* PdfWorkbench's ribbon icons: inline SVG on the kit's 24px grid, currentColor, 1em square
   (size them with font-size). Kept here, not in src/icons.jsx, so apps without PDFs don't carry them.
   Icons the kit already has are re-exported from it, not drawn again. */
export { PlusIcon as AddIcon, SearchIcon, TrashIcon as DeleteIcon, XIcon as CloseIcon } from '../icons.jsx';
const base = {
  viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75,
  strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
};
const make = (d) => function Icon({ className = '', ...p }) {
  return <svg {...base} className={`mk-icon ${className}`} {...p}>{d}</svg>;
};

export const PdfFileIcon = make(<><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" /><path d="M14 3v5h5M8 13h8M8 17h5" /></>);
export const OpenIcon = make(<path d="M3 7a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />);
export const UndoIcon = make(<><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></>);
export const MinusIcon = make(<path d="M5 12h14" />);
export const DownloadIcon = make(<path d="M12 4v12M7 11l5 5 5-5M5 20h14" />);
export const UpIcon = make(<path d="m6 15 6-6 6 6" />);
export const DownIcon = make(<path d="m6 9 6 6 6-6" />);
export const LeftIcon = make(<path d="m15 6-6 6 6 6" />);
export const RightIcon = make(<path d="m9 6 6 6-6 6" />);
export const PagesIcon = make(<><rect x="4" y="3" width="11" height="14" rx="1" /><path d="M9 21h10a1 1 0 0 0 1-1V8" /></>);
export const BookmarkIcon = make(<path d="M6 3h12v18l-6-4-6 4z" />);
export const CursorIcon = make(<path d="m5 3 14 7-6 2-2 6z" />);
export const TypeIcon = make(<path d="M5 6V4h14v2M12 4v16M9 20h6" />);
export const EditIcon = make(<><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="m13 7 4 4" /></>);
export const HighlightIcon = make(<><path d="m9 11-5 5v4h4l5-5" /><path d="m9 11 6-6 4 4-6 6z" /></>);
export const DrawIcon = make(<path d="M3 17c3-4 5-4 7-1s4 3 6-1 3-5 5-4" />);
export const NoteIcon = make(<path d="M4 4h16v12H9l-5 4z" />);
export const StampIcon = make(<path d="M9 3h6v6l3 3v3H6v-3l3-3zM5 20h14" />);
export const DateIcon = make(<><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>);
export const SignIcon = make(<path d="M3 17c2-6 4-9 5-9s-1 9 1 9 3-6 4-6 0 6 2 6 2-2 3-2M3 21h18" />);
export const InitialsIcon = make(<path d="m5 18 3-12 3 12M6 14h4M14 6v12h3a3 3 0 0 0 0-6h-3" />);
export const FindIcon = make(<><circle cx="10" cy="10" r="6" /><path d="m20 20-5.5-5.5M7 10h6" /></>);
export const RotateLeftIcon = make(<><path d="M3 4v6h6" /><path d="M3.5 10A9 9 0 1 1 6 17" /></>);
export const RotateRightIcon = make(<><path d="M21 4v6h-6" /><path d="M20.5 10A9 9 0 1 0 18 17" /></>);
export const ExtractIcon = make(<><rect x="4" y="3" width="12" height="16" rx="1" /><path d="M14 13h7M18 10l3 3-3 3" /></>);
export const SplitIcon = make(<><rect x="3" y="4" width="7" height="16" rx="1" /><rect x="14" y="4" width="7" height="16" rx="1" /></>);
export const CompressIcon = make(<path d="M8 3v6l4 4 4-4V3M12 13v8M8 21h8" />);
export const WordIcon = make(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="m7 9 2 7 3-5 3 5 2-7" /></>);
export const ExcelIcon = make(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="m8 8 8 8M16 8l-8 8" /></>);
export const TextFileIcon = make(<><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" /><path d="M14 3v5h5M9 13h6M9 17h6" /></>);
export const ImageIcon = make(<><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="m21 17-5-5-9 8" /></>);
export const ScanIcon = make(<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10" />);
export const GridIcon = make(<><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>);
export const FitWidthIcon = make(<path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4" />);
export const RedoIcon = make(<><path d="m15 14 5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></>);
export const PrintIcon = make(<><path d="M7 9V3h10v6" /><rect x="3" y="9" width="18" height="8" rx="1" /><path d="M7 14h10v7H7z" /></>);
export const FitPageIcon = make(<><rect x="6" y="3" width="12" height="18" rx="1" /><path d="M9 8h6M9 12h6M9 16h4" /></>);
export const RectIcon = make(<rect x="4" y="6" width="16" height="12" rx="1" />);
export const OvalIcon = make(<ellipse cx="12" cy="12" rx="8.5" ry="6.5" />);
export const LineIcon = make(<path d="M5 19 19 5" />);
export const ArrowIcon = make(<><path d="M5 19 18 6" /><path d="M10 6h8v8" /></>);
export const CalloutIcon = make(<><rect x="9" y="4" width="12" height="9" rx="1" /><path d="M9 11 3 20M12 7.5h6M12 10h4" /></>);
export const CommentsIcon = make(<><path d="M3 5h12v9H8l-4 3v-3H3z" /><path d="M15 9h6v8h-1v3l-3-3h-6v-3" /></>);
export const TextFieldIcon = make(<><rect x="3" y="7" width="18" height="10" rx="1.5" /><path d="M7 10v4" /></>);
export const CheckboxIcon = make(<><rect x="4" y="4" width="16" height="16" rx="2" /><path d="m8 12 3 3 5-6" /></>);
export const DateFieldIcon = make(<><rect x="3" y="7" width="18" height="10" rx="1.5" /><path d="M7 12h2M11 12h2M15 12h2" /></>);
export const SignFieldIcon = make(<><rect x="3" y="5" width="18" height="14" rx="1.5" /><path d="M6 15c1.5-3 2.5-5 3-5s-.5 5 1 5 2-3 3-3 0 3 1.5 3M6 17h12" /></>);
export const DetectIcon = make(<><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" /><path d="M8 14h8" strokeDasharray="2 2" /></>);
export const PageNumberIcon = make(<><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" /><path d="M14 3v5h5" /><path d="M11 15.5l1.2-.9V19" /></>);
export const HeaderFooterIcon = make(<><rect x="5" y="3" width="14" height="18" rx="1" /><path d="M8 6.5h8M8 17.5h8" /><path d="M8 11h8M8 13.5h5" strokeOpacity=".45" /></>);
export const WatermarkIcon = make(<><rect x="5" y="3" width="14" height="18" rx="1" /><path d="M8.5 16.5 15.5 7.5" strokeDasharray="2 1.6" /></>);
export const BatesIcon = make(<><rect x="5" y="3" width="14" height="18" rx="1" /><path d="M9 17h1M11.5 17h1M14 17h1" /><path d="M8 7h8M8 10h6" strokeOpacity=".45" /></>);
// PH-232: combine and page tools.
export const CombineIcon = make(<><path d="M8 3H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3M16 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-3" /><path d="M12 9v12M8.5 17.5 12 21l3.5-3.5" /></>);
export const BlankPageIcon = make(<><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" /><path d="M14 3v5h5M12 11v6M9 14h6" /></>);
export const DuplicateIcon = make(<><rect x="8" y="8" width="12" height="13" rx="1.5" /><path d="M16 8V4.5A1.5 1.5 0 0 0 14.5 3h-9A1.5 1.5 0 0 0 4 4.5v11A1.5 1.5 0 0 0 5.5 17H8" /></>);
export const ReplaceIcon = make(<><rect x="3" y="3" width="8" height="10" rx="1" /><rect x="13" y="11" width="8" height="10" rx="1" /><path d="M15 3h3a2 2 0 0 1 2 2v3M18.5 6.5 20 8l1.5-1.5M9 21H6a2 2 0 0 1-2-2v-3M5.5 17.5 4 16l-1.5 1.5" /></>);
export const CropIcon = make(<path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14" />);
export const ResizeIcon = make(<><rect x="4" y="4" width="16" height="16" rx="1.5" /><path d="M9 15l6-6M11 9h4v4" /></>);
export const MoreIcon = make(<><circle cx="5.5" cy="12" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /><circle cx="18.5" cy="12" r="1.2" fill="currentColor" /></>);
export const LockIcon = make(<><rect x="5" y="11" width="14" height="10" rx="1.5" /><path d="M8 11V7.5a4 4 0 0 1 8 0V11" /></>);
export const UnlockIcon = make(<><rect x="5" y="11" width="14" height="10" rx="1.5" /><path d="M8 11V7.5a4 4 0 0 1 7.7-1.5" /></>);
// PH-234 Smart Tools.
export const SummaryIcon = make(<><path d="M5 6h14M5 10h14M5 14h9M5 18h6" /><path d="m18 15 .7 1.6 1.6.7-1.6.7-.7 1.6-.7-1.6-1.6-.7 1.6-.7z" /></>);
export const ChatIcon = make(<><path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-9l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" /><path d="M8 10h8M8 13h5" /></>);
export const CarIcon = make(<><path d="M5 16V12l2-5h10l2 5v4" /><path d="M3 16h18v2a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1v-1H7v1a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" /><path d="M5 12h14" /><circle cx="7.5" cy="14.5" r=".8" fill="currentColor" /><circle cx="16.5" cy="14.5" r=".8" fill="currentColor" /></>);
// PH-235/236: Nitro-style status bar and Properties panel.
export const FirstPageIcon = make(<path d="M6 5h12M6 17l6-6 6 6" />);
export const LastPageIcon = make(<path d="M6 19h12M6 7l6 6 6-6" />);
export const SinglePageIcon = make(<><rect x="6" y="4" width="12" height="16" rx="1" /><path d="M9 9h6M9 13h6" /></>);
export const ContinuousIcon = make(<><rect x="6" y="2" width="12" height="9" rx="1" /><rect x="6" y="13" width="12" height="9" rx="1" /></>);
export const PropertiesIcon = make(<><rect x="3" y="4" width="18" height="16" rx="1" /><path d="M15 4v16M17.5 8h1M17.5 11h1M17.5 14h1" /></>);
