import type { RiskDisposition } from '../../utils/risk';
import { DISPOSITION_LABEL } from '../../utils/risk';
import { clsx } from 'clsx';
import type { ReactNode } from 'react';
import type { AssessmentStatus, RiskTier } from '../../types/platform';

export type BadgeTone = 'neutral' | 'info' | 'ok' | 'warn' | 'danger' | 'ai';

interface StatusBadgeProps {
  tone?: BadgeTone;
  icon?: ReactNode;
  /** Adds a pulsing dot — for live/in-progress states. */
  live?: boolean;
  children: ReactNode;
}

export const StatusBadge = ({ tone = 'neutral', icon, live = false, children }: StatusBadgeProps) => (
  <span className={clsx('sbadge', `t-${tone}`)}>
    {live && <i className="sbadge-dot" aria-hidden="true" />}
    {icon}
    {children}
  </span>
);

const RISK_TONE: Record<RiskTier, BadgeTone> = {
  LOW: 'ok',
  MEDIUM: 'warn',
  HIGH: 'danger',
  CRITICAL: 'danger',
};

/**
 * The single risk headline.
 *
 * `disposition` wins when the property has one, because it is the answer in the
 * client's vocabulary and it is what the report headlines. `tier` is the score
 * band and is only shown when no determination has been reached yet.
 *
 * They are computed differently and CAN disagree — a parcel whose containment
 * is undetermined scores 0 (tier LOW) with disposition REQUIRES_REVIEW. Badging
 * the tier here meant that property read "LOW" in the queue and "requires
 * review" on its own report.
 */
export const RiskBadge = ({
  tier,
  disposition,
}: {
  tier: RiskTier;
  disposition?: RiskDisposition | null;
}) => {
  if (disposition) {
    const tone: BadgeTone =
      disposition === 'HIGH_RISK' ? 'danger' : disposition === 'LOW_RISK' ? 'ok' : 'warn';
    return (
      <span
        className={clsx('sbadge', `t-${tone}`, tier === 'CRITICAL' && 'is-critical')}
        title={`Score band ${tier}`}
      >
        {DISPOSITION_LABEL[disposition]}
      </span>
    );
  }
  return (
    <span className={clsx('sbadge', `t-${RISK_TONE[tier]}`, tier === 'CRITICAL' && 'is-critical')}>
      {tier}
    </span>
  );
};

const STATUS_TONE: Record<AssessmentStatus, BadgeTone> = {
  'Not assessed': 'neutral',
  'In review': 'info',
  Assessed: 'ok',
  Escalated: 'danger',
};

export const AssessmentStatusBadge = ({ status }: { status: AssessmentStatus }) => (
  <StatusBadge tone={STATUS_TONE[status]}>{status}</StatusBadge>
);
