import type {
  AssessmentFindings,
  CategoryReview,
  FindingCategory,
  WellDatasetMatch,
} from '../types/assessment';
import type { CisRecord, ConsumptionProfile, RiskTier } from '../types/platform';
import { classifyRelevance } from './distance';
import { isTestOverdue } from './reconcile';

/**
 * Cross-connection risk scoring.
 *
 * A transparent additive model rather than anything learned: an inspector has
 * to be able to read why a parcel scored what it scored, and defend it. Every
 * point traces back to a named factor.
 *
 * Three rules this model follows deliberately:
 *
 *  1. **One hazard, one factor.** A well seen in imagery and a well in the
 *     registry are two observations of the same fact, not two hazards. They
 *     collapse into a single auxiliary-supply factor scored on the strongest
 *     available evidence.
 *  2. **Protection never adds risk.** Detecting a backflow assembly is a
 *     mitigation. It suppresses the unprotected-hazard factor; it never
 *     contributes points. An earlier revision inferred "irrigation present"
 *     from a *detected assembly*, which meant finding protection raised the
 *     score — backwards, and now fixed.
 *  3. **The system of record outranks the model.** Meter counts come from the
 *     CIS, not from the vision model. What the model contributes is
 *     *disagreement* with the record, which is scored on its own.
 *
 * The weights are a demonstration calibration for this POC, not an adopted
 * standard — a deployment would tune them against the local ordinance.
 */

export interface RiskFactor {
  id: string;
  label: string;
  detail: string;
  impact: number;
  active: boolean;
  severity: 'high' | 'moderate' | 'info';
  humanConfirmed: boolean;
  /** Where the evidence came from — shown so the score is auditable. */
  source: 'Registry' | 'Imagery' | 'System of record' | 'Billing' | 'Combined';
}

/** A factor that lowers exposure rather than raising it. */
export interface RiskMitigation {
  id: string;
  label: string;
  detail: string;
}

export interface RiskResult {
  score: number;
  tier: RiskTier;
  factors: RiskFactor[];
  activeFactors: RiskFactor[];
  mitigations: RiskMitigation[];
  reviewCoverage: number;
  headline: string;
  recommendation: string;
  /** Containment assembly class indicated by the hazard, per the ordinance. */
  requiredProtection: string | null;
}

const TIER_FLOOR: { tier: RiskTier; min: number }[] = [
  { tier: 'CRITICAL', min: 70 },
  { tier: 'HIGH', min: 45 },
  { tier: 'MEDIUM', min: 20 },
  { tier: 'LOW', min: 0 },
];

export function tierForScore(score: number): RiskTier {
  return TIER_FLOOR.find((t) => score >= t.min)?.tier ?? 'LOW';
}

/**
 * What the assessment asserts for a category once the inspector has had their
 * say. Confirmed outranks the model; rejected overrides it to false.
 * `needs_field_visit` leaves the model's claim standing but does NOT count as
 * human verification — nothing has been determined yet.
 */
export function effectiveDetection(
  findings: AssessmentFindings,
  reviews: Record<FindingCategory, CategoryReview>,
  category: FindingCategory
): { detected: boolean; humanConfirmed: boolean; pendingField: boolean } {
  const review = reviews[category];
  if (review.status === 'confirmed')
    return { detected: true, humanConfirmed: true, pendingField: false };
  if (review.status === 'rejected')
    return { detected: false, humanConfirmed: true, pendingField: false };
  if (review.status === 'needs_field_visit')
    return { detected: findings[category].detected, humanConfirmed: false, pendingField: true };
  return { detected: findings[category].detected, humanConfirmed: false, pendingField: false };
}

function nearestRegistryTier(wellMatch: WellDatasetMatch | null) {
  if (!wellMatch?.matched) return null;
  const placed = wellMatch.records
    .map((r) => r.distanceMeters)
    .filter((d): d is number => d !== undefined);
  if (placed.length === 0) return null;
  return classifyRelevance(Math.min(...placed));
}

export interface RiskInputs {
  findings: AssessmentFindings | null;
  reviews: Record<FindingCategory, CategoryReview>;
  wellMatch: WellDatasetMatch | null;
  cis: CisRecord;
  consumption: ConsumptionProfile;
}

