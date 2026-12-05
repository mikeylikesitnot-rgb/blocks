import { createContext, useContext } from 'react';

/**
 * What SidebarLayout tells the menu inside it. `rail`: the sidebar is showing
 * as an icons-only strip right now (desktop, rail mode, not opened), so the
 * menu draws icons with names as tooltips and ignores folded sections.
 */
export const ShellContext = createContext({ rail: false });
export const useShell = () => useContext(ShellContext);
