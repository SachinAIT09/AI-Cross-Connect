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

export const RiskBadge = ({ tier }: { tier: RiskTier }) => (
  <span className={clsx('sbadge', `t-${RISK_TONE[tier]}`, tier === 'CRITICAL' && 'is-critical')}>
    {tier}
  </span>
);

const STATUS_TONE: Record<AssessmentStatus, BadgeTone> = {
  'Not assessed': 'neutral',
  'In review': 'info',
  Assessed: 'ok',
  Escalated: 'danger',
};

export const AssessmentStatusBadge = ({ status }: { status: AssessmentStatus }) => (
  <StatusBadge tone={STATUS_TONE[status]}>{status}</StatusBadge>
);
