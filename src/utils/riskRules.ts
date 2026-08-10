import type { AssessmentFindings, CategoryReview, FindingCategory, WellDatasetMatch } from '../types/assessment';
import type { CisRecord } from '../types/platform';
import { classifyRelevance } from './distance';
import { effectiveDetection } from './riskShared';

/**
 * The deterministic rule layer.
 *
 * `assessRisk` is an additive score: every factor contributes points and the
 * tier falls out of the total. That model is kept — it is what makes a score
 * defensible line by line — but it cannot express "this single fact settles the
 * matter", and the ordinance has three facts that do:
 *
 *   Rule 1  a private well on the parcel        → HIGH
 *   Rule 2  more than one water meter           → HIGH
 *   Rule 3  a water storage tank                → HIGH
 *
 * Under the additive model alone a tank scores 20 (+22 if unprotected) = 42,
 * one point short of the HIGH floor at 45. It would have been reported as
 * MEDIUM. These rules are therefore a FLOOR applied on top of the score, not a
 * replacement for it: the score still says how bad, the rules say "at least
 * this bad". A property can score into CRITICAL on its own and stay there.
 *
 * Each rule carries its own evidence, source and confidence so the report can
 * show why it fired rather than asserting a verdict.
 */

export type RiskRuleId = 'private-well' | 'multiple-meters' | 'storage-tank';

export interface RiskRule {
  id: RiskRuleId;
  /** Short label for the indicator row. */
  label: string;
  triggered: boolean;
  /** What was found, in the inspector's language. */
  evidence: string;
  /** Why that finding forces the classification. */
  reason: string;
  /*
   * The PROVENANCE of the finding, named by viewpoint rather than by vendor.
   *
   * These read on the filed determination, so they have to be true. "Google
   * Satellite" was hardcoded on the tank rule and became a false claim the
   * moment aerial imagery started arriving from Esri — and it was never right
   * for an inspector's own uploaded tile. The viewpoint is what the rule
   * actually depends on and what the app can always substantiate.
   */
  source:
    | 'Public well registry'
    | 'Street-level imagery'
    | 'Drive-by photography'
    | 'Aerial imagery'
    | 'System of record';
  /** 0–1. Null when the rule did not fire, or fired on a source with no score. */
  confidence: number | null;
  /** Set when the inspector has explicitly confirmed or rejected the finding. */
  humanConfirmed: boolean;
  /** Rule-specific detail — meter count, well identifier, etc. */
  detail?: string;
  /**
   * Whether the evidence this rule depends on was actually examined.
   *
   * `triggered: false, analysed: false` means "nobody looked", which is a
   * different claim from "looked and found nothing" and must not be rendered
   * as a clear result.
   */
  analysed: boolean;
}

export interface RiskRuleInputs {
  findings: AssessmentFindings | null;
  reviews: Record<FindingCategory, CategoryReview>;
  wellMatch: WellDatasetMatch | null;
  cis: CisRecord;
}

/**
 * The nearest registry record, and whether it is close enough to be *this*
 * parcel's well rather than the neighbourhood's. Only `on_parcel` fires the
 * rule — a completion record three streets away is a district signal, and
 * classifying every property in a well district as HIGH would make the
 * classification meaningless.
 */
function onParcelWell(wellMatch: WellDatasetMatch | null) {
  if (!wellMatch?.matched) return null;
  const placed = wellMatch.records
    .map((r) => r.distanceMeters)
    .filter((d): d is number => d !== undefined);
  if (placed.length === 0) return null;
  const nearest = Math.min(...placed);
  if (classifyRelevance(nearest) !== 'on_parcel') return null;
  return wellMatch.records.find((r) => r.distanceMeters === nearest) ?? null;
}

/**
 * Registry confidence is a function of distance, not a model score — the
 * registry either has a record or it does not. What varies is how confidently
 * that record can be attributed to this parcel.
 */
function registryConfidence(distanceMeters: number | undefined): number {
  if (distanceMeters === undefined) return 0.8;
  if (distanceMeters <= 15) return 0.97;
  if (distanceMeters <= 30) return 0.94;
  return 0.9;
}

