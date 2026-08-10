import type { WellContainmentSummary } from '../services/wellFusion';
import type { WellDetermination } from '../types/wellDetermination';
import type { AssessmentFindings, CategoryReview, FindingCategory } from '../types/assessment';
import type { CisRecord } from '../types/platform';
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
  /** Containment determinations from services/wellFusion. Null = never run. */
  containment: WellContainmentSummary | null;
  cis: CisRecord;
}

/**
 * The registry record determined to be ON this parcel, if any.
 *
 * Named for what it does. Its predecessor was called `onParcelWell` while
 * actually testing whether the nearest record was within fifty metres of the
 * property's coordinate — a proximity proxy wearing the name of a containment
 * test. Fifty metres is the neighbour's garden on a narrow lot, and a well on
 * the neighbour's land is explicitly not a finding.
 *
 * This now reads a determination made upstream by services/wellFusion, which is
 * the only component entitled to assert containment. `ambiguous` and
 * `undetermined` deliberately do NOT fire the rule and are surfaced separately
 * — an unresolved question is not a negative finding.
 */
function determinedOnParcelWell(containment: WellContainmentSummary | null) {
  return containment?.onParcel?.[0] ?? null;
}

/**
 * Confidence in a registry-sourced well finding.
 *
 * Derived from HOW the determination was made and how well the source locates a
 * wellhead — not from raw metres, which was the previous basis and which
 * measured the wrong thing entirely (distance from the property's coordinate,
 * on a scale where 30m could be either side of a boundary).
 *
 * An identifier match outranks any geometry: the authority is naming the parcel
 * rather than us inferring it from a point.
 */
function registryConfidence(determination: WellDetermination): number {
  if (determination.method === 'apn') return REGISTRY_CONFIDENCE.identifierMatch;
  return REGISTRY_CONFIDENCE.geometry[determination.accuracyClass];
}

/**
 * Confidence table, keyed by what actually varies. Values are a demonstration
 * calibration for this POC, not an adopted standard.
 */
const REGISTRY_CONFIDENCE = {
  /** The registry names this parcel. No coordinate involved. */
  identifierMatch: 0.98,
  geometry: {
    parcel_scale: 0.95,
    driller_report: 0.88,
    /*
     * Unreachable in practice: a section-scale record never produces a
     * geometric determination, because `decideContainment` refuses the test.
     * Present so the table is total and cannot fall through to `undefined` if
     * the gate is ever relaxed.
     */
    section_scale: 0.5,
  },
} as const;

export function evaluateRiskRules({
  findings,
  reviews,
  containment,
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
  const registryRecord = determinedOnParcelWell(containment);
  const permitOnFile = cis.wellPermitOnFile;
  const wellTriggered = Boolean(registryRecord) || permitOnFile || wells.detected;

  /*
   * A negative may only be credited to a source that was actually consulted,
   * AND to a question that was actually answered.
   *
   * The second half is the harder one. The registry running is not the same as
   * the on-parcel question being settled: the lookup can succeed, return
   * records, and still leave containment `undetermined` because the county
   * publishes no parcel boundary or the coordinates are section-scale. The
   * previous wording said "No on-parcel well found — checked the registry"
   * whenever the registry had run, which asserted a determination that was
   * never performed, on a sentence that goes into a filed determination.
   */
  // Truthiness, not `!== null`: a caller may omit the field entirely, and an
  // undefined containment must read as 'never determined', not crash.
  const registryQueried = Boolean(containment);
  const containmentSettled = containment?.overall === 'off_parcel';
  const containmentUnresolved =
    containment?.overall === 'undetermined' || containment?.overall === 'ambiguous';
  const imageryQueried = findings?.wells.analysed ?? false;
  /*
   * An UNRESOLVED containment dominates every other negative.
   *
   * Aerial imagery finding no wellhead is a real observation, but it cannot see
   * a capped, buried or outbuilding-housed well, and the registry exists
   * precisely to cover that. So when the registry ran and could not settle the
   * on-parcel question, this rule reports "not analysed" even though imagery
   * looked — otherwise a parcel in a county with no published boundary would
   * come back LOW_RISK on the strength of a photograph, which is the false
   * clear this whole change exists to remove.
   */
  const wellChecked = containmentUnresolved
    ? false
    : containmentSettled || permitOnFile || imageryQueried;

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

  /**
   * The negative sentence, naming only the sources that spoke AND only the
   * question they actually answered.
   */
  const negativeEvidence = (() => {
    const consulted: string[] = [];
    if (containmentSettled) consulted.push('the registry, against the parcel boundary');
    if (imageryQueried) consulted.push('aerial imagery');
    // A permit file is always readable, so its absence is always a real check.
    consulted.push('no permit on file');
    return `No well on this parcel — checked ${consulted.join(', ')}`;
  })();

  /**
   * What an unresolved containment says. Never a negative, and never silent:
   * this is the state three of the five registries produce by default, and it
   * has to read as an open question on the determination.
   */
  const unresolvedEvidence = containment
    ? `Registry returned ${containment.recordCount}${containment.truncated ? '+' : ''} record(s); ` +
      `on-parcel status could not be determined — ${containment.reviewRequired[0]?.reason ?? 'no parcel boundary available'}`
    : 'Well registry not yet queried';

  const wellEvidence = registryRecord
    ? registryRecord.method === 'apn'
      ? `Registry record #${registryRecord.well.id} is registered to this parcel (${registryRecord.well.apn})`
      : `Registry record #${registryRecord.well.id} falls inside the parcel boundary`
    : permitOnFile
      ? 'Well permit on file for this parcel'
      : wells.detected
        ? 'Well head or pump house visible in imagery'
        : containmentUnresolved
          ? unresolvedEvidence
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
          ? registryConfidence(registryRecord)
          : permitOnFile
            ? 0.99
            : (findings?.wells.confidence ?? null),
      humanConfirmed: wells.humanConfirmed,
      detail: registryRecord
        ? `Well ID ${registryRecord.well.id}${registryRecord.well.permitId ? ` · permit ${registryRecord.well.permitId}` : ''}`
        : undefined,
      /*
       * A completed lookup is NOT the same as an answered question.
       *
       * This previously counted as analysed whenever the registry ran. But the
       * registry running only tells us what is nearby — the on-parcel question
       * can still be unresolved because the county publishes no parcel boundary
       * or the coordinates are section-scale, which is the DEFAULT outcome for
       * three of the five configured providers.
       *
       * So `wellChecked` now requires containment to be genuinely SETTLED
       * (`off_parcel`), not merely attempted. An unresolved determination
       * leaves this rule unanalysed, which is what drives REQUIRES_REVIEW
       * instead of a clear LOW_RISK — the distinction between "we looked and
       * found nothing" and "we could not look" has to survive all the way to
       * the disposition.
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
