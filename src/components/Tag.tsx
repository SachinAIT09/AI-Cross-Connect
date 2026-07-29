import { clsx } from 'clsx';
import type { ReactNode } from 'react';

/**
 * Provenance chips. The mockup also defines `meter` and `billing` variants;
 * they are omitted here because this app has no metering or billing
 * integration, and a chip claiming a source we never read would be a lie.
 */
export type TagVariant = 'records' | 'photo' | 'prefill';

interface TagProps {
  variant: TagVariant;
  title?: string;
  children: ReactNode;
}

export const Tag = ({ variant, title, children }: TagProps) => (
  <span className={clsx('tag', variant)} title={title}>
    {children}
  </span>
);
