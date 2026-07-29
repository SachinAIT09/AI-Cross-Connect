import { clsx } from 'clsx';
import { confidenceToStrength } from '../utils/confidence';

interface StrengthMeterProps {
  confidence: number;
}

/** Renders nothing when confidence is unscored (<= 0). */
export const StrengthMeter = ({ confidence }: StrengthMeterProps) => {
  const strength = confidenceToStrength(confidence);
  if (!strength) return null;

  return (
    <span className="strength">
      <span className="pips" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((i) => (
          <i key={i} className={clsx(i < strength.pips && 'on')} />
        ))}
      </span>
      <span className="word">
        {strength.word} ({Math.round(confidence * 100)}%)
      </span>
    </span>
  );
};
