import { clsx } from 'clsx';
import { AlertTriangle, Check, Droplets, TrendingDown } from 'lucide-react';
import type { ConsumptionProfile } from '../types/platform';

interface ConsumptionPanelProps {
  consumption: ConsumptionProfile;
  lotSizeAcres: number | null;
}

/**
 * Billing history as a cross-connection signal.
 *
 * For residential work this is the strongest and cheapest auxiliary-supply
 * indicator available: a property irrigating from a private well shows summer
 * consumption far below comparable lots, because that outdoor demand never
 * crosses the meter. The utility already holds this data — no imagery, no
 * model call, no cost.
 */
export const ConsumptionPanel = ({ consumption, lotSizeAcres }: ConsumptionPanelProps) => {
  if (consumption.monthly.length === 0) {
    return (
      <div className="emptystate">
        <Droplets size={24} />
        <p className="emptystate-title">No billing history linked</p>
        <p className="emptystate-text">
          This parcel has no service account attached, so consumption cannot be compared against
          the district.
        </p>
      </div>
    );
  }

  const peak = Math.max(...consumption.monthly, consumption.districtSummerMedian);
  const ratio =
    consumption.districtSummerMedian > 0
      ? consumption.summerAverage / consumption.districtSummerMedian
      : 1;
  const shortfall = Math.round((1 - ratio) * 100);
  const flagged = consumption.signal === 'possible-auxiliary';

  return (
    <div className="consumption">
      <div className={clsx('consumption-verdict', flagged ? 'is-flagged' : 'is-normal')}>
        <span className="consumption-verdict-icon">
          {flagged ? <AlertTriangle size={16} /> : <Check size={16} strokeWidth={3} />}
        </span>
        <div>
          <strong>
            {flagged
              ? 'Consumption pattern suggests an auxiliary supply'
              : 'Consumption pattern is unremarkable'}
          </strong>
          <p>
            {flagged
              ? `Summer usage averages ${consumption.summerAverage.toFixed(1)} kgal — ${shortfall}% below the district median of ${consumption.districtSummerMedian.toFixed(1)} kgal for comparable lots${lotSizeAcres ? ` (${lotSizeAcres} acre)` : ''}. Outdoor demand appears not to be crossing the meter.`
              : `Summer usage averages ${consumption.summerAverage.toFixed(1)} kgal against a district median of ${consumption.districtSummerMedian.toFixed(1)} kgal. Seasonal lift is consistent with mains irrigation.`}
          </p>
        </div>
      </div>

      <div className="consumption-chart" role="img" aria-label="24 months of metered consumption">
        {/* District median reference line — the comparison that carries the meaning. */}
        <span
          className="consumption-median"
          style={{ bottom: `${(consumption.districtSummerMedian / peak) * 100}%` }}
        >
          <i />
          <b className="mono">district summer median {consumption.districtSummerMedian.toFixed(1)}</b>
        </span>

        <div className="consumption-bars">
          {consumption.monthly.map((value, i) => {
            const isSummer = i % 12 >= 8;
            return (
              <span
                key={`${consumption.labels[i]}-${i}`}
                className={clsx('consumption-bar', isSummer && 'is-summer', flagged && isSummer && 'is-flagged')}
                style={{ height: `${(value / peak) * 100}%` }}
                title={`${consumption.labels[i]}: ${value.toFixed(1)} kgal`}
              />
            );
          })}
        </div>
      </div>

      <div className="consumption-axis mono">
        <span>{consumption.labels[0]}</span>
        <span>{consumption.labels[11]}</span>
        <span>{consumption.labels[consumption.labels.length - 1]}</span>
      </div>

      <dl className="consumption-stats">
        <div>
          <dt>Summer average</dt>
          <dd className="mono">{consumption.summerAverage.toFixed(1)} kgal</dd>
        </div>
        <div>
          <dt>Winter average</dt>
          <dd className="mono">{consumption.winterAverage.toFixed(1)} kgal</dd>
        </div>
        <div>
          <dt>Seasonal lift</dt>
          <dd className="mono">
            {consumption.winterAverage > 0
              ? `${(consumption.summerAverage / consumption.winterAverage).toFixed(1)}×`
              : '—'}
          </dd>
        </div>
        <div>
          <dt>vs. district</dt>
          <dd className={clsx('mono', flagged && 'is-down')}>
            {flagged && <TrendingDown size={12} />}
            {ratio >= 1 ? '+' : '−'}
            {Math.abs(Math.round((ratio - 1) * 100))}%
          </dd>
        </div>
      </dl>

      <p className="scard-note">
        Highlighted bars are irrigation-season months. A property drawing outdoor water from the
        mains typically lifts 2.5–3× over its winter baseline.
      </p>
    </div>
  );
};
