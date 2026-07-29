import { clsx } from 'clsx';
import type { ReactNode } from 'react';

export type PillVariant = 'high' | 'mod' | 'low' | 'neutral';

interface PillProps {
  variant?: PillVariant;
  /** Renders `.pill.neutral.b` — a neutral pill that still reads as emphasis. */
  bold?: boolean;
  title?: string;
  children: ReactNode;
}

export const Pill = ({ variant = 'neutral', bold = false, title, children }: PillProps) => (
  <span className={clsx('pill', variant, bold && 'b')} title={title}>
    {children}
  </span>
);
