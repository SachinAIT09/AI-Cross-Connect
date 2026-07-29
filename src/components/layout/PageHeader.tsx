import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

export interface Crumb {
  label: string;
  onClick?: () => void;
}

interface PageHeaderProps {
  crumbs?: Crumb[];
  title: ReactNode;
  subtitle?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
}

export const PageHeader = ({ crumbs, title, subtitle, meta, actions }: PageHeaderProps) => (
  <header className="pagehead">
    {crumbs && crumbs.length > 0 && (
      <nav className="crumbs" aria-label="Breadcrumb">
        {crumbs.map((c, i) => (
          <span key={`${c.label}-${i}`} className="crumb">
            {c.onClick ? (
              <button type="button" onClick={c.onClick}>
                {c.label}
              </button>
            ) : (
              <span aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{c.label}</span>
            )}
            {i < crumbs.length - 1 && <ChevronRight size={13} aria-hidden="true" />}
          </span>
        ))}
      </nav>
    )}

    <div className="pagehead-row">
      <div className="pagehead-titles">
        <h1 className="pagehead-title">{title}</h1>
        {subtitle && <p className="pagehead-sub">{subtitle}</p>}
        {meta && <div className="pagehead-meta">{meta}</div>}
      </div>
      {actions && <div className="pagehead-actions">{actions}</div>}
    </div>
  </header>
);
