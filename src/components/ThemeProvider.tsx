import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { THEME_STORAGE_KEY, ThemeContext } from './ThemeContext';
import type { Theme, ThemeApi } from './ThemeContext';

interface ThemeProviderProps {
  children: ReactNode;
}

/**
 * Reads the stored preference.
 *
 * Light is the default and the fallback for everything: no stored value, an
 * unrecognised value, or a `localStorage` that throws (Safari private mode,
 * or an embedded context where storage is blocked).
 *
 * Every enterprise console this product sits beside — Salesforce, ServiceNow,
 * Dynamics, ArcGIS Online, Azure Portal — opens light, and utility staff read
 * these screens for hours under office lighting. Dark remains one click away
 * and is fully supported; it is a preference, not the front door.
 *
 * The OS `prefers-color-scheme` is deliberately NOT consulted: a demo should
 * look identical on every machine it is opened on.
 */
function readStoredTheme(): Theme {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export const ThemeProvider = ({ children }: ThemeProviderProps) => {
  // Lazy initialiser: reads storage once on mount rather than on every render.
  // index.html stamps the same attribute before first paint to avoid a flash;
  // this just brings React's state in line with what is already on the page.
  const [theme, setTheme] = useState<Theme>(readStoredTheme);

  useEffect(() => {
    // The attribute goes on <html>, not on the app's own wrapper: `body`
    // paints the page ground (`background: var(--grad-page)`), and body sits
    // outside React's #root. Scoping the attribute any deeper would leave the
    // page framed in the other theme's canvas colour.
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Storage unavailable — the toggle still works for this session, it
      // just won't survive a reload. Not worth surfacing to the user.
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((current) => (current === 'dark' ? 'light' : 'dark'));
  }, []);

  const api = useMemo<ThemeApi>(() => ({ theme, toggleTheme }), [theme, toggleTheme]);

  return <ThemeContext.Provider value={api}>{children}</ThemeContext.Provider>;
};
