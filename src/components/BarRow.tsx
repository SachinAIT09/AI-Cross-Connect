import { clsx } from 'clsx';

interface BarRowProps {
  label: string;
  /** Long-form text for the row tooltip, when `label` is an abbreviation. */
  title?: string;
  /** 0–100. Clamped, so a bad input can't overflow the track. */
  percent: number;
  value: string;
  color?: string;
  narrow?: boolean;
}

export const BarRow = ({ label, title, percent, value, color, narrow = false }: BarRowProps) => {
  const width = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));

  return (
    <div className="barrow" title={title}>
      <span className="lbl">{label}</span>
      <span className="track">
        <span className="fill" style={{ width: `${width}%`, background: color }} />
      </span>
      <span className={clsx('val', narrow && 'narrow')}>{value}</span>
    </div>
  );
};
