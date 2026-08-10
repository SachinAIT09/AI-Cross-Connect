import type { PropertyRecord, RiskTier } from '../types/platform';
import type { QueueBucket } from './priority';
import { QUEUE_BUCKETS, priorityBand, scopeBand } from './priority';
import type { PriorityBand, ScopeBand } from './priority';

/**
 * Portfolio aggregation over a set of properties.
 *
 * Extracted from `WorkQueuePage`, where it was a `useMemo` inside the
 * component. It is pulled out for two reasons, and the second is the one that
 * matters:
 *
 *   1. `PropertyExplorer` counts the same things a second time, in its own
 *      component, with its own predicates.
 *   2. A batch run has no component. Scoring a territory produces a collection
 *      of `PropertyRecord`s and something has to summarise it — a headless
 *      runner, a scheduled job, or the dashboard reading batch output. None of
 *      those can call into a React render.
 *
 * Pure and synchronous: no React, no DOM, no data source. Give it properties,
 * get counts.
 */

export interface PortfolioSummary {
  total: number;
  /** Count per triage bucket. Buckets OVERLAP — see QUEUE_BUCKETS. */
  buckets: Record<QueueBucket, number>;
  byRisk: Record<RiskTier, number>;
  /** Properties with no risk tier — never assessed. Not a tier, so tracked apart. */
  unrated: number;
  byPriority: Record<PriorityBand, number>;
  byScope: Record<ScopeBand, number>;
  /** Assessed at least once — i.e. carries a risk tier. */
  assessed: number;
  /** Share of the set assessed, 0–1. Null when the set is empty. */
  assessedShare: number | null;
}

const EMPTY_RISK: Record<RiskTier, number> = { LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 };
const EMPTY_PRIORITY: Record<PriorityBand, number> = {
  'code-red': 0,
  high: 0,
  medium: 0,
  low: 0,
  unrated: 0,
};
const EMPTY_SCOPE: Record<ScopeBand, number> = {
  residential: 0,
  'multi-residential': 0,
  'out-of-scope': 0,
};

export function summarisePortfolio(properties: readonly PropertyRecord[]): PortfolioSummary {
  const byRisk = { ...EMPTY_RISK };
  const byPriority = { ...EMPTY_PRIORITY };
  const byScope = { ...EMPTY_SCOPE };
  let unrated = 0;

  for (const property of properties) {
    // `riskTier: null` means never assessed. Counting it as LOW would report an
    // unexamined parcel as a cleared one — the distinction the whole risk
    // engine is built to preserve.
    if (property.riskTier === null) unrated += 1;
    else byRisk[property.riskTier] += 1;

    byPriority[priorityBand(property)] += 1;
    byScope[scopeBand(property)] += 1;
  }

  /*
   * Buckets are filters, not a partition — a CRITICAL property is very often
   * also "needs review" and is counted in both. Deriving them from
   * QUEUE_BUCKETS rather than hand-writing predicates means the tiles and the
   * filter chips can never disagree about what a bucket means.
   */
  const buckets = Object.fromEntries(
    QUEUE_BUCKETS.map((b) => [b.key, properties.filter((p) => b.match(p)).length])
  ) as Record<QueueBucket, number>;

  const assessed = properties.length - unrated;

  return {
    total: properties.length,
    buckets,
    byRisk,
    unrated,
    byPriority,
    byScope,
    assessed,
    assessedShare: properties.length > 0 ? assessed / properties.length : null,
  };
}
