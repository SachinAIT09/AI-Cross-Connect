import { createContext, useContext } from 'react';

export type Theme = 'dark' | 'light';

/**
 * The key the preference is stored under.
 *
 * This is the ONLY thing this application persists. Everything else —
 * assessments, findings, imported datasets, the whole workflow — lives in
 * React state and is deliberately lost on refresh (see App.tsx's routing
 * comment). A theme that reset every reload would be a bug rather than a
 * design stance, so this one preference is a documented exception.
 */
export const THEME_STORAGE_KEY = 'pc-theme';

export interface ThemeApi {
  theme: Theme;
  toggleTheme: () => void;
}

export const ThemeContext = createContext<ThemeApi | null>(null);

export function useTheme(): ThemeApi {
  const api = useContext(ThemeContext);
  if (!api) throw new Error('useTheme must be used inside <ThemeProvider>');
  return api;
}
