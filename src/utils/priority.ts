import type { PropertyRecord, RiskTier } from '../types/platform';

/**
 * Portfolio triage.
 *
 * The client's framing, verbatim: given the annual quota, they want the
 * territory sorted into "these are the ones that are highly unlikely, these are
 * the ones that are maybes, and here's the ones that are kind of code red".
 *
 * That is a ranking question, not a scoring one — `assessRisk` already answers
 * "how bad is this property". What was missing is "which one do I open first",
 * across thousands of parcels where most have never been assessed at all.
 *
 * Deliberately derived, never stored: a band is a view over the tier and the
 * assessment status, so it can never drift out of sync with them.
 */

export type PriorityBand = 'code-red' | 'high' | 'medium' | 'low' | 'unrated';

export const PRIORITY_LABEL: Record<PriorityBand, string> = {
  'code-red': 'Code Red',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  unrated: 'Unrated',
};

/**
 * Ordering for the queue's default sort. Unrated sits ABOVE low, not below:
 * a parcel nobody has looked at is a bigger open question than one that was
 * assessed and came back clear. Sorting it to the bottom is how a territory
 * ends up with a permanently unexamined tail.
 */
export const PRIORITY_ORDER: Record<PriorityBand, number> = {
  'code-red': 5,
  high: 4,
  medium: 3,
  unrated: 2,
  low: 1,
};

export function priorityBand(property: PropertyRecord): PriorityBand {
  if (property.riskTier === 'CRITICAL') return 'code-red';
  if (property.riskTier === 'HIGH') return 'high';
  if (property.riskTier === 'MEDIUM') return 'medium';
  if (property.riskTier === 'LOW') return 'low';
  return 'unrated';
}

/** The queue buckets, as the client named them. */
export type QueueBucket = 'all' | 'code-red' | 'high' | 'needs-review' | 'low' | 'pending';

/*
 * These are FILTERS, not a partition — a Code Red property is very often also
 * "needs review", and should appear under both. Forcing them to be mutually
 * exclusive would mean an inspector filtering to "Needs Review" never sees the
 * most urgent items in it.
 */
export const QUEUE_BUCKETS: {
  key: QueueBucket;
  label: string;
  match: (p: PropertyRecord) => boolean;
}[] = [
  { key: 'all', label: 'All', match: () => true },
  { key: 'code-red', label: 'Code Red', match: (p) => p.riskTier === 'CRITICAL' },
  { key: 'high', label: 'High Risk', match: (p) => p.riskTier === 'HIGH' },
  {
    key: 'needs-review',
    label: 'Needs Review',
    match: (p) => p.assessmentStatus === 'In review' || p.assessmentStatus === 'Escalated',
  },
  { key: 'low', label: 'Low Risk', match: (p) => p.riskTier === 'LOW' },
  { key: 'pending', label: 'Pending', match: (p) => p.assessmentStatus === 'Not assessed' },
];

/**
 * Residential scope.
 *
 * The client was explicit that the programme covers residential and
 * multi-residential only — "the non-residential are being assessed in other
 * ways because they have other hazards".
 *
 * This CLASSIFIES rather than excludes. An imported dataset may well carry
 * commercial parcels, and silently dropping rows a customer supplied is its own
 * failure; they are labelled out-of-scope and filterable instead.
 */
export type ScopeBand = 'residential' | 'multi-residential' | 'out-of-scope';

export const SCOPE_LABEL: Record<ScopeBand, string> = {
  residential: 'Residential',
  'multi-residential': 'Multi-residential',
  'out-of-scope': 'Out of scope',
};

const MULTI = /multi[- ]?(unit|family|residential)|duplex|triplex|apartment|condo/i;
const RESIDENTIAL = /residen|single-family|dwelling|home|rural/i;

export function scopeBand(property: PropertyRecord): ScopeBand {
  // propertyType is the richer signal — customerClass collapses every flavour
  // of residential into one member, losing multi-unit entirely.
  if (MULTI.test(property.propertyType)) return 'multi-residential';
  if (RESIDENTIAL.test(property.propertyType)) return 'residential';
  if (property.customer.customerClass === 'Residential') return 'residential';
  return 'out-of-scope';
}

/** Re-exported so consumers do not need two imports for one concept. */
export type { RiskTier };