export function assessRisk({
  findings,
  reviews,
  wellMatch,
  cis,
  consumption,
}: RiskInputs): RiskResult {
  if (!findings) {
    return {
      score: 0,
      tier: 'LOW',
      factors: [],
      activeFactors: [],
      mitigations: [],
      reviewCoverage: 0,
      headline: 'No assessment has been run for this property yet.',
      recommendation: 'Run the AI assessment to generate a risk profile.',
      requiredProtection: null,
    };
  }

  const tanks = effectiveDetection(findings, reviews, 'tanks');
  const wells = effectiveDetection(findings, reviews, 'wells');
  const backflow = effectiveDetection(findings, reviews, 'backflowAssemblies');
  const meters = effectiveDetection(findings, reviews, 'meters');

  const registryTier = nearestRegistryTier(wellMatch);

  // ---- Rule 1: one auxiliary-supply factor, strongest evidence wins --------
  const wellEvidence: { weight: number; source: RiskFactor['source']; detail: string } | null =
    wells.detected
      ? {
          weight: 30,
          source: registryTier ? 'Combined' : 'Imagery',
          detail: registryTier
            ? 'A well is visible on site and a completion record exists nearby. Both point at the same auxiliary supply.'
            : 'A well or pump house is visible on site.',
        }
      : cis.wellPermitOnFile
        ? {
            weight: 30,
            source: 'System of record',
            detail: 'A well permit is on file for this parcel.',
          }
        : registryTier === 'on_parcel'
          ? {
              weight: 28,
              source: 'Registry',
              detail: 'A completion record is registered on or adjacent to this parcel.',
            }
          : registryTier === 'nearby'
            ? {
                weight: 14,
                source: 'Registry',
                detail:
                  'A completion record sits a few properties away. Indicative of a well district, not of this parcel.',
              }
            : registryTier === 'distant'
              ? {
                  weight: 5,
                  source: 'Registry',
                  detail: 'Completion records exist in the surrounding area only.',
                }
              : null;

  // ---- Rule 3: meter count from the CIS, disagreement scored separately ----
  const recordedMeters = cis.meterCount;
  const observedMeters = findings.meters.detected ? findings.meters.count : 0;
  const meterDiscrepancy = observedMeters > recordedMeters && recordedMeters > 0;

  const assemblyOnFile = cis.backflowAssembly.present;
  const assemblyProtects = assemblyOnFile || backflow.detected;
  const testOverdue = isTestOverdue(cis);

  const hazardPresent =
    tanks.detected || Boolean(wellEvidence && wellEvidence.weight >= 28) || meterDiscrepancy;

  const factors: RiskFactor[] = [
    {
      id: 'auxiliary-supply',
      label: wellEvidence
        ? wellEvidence.weight >= 28
          ? 'Auxiliary water supply indicated'
          : 'Auxiliary supply in the surrounding area'
        : 'Auxiliary water supply',
      detail:
        wellEvidence?.detail ??
        'No well evidence from imagery, registry or permit records.',
      impact: wellEvidence?.weight ?? 0,
      active: wellEvidence !== null,
      severity: (wellEvidence?.weight ?? 0) >= 28 ? 'high' : 'moderate',
      humanConfirmed: wells.humanConfirmed,
      source: wellEvidence?.source ?? 'Combined',
    },
    {
      id: 'storage-tank',
      label: 'Water storage tank on site',
      detail:
        'An above-ground tank can hold non-potable water and be tied into the premise plumbing.',
      impact: 20,
      active: tanks.detected,
      severity: 'high',
      humanConfirmed: tanks.humanConfirmed,
      source: 'Imagery',
    },
    {
      id: 'consumption-signature',
      label: 'Billing pattern suggests an auxiliary supply',
      detail: `Summer usage averages ${consumption.summerAverage.toFixed(1)} kgal against a district median of ${consumption.districtSummerMedian.toFixed(1)} kgal for comparable lots. Outdoor demand appears not to be crossing the meter.`,
      impact: 15,
      active: consumption.signal === 'possible-auxiliary',
      severity: 'moderate',
      humanConfirmed: false,
      source: 'Billing',
    },
    {
      id: 'meter-discrepancy',
      label: 'Unrecorded service connection',
      detail: `Imagery indicates ${observedMeters} metered services against ${recordedMeters} on file. An unpermitted connection bypasses the utility's protection requirements.`,
      impact: 18,
      active: meterDiscrepancy,
      severity: 'high',
      humanConfirmed: meters.humanConfirmed,
      source: 'Combined',
    },
    {
      id: 'irrigation',
      // Rule 2: keyed off the metered irrigation service and the permit record,
      // never off the presence of a protective assembly.
      label: 'Dedicated irrigation service',
      detail:
        'A separate irrigation service or permit is on file. Irrigation lines sit below grade and are a common uncontrolled connection.',
      impact: 10,
      active: recordedMeters >= 2 || cis.irrigationPermitOnFile,
      severity: 'moderate',
      humanConfirmed: false,
      source: 'System of record',
    },
    {
      id: 'pool',
      label: 'Pool or spa on record',
      detail: 'Pool fill lines are a recognised residential cross-connection hazard.',
      impact: 8,
      active: cis.poolPermitOnFile,
      severity: 'moderate',
      humanConfirmed: false,
      source: 'System of record',
    },
    {
      id: 'unprotected-hazard',
      label: 'Hazard present with no containment assembly',
      detail:
        'A hazard is indicated but no assembly is on file and none was visible on the service.',
      impact: 22,
      active: hazardPresent && !assemblyProtects,
      severity: 'high',
      humanConfirmed: backflow.humanConfirmed,
      source: 'Combined',
    },
    {
      id: 'test-overdue',
      label: 'Assembly test overdue',
      detail: `The ${cis.backflowAssembly.type ?? 'assembly'} on file was due for its annual test on ${cis.backflowAssembly.testDueOn}. An untested assembly cannot be relied on.`,
      impact: 12,
      active: testOverdue,
      severity: 'moderate',
      humanConfirmed: false,
      source: 'System of record',
    },
  ];

  // ---- Rule 2: protection is recorded as mitigation, never as risk ---------
  const mitigations: RiskMitigation[] = [];
  if (assemblyOnFile && !testOverdue) {
    mitigations.push({
      id: 'assembly-current',
      label: `${cis.backflowAssembly.type ?? 'Containment assembly'} on file, test current`,
      detail: `Last tested ${cis.backflowAssembly.lastTested ?? 'unknown'}; next due ${cis.backflowAssembly.testDueOn ?? 'unknown'}. Suppresses the unprotected-hazard factor.`,
    });
  }
  if (!assemblyOnFile && backflow.detected) {
    mitigations.push({
      id: 'assembly-observed',
      label: 'Assembly visible but not on the inventory',
      detail:
        'Treated as protection for scoring, but it is unpermitted and untested — add it to the inventory.',
    });
  }
  if (cis.lastSurveyReturned) {
    mitigations.push({
      id: 'survey',
      label: 'Customer survey on file',
      detail: `Cross-connection questionnaire returned ${cis.lastSurveyReturned}.`,
    });
  }

  const activeFactors = factors.filter((f) => f.active && f.impact > 0);
  const score = Math.min(100, activeFactors.reduce((sum, f) => sum + f.impact, 0));
  const tier = tierForScore(score);

  const confirmable = activeFactors.filter((f) => f.source !== 'System of record' && f.source !== 'Billing');
  const confirmed = confirmable.filter((f) => f.humanConfirmed).length;
  const reviewCoverage = confirmable.length === 0 ? 1 : confirmed / confirmable.length;

  return {
    score,
    tier,
    factors,
    activeFactors,
    mitigations,
    reviewCoverage,
    headline: HEADLINES[tier],
    recommendation: RECOMMENDATIONS[tier],
    requiredProtection: requiredProtectionFor(tier, Boolean(wellEvidence && wellEvidence.weight >= 28)),
  };
}

