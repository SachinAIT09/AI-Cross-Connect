import type { AssessmentFindings, CategoryReview, FindingCategory } from '../types/assessment';
import { CATEGORY_LABELS } from '../types/assessment';

/**
 * Nothing unreviewed leaves this application.
 *
 * An assessment can reach a report, an export and the outbound connector while
 * every category is still `pending` — the model's claims, unexamined, in a file
 * that reads like a determination. Two routes made that easy: the export
 * buttons were live before any decision was made, and the batch runner files
 * results with `emptyReviews()` by construction.
 *
 * This is the gate. It is enforced in `exportAssessment` and `integrations`
 * rather than only on the buttons, because a control being disabled is a
 * courtesy and a throw is a guarantee.
 *
 * WHAT COUNTS AS REVIEWED. Every category the imagery actually ANALYSED must
 * carry a decision — confirmed, rejected, or referred for a field visit. A
 * category no pass examined is not the inspector's omission and does not block:
 * requiring a decision about imagery nobody has would force a determination on
 * no evidence, which is the opposite of what this protects.
 */

export interface ReviewGate {
  /** Whether the determination may be exported or transmitted. */
  passed: boolean;
  /** Categories that were analysed but carry no decision. */
  outstanding: FindingCategory[];
  /** One sentence, written for an inspector, when `passed` is false. */
  reason: string | null;
}

const ORDER: FindingCategory[] = ['wells', 'meters', 'tanks', 'backflowAssemblies'];

export function evaluateReviewGate(
  findings: AssessmentFindings | null,
  reviews: Record<FindingCategory, CategoryReview>
): ReviewGate {
  if (!findings) {
    return {
      passed: false,
      outstanding: [],
      reason: 'No assessment has been run for this property yet.',
    };
  }

  const outstanding = ORDER.filter(
    (category) => findings[category].analysed && reviews[category].status === 'pending'
  );

  if (outstanding.length === 0) return { passed: true, outstanding, reason: null };

  const names = outstanding.map((c) => CATEGORY_LABELS[c].toLowerCase());
  const list =
    names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

  return {
    passed: false,
    outstanding,
    reason: `Record a determination for ${list} before exporting or transmitting. An unreviewed assessment is the model's finding, not the programme's.`,
  };
}

/** Thrown when something tries to move an unreviewed determination. */
export class UnreviewedDeterminationError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'UnreviewedDeterminationError';
  }
}

/** Throws unless every analysed category has been decided. */
export function assertReviewed(
  findings: AssessmentFindings | null,
  reviews: Record<FindingCategory, CategoryReview>
): void {
  const gate = evaluateReviewGate(findings, reviews);
  if (!gate.passed) throw new UnreviewedDeterminationError(gate.reason ?? 'Not yet reviewed.');
}
