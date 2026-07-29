import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { clsx } from 'clsx';
import { ToastContext } from './ToastContext';
import type { ToastApi } from './ToastContext';

const VISIBLE_MS = 2600;

interface ToastProviderProps {
  children: ReactNode;
}

export const ToastProvider = ({ children }: ToastProviderProps) => {
  const [message, setMessage] = useState('');
  const [visible, setVisible] = useState(false);
  // Bumped on every call so repeated identical messages still remount the text
  // node — an aria-live region ignores a "change" to the same string.
  const [seq, setSeq] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((next: string) => {
    setMessage(next);
    setSeq((n) => n + 1);
    setVisible(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setVisible(false), VISIBLE_MS);
  }, []);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const api = useMemo<ToastApi>(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      {/*
        Always mounted, never conditionally rendered: an aria-live region has
        to be in the DOM before its text changes or screen readers won't
        announce it. Only the `on` class toggles.
      */}
      <div id="toast" className={clsx(visible && 'on')} role="status" aria-live="polite">
        <span key={seq}>{message}</span>
      </div>
    </ToastContext.Provider>
  );
};
