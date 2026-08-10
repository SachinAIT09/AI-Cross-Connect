import type { StoredAssessment } from '../data/demoAssessments';
import type { PropertyRecord } from '../types/platform';
import { summarisePortfolio } from './portfolio';
import { isTestOverdue } from './reconcile';

/**
 * Every figure the dashboard shows, computed from the data actually loaded.
 *
 * The dashboard previously read `DASHBOARD_STATS` — a module constant of
 * thirty-odd literals — while `DashboardPageProps` did not even receive
 * `properties`. So importing a customer's dataset changed the work queue and
 * left the dashboard reporting 1,248 assessments and 92 high-risk properties
 * that belonged to nothing.
 *
 * TWO RULES HERE.
 *
 * 1. Every figure is derived. Nothing is asserted.
 * 2. Anything the loaded data cannot support is ABSENT rather than estimated.
 *    That is why there are no month-over-month deltas: the app holds no
 *    history, so "+8.4% vs. last month" could only ever have been decoration.
 *    The same goes for average review time and active inspector counts.
 *
 * An empty portfolio yields zeros, which is the truth about an empty
 * portfolio — never a placeholder.
 */
export interface DashboardStats {
  /** Properties in the loaded portfolio. */
  totalProperties: number;
  /** Carry a risk tier, i.e. have been assessed at least once. */
  assessed: number;
  /** Assessed but with no determination filed yet. */
  pendingReviews: number;
  /** HIGH or CRITICAL and still open. */
  highRiskOpen: number;
  codeRed: number;
  needsReview: number;
  notAssessed: number;
  /** Share of the portfolio assessed, 0–1. Null when the portfolio is empty. */
  assessedShare: number | null;

  residentialProperties: number;
  multiResidentialProperties: number;
  outOfScopeProperties: number;

  /** Assemblies on file whose annual test has lapsed. */
  testsOverdue: number;

  /**
   * Detection tallies from FILED determinations only.
   *
   * Deliberately not from every assessment ever run: an unreviewed finding is
   * the model's claim, not the programme's. These are counts a utility could
   * defend, so they count what an inspector has signed.
   */
  wellsConfirmed: number;
  multipleMetersConfirmed: number;
  tanksConfirmed: number;
  determinationsFiled: number;

  /** Mean of the monthly charges present. Null when no account carries one. */
  averageMonthlyBilling: number | null;
}

function scopeOf(property: PropertyRecord): 'residential' | 'multi' | 'out' {
  const t = (property.propertyType || '').toLowerCase();
  if (t.includes('duplex') || t.includes('multi') || t.includes('apartment')) return 'multi';
  if (t.includes('commercial') || t.includes('industrial') || t.includes('institutional')) {
    return 'out';
  }
  return 'residential';
}

export function summariseDashboard(
  properties: readonly PropertyRecord[],
  filed: Readonly<Record<string, StoredAssessment>>
): DashboardStats {
  const portfolio = summarisePortfolio(properties);

  let residentialProperties = 0;
  let multiResidentialProperties = 0;
  let outOfScopeProperties = 0;
  let testsOverdue = 0;
  let billingSum = 0;
  let billingCount = 0;

  for (const property of properties) {
    const scope = scopeOf(property);
    if (scope === 'residential') residentialProperties += 1;
    else if (scope === 'multi') multiResidentialProperties += 1;
    else outOfScopeProperties += 1;

    if (isTestOverdue(property.cis)) testsOverdue += 1;

    const monthly = property.billing.totalMonthly;
    if (typeof monthly === 'number' && Number.isFinite(monthly)) {
      billingSum += monthly;
      billingCount += 1;
    }
  }

  /*
   * Detections are counted from what the inspector CONFIRMED, not from what the
   * model reported. A tally of unreviewed model claims presented as programme
   * findings is the same category of error as an unmeasured accuracy rate.
   */
  let wellsConfirmed = 0;
  let multipleMetersConfirmed = 0;
  let tanksConfirmed = 0;
  const records = Object.values(filed);
  for (const record of records) {
    if (record.reviews.wells.status === 'confirmed') wellsConfirmed += 1;
    if (record.reviews.tanks.status === 'confirmed') tanksConfirmed += 1;
    if (record.reviews.meters.status === 'confirmed' && record.findings.meters.count > 1) {
      multipleMetersConfirmed += 1;
    }
  }

  return {
    totalProperties: portfolio.total,
    assessed: portfolio.assessed,
    pendingReviews: portfolio.buckets['needs-review'],
    highRiskOpen: portfolio.byRisk.HIGH + portfolio.byRisk.CRITICAL,
    codeRed: portfolio.buckets['code-red'],
    needsReview: portfolio.buckets['needs-review'],
    notAssessed: portfolio.unrated,
    assessedShare: portfolio.assessedShare,
    residentialProperties,
    multiResidentialProperties,
    outOfScopeProperties,
    testsOverdue,
    wellsConfirmed,
    multipleMetersConfirmed,
    tanksConfirmed,
    determinationsFiled: records.length,
    averageMonthlyBilling: billingCount > 0 ? billingSum / billingCount : null,
  };
}
