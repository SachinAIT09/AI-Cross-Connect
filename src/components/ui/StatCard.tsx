import { clsx } from 'clsx';
import type { ReactNode } from 'react';

export type StatTone = 'default' | 'ok' | 'warn' | 'danger' | 'ai';

interface StatCardProps {
  label: string;
  value: ReactNode;
  suffix?: string;
  /** Small line under the value — a delta, a qualifier, a count. */
  delta?: string;
  deltaTone?: 'up' | 'down' | 'flat';
  icon?: ReactNode;
  tone?: StatTone;
  /** Tooltip explaining how the figure is derived. */
  help?: string;
  chart?: ReactNode;
  onClick?: () => void;
}

/**
 * The dashboard KPI card. Bigger and more structured than the in-assessment
 * `KpiTile`, which is kept as-is for the compact hero strip.
 */
export const StatCard = ({
  label,
  value,
  suffix,
  delta,
  deltaTone = 'flat',
  icon,
  tone = 'default',
  help,
  chart,
  onClick,
}: StatCardProps) => {
  const Tag = onClick ? 'button' : 'div';

  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={clsx('statcard', `tone-${tone}`, onClick && 'is-clickable')}
      title={help}
    >
      <div className="statcard-top">
        <span className="statcard-label">{label}</span>
        {icon && <span className="statcard-icon">{icon}</span>}
      </div>

      <div className="statcard-value">
        {value}
        {suffix && <small>{suffix}</small>}
      </div>

      <div className="statcard-foot">
        {delta && <span className={clsx('statcard-delta', `d-${deltaTone}`)}>{delta}</span>}
        {chart && <span className="statcard-chart">{chart}</span>}
      </div>
    </Tag>
  );
};
