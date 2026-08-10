import type {
  AssessmentFindings,
  CategoryReview,
  FindingCategory,
} from '../types/assessment';
import { CATEGORY_LABELS, isReviewStale, reasonLabel } from '../types/assessment';

/**
 * Detection accuracy, measured rather than asserted.
 *
 * The programme's headline claim is an accuracy rate, and until now that was
 * four literals in a data file rendered under a subtitle that said they had
 * been measured against inspector determinations. Nothing measured anything.
 *
 * Nothing here fabricates a number either. Every figure is computed from pairs
 * the application already records: what the model asserted about a category at
 * the moment a decision was filed (`CategoryReview.modelAsserted`), against
 * what the certified specialist determined (`CategoryReview.status`). That is a
 * real agreement rate over real adjudications, and it is auditable — the
 * disagreements come back with the inspector's own structured reason code
 * attached, so "why is it 92%" has an answer.
 *
 * THE TRUTH MAPPING IS THE EASIEST THING TO GET BACKWARDS.
 *
 * `rejected` does not mean "disagreed with the model". Per DECISION_LABELS it
 * means *the asset is not present* — a statement about the property, not about
 * the model. So a model that asserted `false` on a category the inspector then
 * rejected AGREED with the inspector. Reading `rejected` as a miss inverts the
 * metric and would report a near-perfect engine as a failing one.
 */

/**
 * Anything carrying model findings alongside inspector determinations.
 * Structurally satisfied by both `PropertyAssessment` and `StoredAssessment`
 * (the latter keys on `propertyId`, so the caller supplies `id`).
 */
export interface ReviewedRecord {
  id: string;
  findings: AssessmentFindings | null;
  reviews: Record<FindingCategory, CategoryReview>;
}

/**
 * Why a category was not scored. Reported rather than silently dropped: a
 * denominator you cannot see is a denominator you cannot challenge.
 */
export type ExclusionReason =
  /** No determination filed yet. */
  | 'pending'
  /** The inspector explicitly declined to decide from imagery. */
  | 'field_visit'
  /** No assertion was snapshotted — the model was never asked. */
  | 'no_snapshot'
  /** No imagery of the kind that answers this category was analysed. */
  | 'not_analysed'
  /** The model's assertion changed after the decision was filed. */
  | 'stale';

export type DisagreementKind = 'false_positive' | 'false_negative';

export interface Disagreement {
  recordId: string;
  category: FindingCategory;
  kind: DisagreementKind;
  modelAsserted: boolean;
  truth: boolean;
  modelConfidence: number | null;
  reasonCode: string | null;
  reasonLabel: string | null;
  decidedAt: string | null;
}

export interface AccuracyTotals {
  /** Adjudicated pairs actually measured. The denominator. */
  scored: number;
  agreed: number;
  /** `agreed / scored`, or null when nothing was scored — never defaults to 1. */
  rate: number | null;
  truePositive: number;
  trueNegative: number;
  falsePositive: number;
  falseNegative: number;
  excluded: Record<ExclusionReason, number>;
  /** Mean snapshotted confidence over scored cells that recorded one. */
  meanConfidence: number | null;
  confidenceCount: number;
}

export interface CategoryAccuracy extends AccuracyTotals {
  category: FindingCategory;
  label: string;
}

export interface ReasonTally {
  code: string | null;
  label: string;
  count: number;
}

export interface AccuracyReport {
  recordCount: number;
  overall: AccuracyTotals;
  byCategory: Record<FindingCategory, CategoryAccuracy>;
  /** Iterate THIS, never a hardcoded list — a fifth category must not vanish. */
  order: readonly FindingCategory[];
  disagreements: Disagreement[];
  /** Disagreements grouped by the inspector's structured reason, most frequent first. */
  disagreementsByReason: ReasonTally[];
}

export interface AccuracyOptions {
  /**
   * Include pairs whose assertion has since flipped. Default false: a flipped
   * assertion means the pair no longer describes the model that is running
   * now. The count is reported either way, so the exclusion is visible.
   */
  includeStale?: boolean;
}

/** Label for the false-negative bucket, which structurally carries no reason code. */
const NO_REASON_LABEL = 'No reason recorded — a confirmed asset the model did not report';

const CATEGORY_ORDER = Object.keys(CATEGORY_LABELS) as FindingCategory[];

function emptyTotals(): AccuracyTotals {
  return {
    scored: 0,
    agreed: 0,
    rate: null,
    truePositive: 0,
    trueNegative: 0,
    falsePositive: 0,
    falseNegative: 0,
    excluded: { pending: 0, field_visit: 0, no_snapshot: 0, not_analysed: 0, stale: 0 },
    meanConfidence: null,
    confidenceCount: 0,
  };
}

/** Running confidence sum, kept beside the totals so a missing snapshot never reads as 0. */
interface ConfidenceAccumulator {
  sum: number;
  count: number;
}

function finalise(totals: AccuracyTotals, confidence: ConfidenceAccumulator): void {
  totals.rate = totals.scored > 0 ? totals.agreed / totals.scored : null;
  totals.confidenceCount = confidence.count;
  totals.meanConfidence = confidence.count > 0 ? confidence.sum / confidence.count : null;
}