export function evaluateRiskRules({
  findings,
  reviews,
  wellMatch,
  cis,
}: RiskRuleInputs): RiskRule[] {
  const wells = findings
    ? effectiveDetection(findings, reviews, 'wells')
    : { detected: false, humanConfirmed: false, pendingField: false };
  const tanks = findings
    ? effectiveDetection(findings, reviews, 'tanks')
    : { detected: false, humanConfirmed: false, pendingField: false };
  const meters = findings
    ? effectiveDetection(findings, reviews, 'meters')
    : { detected: false, humanConfirmed: false, pendingField: false };

  // ---- Rule 1: private well ------------------------------------------------
  const registryRecord = onParcelWell(wellMatch);
  const permitOnFile = cis.wellPermitOnFile;
  const wellTriggered = Boolean(registryRecord) || permitOnFile || wells.detected;

  /*
   * A negative may only be credited to a source that was actually consulted.
   *
   * The registry is the authoritative negative, so it is named first when it
   * ran. It frequently has NOT run — the lookup is optional and non-fatal — and
   * naming it anyway produced "No on-parcel well in the registry" on parcels
   * the registry was never asked about. That is the exact failure this rule set
   * exists to prevent, one level up from the imagery.
   */
  const registryQueried = wellMatch !== null;
  const imageryQueried = findings?.wells.analysed ?? false;
  const wellChecked = registryQueried || permitOnFile || imageryQueried;

  const wellSource: RiskRule['source'] = registryRecord
    ? 'Public well registry'
    : permitOnFile
      ? 'System of record'
      : wells.detected
        ? 'Aerial imagery'
        : // Not triggered: attribute the negative to whatever did the looking.
          registryQueried
          ? 'Public well registry'
          : imageryQueried
            ? 'Aerial imagery'
            : 'Public well registry';

  /** The negative sentence, naming only the sources that spoke. */
  const negativeEvidence = (() => {
    const consulted: string[] = [];
    if (registryQueried) consulted.push('the registry');
    if (imageryQueried) consulted.push('aerial imagery');
    // A permit file is always readable, so its absence is always a real check.
    consulted.push('no permit on file');
    return `No on-parcel well found — checked ${consulted.join(', ')}`;
  })();

  const wellEvidence = registryRecord
    ? `Registry record #${registryRecord.id} at ${Math.round(registryRecord.distanceMeters ?? 0)}m`
    : permitOnFile
      ? 'Well permit on file for this parcel'
      : wells.detected
        ? 'Well head or pump house visible in imagery'
        : wellChecked
          ? negativeEvidence
          : // Nothing was consulted — must not read as a negative finding.
            'Well registry not yet queried';

  // ---- Rule 2: multiple water meters --------------------------------------
  /*
   * VISUAL ONLY. This rule counts what was SEEN in street-level imagery.
   *
   * It previously took `Math.max(observed, cis.meterCount)`, so a second
   * metered service on the account fired the rule on its own. The client ruled
   * that out explicitly: "our data set won't do that. So you have to look for
   * it visually. You're going to have to look on Google Maps Street View."
   * Their billing extract does not reliably carry the second service, so a rule
   * keyed to it would report HIGH on the properties whose records happen to be
   * good and stay silent on exactly the ones the programme is trying to find.
   *
   * The CIS count is still shown alongside as corroboration, and a disagreement
   * between the two still scores through the separate `meter-discrepancy`
   * factor in risk.ts. It just cannot fire this rule by itself.
   */
  const observedMeters = findings?.meters.detected ? findings.meters.count : 0;
  const meterCount = meters.detected ? observedMeters : 0;
  const metersTriggered = meterCount > 1;
  const recordedMeters = cis.meterCount;
  const meterAnalysed = findings?.meters.analysed ?? false;

  /*
   * A drive-by photograph runs the same street-level pass as a Street View
   * tile, so the rule fires identically — but the indicator panel prints this
   * string as the provenance of the finding, and a field photograph credited to
   * a vendor name is a false attribution in the inspector's record.
   */
  const streetSource: RiskRule['source'] =
    findings?.meters.source === 'drive_by' ? 'Drive-by photography' : 'Street-level imagery';
  const streetLabel = streetSource === 'Drive-by photography' ? 'drive-by' : 'street-level';

  // ---- Rule 3: water storage tank -----------------------------------------
  const tankTriggered = tanks.detected;
  const tankAnalysed = findings?.tanks.analysed ?? false;

  return [
    {
      id: 'private-well',
      label: 'Private well',
      triggered: wellTriggered,
      evidence: wellEvidence,
      reason:
        'An on-parcel private well is an uncontrolled auxiliary supply. Any cross-connection to the premise plumbing can push untreated groundwater into the public main.',
      source: wellSource,
      confidence: !wellTriggered
        ? null
        : registryRecord
          ? registryConfidence(registryRecord.distanceMeters)
          : permitOnFile
            ? 0.99
            : (findings?.wells.confidence ?? null),
      humanConfirmed: wells.humanConfirmed,
      detail: registryRecord ? `Well ID ${registryRecord.id}` : undefined,
      /*
       * The registry is authoritative on its own — a completed lookup with no
       * on-parcel record IS a negative finding, imagery or not. So this rule
       * counts as analysed whenever the registry ran, and only reports "not
       * analysed" when nothing at all was checked.
       */
      analysed: wellChecked,
    },
    {
      id: 'multiple-meters',
      label: 'Multiple water meters',
      triggered: metersTriggered,
      /*
       * Three distinct states, not two. "Not analysed" must never read as
       * "none found" — no street-level imagery means nobody looked at the
       * front of the property, and that is what drives REQUIRES REVIEW rather
       * than a clear result.
       */
      evidence: !meterAnalysed
        ? 'No street-level imagery analysed'
        : metersTriggered
          ? `${meterCount} meters visible in ${streetLabel} imagery` +
            (recordedMeters > 0 ? ` (${recordedMeters} on the account)` : '')
          : meterCount === 1
            ? `One meter visible in ${streetLabel} imagery`
            : `No meter visible in ${streetLabel} imagery`,
      reason:
        'A second service is normally a dedicated irrigation line. Irrigation runs below grade to hose bibs and sprinkler heads, which is the most common uncontrolled connection on a residential parcel.',
      source: streetSource,
      confidence: metersTriggered ? (findings?.meters.confidence ?? null) : null,
      humanConfirmed: meters.humanConfirmed,
      detail: metersTriggered ? `${meterCount} meters` : undefined,
      analysed: meterAnalysed,
    },
    {
      id: 'storage-tank',
      label: 'Water storage tank',
      triggered: tankTriggered,
      evidence: !tankAnalysed
        ? 'No aerial imagery analysed'
        : tankTriggered
          ? 'Above-ground storage vessel visible in aerial imagery'
          : 'No above-ground storage vessel visible in aerial imagery',
      reason:
        'A storage tank holds water outside the pressurised main. If it is topped up from the service without an air gap, backflow from the tank reaches the distribution system directly.',
      source: 'Aerial imagery',
      confidence: tankTriggered ? (findings?.tanks.confidence ?? null) : null,
      humanConfirmed: tanks.humanConfirmed,
      analysed: tankAnalysed,
    },
  ];
}

/** The rules that fired, in the order the client specified. */
export function triggeredRules(rules: RiskRule[]): RiskRule[] {
  return rules.filter((r) => r.triggered);
}
