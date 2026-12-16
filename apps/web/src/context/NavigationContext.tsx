import { createContext, useContext } from 'react';

export interface NavigationControls {
  /** Opens the sidebar as a drawer on small screens. */
  openNavigation: () => void;
}

const NavigationContext = createContext<NavigationControls | null>(null);

export const NavigationProvider = NavigationContext.Provider;

/**
 * The page headers live inside each route, the sidebar lives in the shell.
 * Returns null outside the shell (tests, auth pages), where there is no
 * sidebar to open.
 */
export function useNavigationControls(): NavigationControls | null {
  return useContext(NavigationContext);
}
