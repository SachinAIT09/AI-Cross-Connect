export interface Strength {
  pips: number;
  word: string;
}

/**
 * Confidence at or above this counts as "high" — used both by the KPI tile and
 * as the 4-pip boundary below, so the two can never disagree.
 */
export const HIGH_CONFIDENCE = 0.7;

/**
 * Buckets are anchored to the 0.4 / HIGH_CONFIDENCE thresholds this app already
 * uses for its confidence bands, so 4+ pips always means confidence >= 0.7.
 *
 * Returns null for confidence <= 0, which means *not scored* rather than
 * "very weak": EMPTY_FINDINGS uses 0, and normalizeFindings() in
 * services/openai.ts also falls back to 0 when the model omits the field.
 *
 * The top bucket reads "Very strong evidence" rather than the mockup's
 * "Certain" — there, "Certain" described a deterministic billing-record
 * lookup. Every confidence here is an uncalibrated self-report from a vision
 * model, which does not earn that word.
 */
export function confidenceToStrength(confidence: number): Strength | null {
  if (!Number.isFinite(confidence) || confidence <= 0) return null;
  if (confidence < 0.2) return { pips: 1, word: 'Very weak evidence' };
  if (confidence < 0.4) return { pips: 2, word: 'Weak evidence' };
  if (confidence < HIGH_CONFIDENCE) return { pips: 3, word: 'Moderate evidence' };
  if (confidence < 0.9) return { pips: 4, word: 'Strong evidence' };
  return { pips: 5, word: 'Very strong evidence' };
}
