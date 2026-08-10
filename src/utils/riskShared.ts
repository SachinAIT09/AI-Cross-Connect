import type { AssessmentFindings, CategoryReview, FindingCategory } from '../types/assessment';
import type { RiskTier } from '../types/platform';

/**
 * Tier ordering, in one place.
 *
 * This existed three times with three different bases — `WorkQueuePage` used
 * 1–4, `PropertyExplorer` used 1–4 typed as `Record<string, number>`, and
 * `risk.ts` used 0–3. They never disagreed about the ORDER, but three copies of
 * the same ladder is three chances for the next one to.
 */
export const RISK_RANK: Record<RiskTier, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

/** Rank for a tier that may be absent (not yet assessed sorts below LOW). */
export function rankOf(tier: RiskTier | null | undefined): number {
  return tier ? RISK_RANK[tier] : 0;
}

/**
 * Shared by the additive scorer (`risk.ts`) and the deterministic rule layer
 * (`riskRules.ts`). It lives here rather than in either of them so the two can
 * both use it without importing each other — `risk.ts` already imports
 * `riskRules.ts`, and the reverse would close the cycle.
 *
 * What the assessment asserts for a category once the inspector has had their
 * say. Confirmed outranks the model; rejected overrides it to false.
 * `needs_field_visit` leaves the model's claim standing but does NOT count as
 * human verification — nothing has been determined yet.
 */
export interface EffectiveDetection {
  detected: boolean;
  humanConfirmed: boolean;
  pendingField: boolean;
  /**
   * Whether anything actually examined this category.
   *
   * Without this every consumer sees `detected: false` for two completely
   * different situations — "the model looked and found nothing" and "no
   * imagery of the kind that could answer this was ever supplied". The second
   * must not earn the credit of the first: an unexamined backflow assembly was
   * counting as "no protection present" and firing the +22 unprotected-hazard
   * factor against an assembly nobody had looked for.
   */
  analysed: boolean;
}

export function effectiveDetection(
  findings: AssessmentFindings,
  reviews: Record<FindingCategory, CategoryReview>,
  category: FindingCategory
): EffectiveDetection {
  const review = reviews[category];
  // An explicit inspector determination IS an examination, and a stronger one
  // than the model's — a human looked at the property and decided.
  if (review.status === 'confirmed')
    return { detected: true, humanConfirmed: true, pendingField: false, analysed: true };
  if (review.status === 'rejected')
    return { detected: false, humanConfirmed: true, pendingField: false, analysed: true };

  const analysed = findings[category].analysed;
  if (review.status === 'needs_field_visit')
    return {
      detected: findings[category].detected,
      humanConfirmed: false,
      pendingField: true,
      analysed,
    };
  return {
    detected: findings[category].detected,
    humanConfirmed: false,
    pendingField: false,
    analysed,
  };
}
