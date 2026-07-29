import { clsx } from 'clsx';
import type { ReactNode } from 'react';

interface SectionCardProps {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  /** Removes the body padding — for tables that should meet the card edge. */
  flush?: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * The standard content container: titled header rail, optional actions on the
 * right, then the body. Replaces the ad-hoc `<section className="card">` +
 * `<h2>` pairs so every panel on the platform shares one rhythm.
 */
export const SectionCard = ({
  title,
  subtitle,
  icon,
  actions,
  flush = false,
  className,
  children,
}: SectionCardProps) => (
  <section className={clsx('scard', className)}>
    <header className="scard-head">
      {icon && <span className="scard-icon">{icon}</span>}
      <div className="scard-titles">
        <h2 className="scard-title">{title}</h2>
        {subtitle && <p className="scard-sub">{subtitle}</p>}
      </div>
      {actions && <div className="scard-actions">{actions}</div>}
    </header>
    <div className={clsx('scard-body', flush && 'is-flush')}>{children}</div>
  </section>
);