export function computeAccuracy(
  records: readonly ReviewedRecord[],
  options: AccuracyOptions = {}
): AccuracyReport {
  const overall = emptyTotals();
  const overallConfidence: ConfidenceAccumulator = { sum: 0, count: 0 };

  const byCategory = {} as Record<FindingCategory, CategoryAccuracy>;
  const perCategoryConfidence = {} as Record<FindingCategory, ConfidenceAccumulator>;
  for (const category of CATEGORY_ORDER) {
    byCategory[category] = { ...emptyTotals(), category, label: CATEGORY_LABELS[category] };
    perCategoryConfidence[category] = { sum: 0, count: 0 };
  }

  const disagreements: Disagreement[] = [];

  for (const record of records) {
    for (const category of CATEGORY_ORDER) {
      const totals = byCategory[category];
      const review = record.reviews?.[category];
      if (!review) continue;

      const exclude = (reason: ExclusionReason) => {
        totals.excluded[reason] += 1;
        overall.excluded[reason] += 1;
      };

      // Order matters: first match wins, so a pending row is never also
      // counted as not-analysed.
      if (review.status === 'pending') {
        exclude('pending');
        continue;
      }
      // An abstention is not an incorrect answer. Scoring "go and look at it"
      // as a miss would penalise the single most honest outcome available to
      // an inspector reading inconclusive imagery.
      if (review.status === 'needs_field_visit') {
        exclude('field_visit');
        continue;
      }
      if (review.modelAsserted === null) {
        exclude('no_snapshot');
        continue;
      }

      const detection = record.findings?.[category];
      if (!detection || !detection.analysed) {
        exclude('not_analysed');
        continue;
      }
      if (!options.includeStale && isReviewStale(review, detection)) {
        exclude('stale');
        continue;
      }

      // See the header: `rejected` asserts the asset is absent.
      const truth = review.status === 'confirmed';
      const asserted = review.modelAsserted;
      const agreed = asserted === truth;

      totals.scored += 1;
      overall.scored += 1;
      if (agreed) {
        totals.agreed += 1;
        overall.agreed += 1;
      }

      if (asserted && truth) {
        totals.truePositive += 1;
        overall.truePositive += 1;
      } else if (!asserted && !truth) {
        totals.trueNegative += 1;
        overall.trueNegative += 1;
      } else if (asserted && !truth) {
        totals.falsePositive += 1;
        overall.falsePositive += 1;
      } else {
        totals.falseNegative += 1;
        overall.falseNegative += 1;
      }

      if (review.modelConfidence !== null) {
        /*
         * Confidence in the ANSWER, not in the positive class.
         *
         * `modelConfidence` is how sure the model was that the asset is
         * present. For a negative finding that number is deliberately low —
         * 0.06 means "almost certainly no tank here", which is a confident
         * answer, not an unsure one. Averaging the raw value across positives
         * and negatives mixes two different questions and produced a mean of
         * 49% over a corpus the model was mostly sure about. Negatives are
         * therefore complemented, so the figure reads as "how sure was the
         * model of what it said".
         */
        const answerConfidence = asserted ? review.modelConfidence : 1 - review.modelConfidence;
        perCategoryConfidence[category].sum += answerConfidence;
        perCategoryConfidence[category].count += 1;
        overallConfidence.sum += answerConfidence;
        overallConfidence.count += 1;
      }

      if (!agreed) {
        disagreements.push({
          recordId: record.id,
          category,
          kind: asserted ? 'false_positive' : 'false_negative',
          modelAsserted: asserted,
          truth,
          modelConfidence: review.modelConfidence,
          reasonCode: review.reasonCode,
          reasonLabel: reasonLabel(review.reasonCode),
          decidedAt: review.decidedAt,
        });
      }
    }
  }

  for (const category of CATEGORY_ORDER) {
    finalise(byCategory[category], perCategoryConfidence[category]);
  }
  /*
   * Overall is the pooled ratio, NOT the mean of the four category rates. A
   * mean would let a category with three adjudications weigh exactly as much
   * as one with a hundred.
   */
  finalise(overall, overallConfidence);

  return {
    recordCount: records.length,
    overall,
    byCategory,
    order: CATEGORY_ORDER,
    disagreements,
    disagreementsByReason: tallyReasons(disagreements),
  };
}

function tallyReasons(disagreements: readonly Disagreement[]): ReasonTally[] {
  const counts = new Map<string, ReasonTally>();
  for (const d of disagreements) {
    // Reason codes exist only for `rejected` and `needs_field_visit`, so every
    // false negative arrives without one. That bucket is labelled rather than
    // dropped — "the model missed things" is exactly what a reader is looking
    // for on this table.
    const key = d.reasonCode ?? '__none__';
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
      continue;
    }
    counts.set(key, {
      code: d.reasonCode,
      label: d.reasonLabel ?? NO_REASON_LABEL,
      count: 1,
    });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count);
}

/** The single formatter, so a bar and its caption can never disagree. */
export function formatRate(rate: number | null, digits: 0 | 1 = 0): string {
  if (rate === null) return '—';
  return `${(rate * 100).toFixed(digits)}%`;
}

/** Leading reason for a category's disagreements, or null when it has none. */
export function leadingReason(
  report: AccuracyReport,
  category: FindingCategory
): string | null {
  const forCategory = report.disagreements.filter((d) => d.category === category);
  if (forCategory.length === 0) return null;
  return tallyReasons(forCategory)[0]?.label ?? null;
}
