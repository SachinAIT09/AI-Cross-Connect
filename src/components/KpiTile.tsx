import type { ReactNode } from 'react';

interface KpiTileProps {
  label: string;
  value: ReactNode;
  suffix?: string;
  sub?: string;
  /** Tooltip explaining how the figure is derived. */
  help?: string;
}

export const KpiTile = ({ label, value, suffix, sub, help }: KpiTileProps) => (
  <div className="kpi">
    <div className="k">
      {label}
      {help && (
        <span className="info" title={help} aria-hidden="true">
          {' '}
          ⓘ
        </span>
      )}
    </div>
    <div className="v">
      {value}
      {suffix && <small>{suffix}</small>}
    </div>
    {sub && <div className="s">{sub}</div>}
  </div>
);