/**
 * Indicative containment class. Deliberately conservative and clearly framed as
 * indicative — the binding requirement comes from the adopted local ordinance,
 * not from this table.
 */
function requiredProtectionFor(tier: RiskTier, auxiliarySupply: boolean): string | null {
  if (auxiliarySupply) return 'RPZ (reduced pressure principle) at the meter';
  if (tier === 'CRITICAL' || tier === 'HIGH') return 'RPZ or DCVA — confirm hazard class on survey';
  if (tier === 'MEDIUM') return 'DCVA (double check valve) — confirm on survey';
  return null;
}

const HEADLINES: Record<RiskTier, string> = {
  LOW: 'No significant cross-connection hazard identified.',
  MEDIUM: 'Potential hazard present — verification recommended.',
  HIGH: 'Probable cross-connection hazard requiring a site survey.',
  CRITICAL: 'High-hazard indicators present — prioritise this property.',
};

const RECOMMENDATIONS: Record<RiskTier, string> = {
  LOW: 'File the determination. No site visit required at this time; re-assess on the standard cycle.',
  MEDIUM:
    'Issue a customer survey and schedule a routine field verification within 90 days.',
  HIGH:
    'Schedule a field survey within 30 days. Confirm assembly presence, class and test status before the next billing cycle.',
  CRITICAL:
    'Dispatch a certified cross-connection specialist within 10 business days. Consider containment at the meter pending survey results.',
};

