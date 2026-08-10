import type { WellContainmentSummary } from '../services/wellFusion';
import type {
  AssessmentFindings,
  CategoryReview,
  FindingCategory,
} from '../types/assessment';
import type { CisRecord, ConsumptionProfile, RiskTier } from '../types/platform';
import { isTestOverdue } from './reconcile';
import { RISK_RANK, effectiveDetection } from './riskShared';
import { evaluateRiskRules, triggeredRules } from './riskRules';
import type { RiskRule } from './riskRules';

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
  /**
   * Whether the client asked for this factor, or we inferred it.
   *
   * The client specified three triggers: a well on the property, multiple water
   * meters, and a storage tank. Everything else here is domain logic this team
   * added — defensible, but ours. Rendering the two identically invites a
   * reader to believe the whole model was specified, so the origin travels with
   * the factor and the UI marks it.
   */
  origin: 'client-specified' | 'inferred';
}

/** A factor that lowers exposure rather than raising it. */
export interface RiskMitigation {
  id: string;
  label: string;
  detail: string;
}

/**
 * What the assessment concludes, in the client's vocabulary.
 *
 * Distinct from `tier`, which stays LOW/MEDIUM/HIGH/CRITICAL because the
 * badges, dashboard buckets, demo data and stored history are all keyed to it.
 * `disposition` is the three-state answer the ordinance actually asks for:
 *
 *   HIGH_RISK        at least one deterministic rule fired
 *   REQUIRES_REVIEW  no rule fired, but the inputs are incomplete — the
 *                    absence of evidence is not evidence of absence
 *   LOW_RISK         no rule fired and every input was actually checked
 */
export type RiskDisposition = 'HIGH_RISK' | 'REQUIRES_REVIEW' | 'LOW_RISK';

export const DISPOSITION_LABEL: Record<RiskDisposition, string> = {
  HIGH_RISK: 'HIGH RISK',
  REQUIRES_REVIEW: 'REQUIRES REVIEW',
  LOW_RISK: 'LOW RISK',
};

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
  /** All three deterministic rules, fired or not — the Risk Indicators panel. */
  rules: RiskRule[];
  /** Just the ones that fired, in rule order. */
  firedRules: RiskRule[];
  disposition: RiskDisposition;
  /** One plain-English bullet per fired rule, for the "why" list. */
  riskReasons: string[];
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
 * Re-exported from ./riskShared, where it now lives so the deterministic rule
 * layer can use it without a circular import. Kept exported here because this
 * is where callers have always found it.
 */
export { effectiveDetection };

export interface RiskInputs {
  findings: AssessmentFindings | null;
  reviews: Record<FindingCategory, CategoryReview>;
  /** Containment determinations from services/wellFusion. Null = never run. */
  containment: WellContainmentSummary | null;
  cis: CisRecord;
  consumption: ConsumptionProfile;
}

