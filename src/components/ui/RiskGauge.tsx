import { clsx } from 'clsx';
import type { RiskTier } from '../../types/platform';
import { RISK_TIER_CLASS } from '../../types/platform';

interface RiskGaugeProps {
  score: number;
  tier: RiskTier;
  /** Rendered diameter in px. */
  size?: number;
  label?: string;
}

/**
 * A 270° arc gauge. Pure SVG with a stroke-dashoffset transition, so it sweeps
 * up to the score on mount without any animation library. The track is a fixed
 * three-quarter circle with the gap at the bottom, which reads as a dial rather
 * than a progress ring.
 */
export const RiskGauge = ({ score, tier, size = 180, label = 'Risk score' }: RiskGaugeProps) => {
  const stroke = Math.round(size * 0.085);
  const r = (size - stroke) / 2 - 2;
  const cx = size / 2;
  const cy = size / 2;
  const circumference = 2 * Math.PI * r;
  const sweep = 0.75; // 270°
  const arc = circumference * sweep;
  const clamped = Math.max(0, Math.min(100, score));
  const filled = arc * (clamped / 100);

  return (
    <div className={clsx('gauge', RISK_TIER_CLASS[tier])} style={{ width: size }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={`${label}: ${clamped} out of 100, ${tier} risk`}
      >
        {/* Rotated so the 90° gap sits at the bottom of the dial. */}
        <g transform={`rotate(135 ${cx} ${cy})`}>
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            className="gauge-track"
            strokeDasharray={`${arc} ${circumference}`}
          />
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            className="gauge-fill"
            strokeDasharray={`${filled} ${circumference}`}
          />
        </g>
      </svg>

      <div className="gauge-center">
        <div className="gauge-score">{clamped}</div>
        <div className="gauge-tier">{tier}</div>
        <div className="gauge-cap">out of 100</div>
      </div>
    </div>
  );
};