export function assessRisk({
  findings,
  reviews,
  containment,
  cis,
  consumption,
}: RiskInputs): RiskResult {
  if (!findings) {
    /*
     * No imagery analysis yet. The registry and the CIS can still settle
     * Rule 1 on their own, so the rules are evaluated even here — a parcel
     * with a well permit on file is HIGH before any model runs. What it is
     * not, in the absence of imagery, is LOW.
     */
    const rules = evaluateRiskRules({ findings: null, reviews, containment, cis });
    const fired = triggeredRules(rules);
    return {
      score: 0,
      tier: fired.length > 0 ? 'HIGH' : 'LOW',
      factors: [],
      activeFactors: [],
      mitigations: [],
      reviewCoverage: 0,
      headline:
        fired.length > 0
          ? 'Records alone indicate a cross-connection hazard.'
          : 'No assessment has been run for this property yet.',
      recommendation:
        fired.length > 0
          ? RECOMMENDATIONS.HIGH
          : 'Run the AI assessment to generate a risk profile.',
      requiredProtection: null,
      rules,
      firedRules: fired,
      disposition: fired.length > 0 ? 'HIGH_RISK' : 'REQUIRES_REVIEW',
      riskReasons: fired.map(ruleReason),
    };
  }

  const tanks = effectiveDetection(findings, reviews, 'tanks');
  const wells = effectiveDetection(findings, reviews, 'wells');
  const backflow = effectiveDetection(findings, reviews, 'backflowAssemblies');
  const meters = effectiveDetection(findings, reviews, 'meters');

  /*
   * ---- Rule 1: one auxiliary-supply factor, strongest evidence wins --------
   *
   * DISTANCE NO LONGER SCORES ANYTHING. This factor previously awarded 28, 14
   * or 5 points on a sliding scale of metres from the property's coordinate, so
   * a completion record 400m away — on somebody else's land, several parcels
   * over — contributed 5 points to this property's score, and one at 40m
   * contributed 28 and pushed it to HIGH.
   *
   * The client requirement is containment, not proximity: "a nearby well is NOT
   * sufficient". So the only registry evidence that scores is a record
   * DETERMINED to be on this parcel, by identifier match or by boundary test.
   * Everything else contributes zero and, where it is unresolved rather than
   * settled, routes to review through `containmentReview` below instead.
   */
  const onParcelRecord = containment?.onParcel[0] ?? null;

  const wellEvidence: { weight: number; source: RiskFactor['source']; detail: string } | null =
    wells.detected
      ? {
          weight: 30,
          source: onParcelRecord ? 'Combined' : 'Imagery',
          detail: onParcelRecord
            ? 'A well is visible on site and a registry record is registered to this parcel. Both point at the same auxiliary supply.'
            : 'A well or pump house is visible on site.',
        }
      : cis.wellPermitOnFile
        ? {
            weight: 30,
            source: 'System of record',
            detail: 'A well permit is on file for this parcel.',
          }
        : onParcelRecord
          ? {
              weight: 28,
              source: 'Registry',
              detail:
                onParcelRecord.method === 'apn'
                  ? 'A registry record names this parcel as the well location.'
                  : 'A registry record falls inside this parcel boundary.',
            }
          : null;

  /*
   * ---- Rule 3: meter count from the CIS, disagreement scored separately ----
   *
   * `meters.analysed` gates the comparison. With no street-level imagery there
   * is no observation to disagree with the record, so there is no discrepancy
   * to score — only an unanswered question, which the disposition reports.
   */
  const recordedMeters = cis.meterCount;
  const observedMeters = meters.analysed && findings.meters.detected ? findings.meters.count : 0;
  const meterDiscrepancy = meters.analysed && observedMeters > recordedMeters && recordedMeters > 0;

  /*
   * Protection: absence of evidence is not evidence of protection, and it is
   * not evidence of its absence either.
   *
   * `backflow.detected` is false both when the model looked and saw no
   * assembly AND when no street-level imagery was ever supplied. Treating the
   * second as "unprotected" fired the +22 unprotected-hazard factor against an
   * assembly nobody had looked for — a 22-point penalty for missing imagery
   * rather than for a missing device. When the category was not analysed the
   * CIS record is the only evidence there is, so it decides alone.
   */
  const assemblyOnFile = cis.backflowAssembly.present;
  const assemblyProtects = assemblyOnFile || (backflow.analysed && backflow.detected);
  const assemblyUnknown = !assemblyOnFile && !backflow.analysed;
  const testOverdue = isTestOverdue(cis);

  // Same reasoning for the hazard itself: an unexamined tank is not an absent tank.
  const hazardPresent =
    (tanks.analysed && tanks.detected) ||
    Boolean(wellEvidence && wellEvidence.weight >= 28) ||
    meterDiscrepancy;

  const factors: RiskFactor[] = [
    {
      id: 'auxiliary-supply',
      origin: 'client-specified',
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
      origin: 'client-specified',
      label: 'Water storage tank on site',
      detail:
        'An above-ground tank can hold non-potable water and be tied into the premise plumbing.',
      impact: 20,
      active: tanks.analysed && tanks.detected,
      severity: 'high',
      humanConfirmed: tanks.humanConfirmed,
      source: 'Imagery',
    },
    {
      id: 'consumption-signature',
      origin: 'inferred',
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
      origin: 'client-specified',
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
      origin: 'inferred',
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
      origin: 'inferred',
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
      origin: 'inferred',
      label: assemblyUnknown
        ? 'Hazard present, containment not verified'
        : 'Hazard present with no containment assembly',
      detail: assemblyUnknown
        ? 'A hazard is indicated and no assembly is on file. No street-level imagery was analysed, so the service itself has not been checked for one — this scores as unprotected until it is.'
        : 'A hazard is indicated but no assembly is on file and none was visible on the service.',
      impact: 22,
      active: hazardPresent && !assemblyProtects,
      severity: 'high',
      humanConfirmed: backflow.humanConfirmed,
      source: 'Combined',
    },
    {
      id: 'test-overdue',
      origin: 'inferred',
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

  /*
   * The rule layer applies a FLOOR to the scored tier — it never lowers it.
   * A tank alone scores 42, one point under the HIGH floor, and would have
   * been reported MEDIUM; a parcel that scores into CRITICAL on its own stays
   * CRITICAL. Score says how bad, rules say "at least this bad".
   */
  const rules = evaluateRiskRules({ findings, reviews, containment, cis });
  const fired = triggeredRules(rules);
  const scoredTier = tierForScore(score);
  const tier: RiskTier =
    fired.length > 0 && RISK_RANK[scoredTier] < RISK_RANK.HIGH ? 'HIGH' : scoredTier;

  /*
   * "Requires review" rather than "low" when the inputs are thin.
   *
   * Now driven by each rule's own `analysed` flag rather than by a confidence
   * heuristic. Every rule must have actually been examined before the property
   * can be cleared: a parcel with street-level imagery but no aerial tile has
   * genuinely not been checked for a tank, and reporting LOW there is
   * indistinguishable from a real clear result — which makes it exactly the
   * property nobody revisits.
   */
  const allRulesAnalysed = rules.every((r) => r.analysed);
  const disposition: RiskDisposition =
    fired.length > 0 ? 'HIGH_RISK' : allRulesAnalysed ? 'LOW_RISK' : 'REQUIRES_REVIEW';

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
    headline: disposition === 'REQUIRES_REVIEW' ? REVIEW_HEADLINE : HEADLINES[tier],
    recommendation:
      disposition === 'REQUIRES_REVIEW' ? REVIEW_RECOMMENDATION : RECOMMENDATIONS[tier],
    requiredProtection: requiredProtectionFor(tier, Boolean(wellEvidence && wellEvidence.weight >= 28)),
    rules,
    firedRules: fired,
    disposition,
    riskReasons: fired.map(ruleReason),
  };
}

/**
 * One bullet per fired rule: what was found, and where it came from. Phrased
 * for the determination rather than for a log — this text is read by the
 * customer as well as the inspector.
 */
function ruleReason(rule: RiskRule): string {
  switch (rule.id) {
    case 'private-well':
      // Only the registry case adds anything to its evidence string (the well
      // ID and distance); the other two already read as complete sentences, and
      // appending them produced "A private well permit is on file for this
      // parcel — Well permit on file for this parcel."
      if (rule.source === 'Public well registry') {
        return `The public well registry indicates an active private well on this parcel (${rule.evidence}).`;
      }
      if (rule.source === 'System of record') {
        return 'A private well permit is on file for this parcel.';
      }
      return 'A private well was identified in the supplied imagery.';
    case 'multiple-meters':
      return `${rule.evidence} — more than one service is present, which normally indicates a dedicated irrigation line.`;
    case 'storage-tank':
      return 'A water storage tank was identified in satellite imagery.';
  }
}

const REVIEW_HEADLINE =
  'Not enough evidence to clear this property — review required.';

const REVIEW_RECOMMENDATION =
  'None of the hazard rules fired, but at least one input was never checked. Attach imagery and run the well registry lookup before filing a determination; do not record this as low risk on the current evidence.';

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

