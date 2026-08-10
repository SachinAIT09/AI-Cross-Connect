/**
 * Does a registered well sit ON this parcel?
 *
 * This module exists because the build previously answered a different
 * question. `classifyRelevance` called anything within 50 metres `on_parcel`,
 * which is a proximity proxy wearing parcel language: a well 50m away is very
 * often on the neighbour's lot, and one 60m away can easily be on this one. The
 * proxy is removed rather than tuned — no threshold on distance-from-a-point can
 * answer a containment question.
 *
 * THE THREE IDEAS HERE, IN THE ORDER THEY MATTER.
 *
 * 1. A coordinate is only as good as how it was surveyed. California's OSWCR
 *    records are frequently registered to the centre of a 1x1 mile PLSS section.
 *    Testing such a point against a parcel polygon produces a confident-looking
 *    answer from an input that cannot support one. So accuracy CLASS gates the
 *    test: a section-scale coordinate does not get a containment result that is
 *    then caveated, it gets no containment result at all.
 *
 * 2. Some registries name the parcel outright. CA publishes `APN` and BC
 *    publishes `legal_pid`. That is a stronger answer than any geometry we could
 *    compute, and it never touches the coordinate — so it is deliberately NOT
 *    subject to the accuracy gate, and is kept as its own state with its own
 *    evidence rather than being folded in as a special case.
 *
 * 3. "Not checked" is not "nothing found". `ambiguous` and `undetermined` are
 *    real answers that route to a human, and nothing downstream is permitted to
 *    collapse them into a boolean.
 */

/**
 * How well the registry's coordinate locates the actual wellhead.
 *
 * Per provider, configured in the provider registry — never a literal at a call
 * site. Some registries additionally publish a per-record accuracy field
 * (CA's `LLAccuracy`, BC's `coordinate_acquisition_code`); those may only
 * DOWNGRADE a record from its provider's class, never promote it, because a
 * per-record claim of precision cannot be verified from here.
 */
export type WellAccuracyClass = 'parcel_scale' | 'driller_report' | 'section_scale';

/**
 * The accuracy classes a geometric containment test may be run against.
 *
 * `section_scale` is excluded at the type level, which is what makes rule 1
 * above structural rather than a runtime convention someone can forget.
 */
export type GeometricAccuracyClass = Exclude<WellAccuracyClass, 'section_scale'>;

export const WELL_ACCURACY_LABELS: Record<WellAccuracyClass, string> = {
  parcel_scale: 'Located to the parcel',
  driller_report: "Located from the driller's record",
  section_scale: 'Located to the survey section only',
};

/** Prose for why a class does or does not support a containment test. */
export const WELL_ACCURACY_NOTES: Record<WellAccuracyClass, string> = {
  parcel_scale:
    'The registry positions this record at the wellhead, so it can be tested against the parcel boundary.',
  driller_report:
    "Positioned from the driller's submitted record — accurate to within tens of metres, so a wider boundary margin applies.",
  section_scale:
    'Positioned to the centre of a survey section, which can be a mile from the wellhead. Containment cannot be determined from this record.',
};

export type WellContainmentState =
  | 'on_parcel_by_apn'
  | 'on_parcel'
  | 'ambiguous'
  | 'off_parcel'
  | 'undetermined';

export const CONTAINMENT_LABELS: Record<WellContainmentState, string> = {
  on_parcel_by_apn: 'On this parcel — registry names the parcel',
  on_parcel: 'On this parcel',
  ambiguous: 'On the boundary — needs review',
  off_parcel: 'Not on this parcel',
  undetermined: 'Could not be determined',
};

/** How the state was arrived at. Recorded so a determination can be re-derived. */
export type WellDeterminationMethod =
  /** Point-in-polygon against a fetched parcel boundary. */
  | 'geometry'
  /** The registry's own parcel identifier matched the property's. */
  | 'apn'
  /** Accuracy class too coarse — the test was refused, not failed. */
  | 'refused'
  /** No parcel boundary was obtainable for this jurisdiction. */
  | 'unavailable';

/**
 * States that a human has to look at.
 *
 * Exported as a function rather than a list so every call site asks the same
 * question. The two are NOT equivalent and both must reach an inspector:
 * `ambiguous` means we looked and could not tell; `undetermined` means we could
 * not look.
 */
export function requiresReview(state: WellContainmentState): boolean {
  return state === 'ambiguous' || state === 'undetermined';
}

/** States that assert a well IS on the parcel. The only ones that may fire a rule. */
export function isOnParcel(state: WellContainmentState): boolean {
  return state === 'on_parcel' || state === 'on_parcel_by_apn';
}

/**
 * How far from the boundary a point stops being a confident answer.
 *
 * Keyed by accuracy class because the margin has to reflect how wrong the
 * coordinate could be: a driller's record needs a wider band than a
 * parcel-located one. `section_scale` has no entry BY CONSTRUCTION — it never
 * reaches a buffer, because it never reaches the test.
 */
export const CONTAINMENT_BUFFER_METERS: Readonly<Record<GeometricAccuracyClass, number>> = {
  parcel_scale: 15,
  driller_report: 50,
};

/** Applied when a caller overrides the per-class table with a single value. */
export const DEFAULT_CONTAINMENT_BUFFER_METERS = 30;

/**
 * Normalised well condition.
 *
 * Only two of the five registries publish anything of the sort (SFWMD's
 * `STATUS`/`DESTROYED`, GWELLS' `well_status`), so `unknown` is the ordinary
 * case rather than an error state — CA, Ontario and NY cannot supply one at all.
 * `statusRaw` keeps the registry's own wording, because these vocabularies do
 * not agree with each other and the original term is the auditable fact.
 */
export type WellStatusClass =
  | 'active'
  | 'inactive'
  | 'decommissioned'
  | 'destroyed'
  | 'proposed'
  | 'unknown';

export const WELL_STATUS_LABELS: Record<WellStatusClass, string> = {
  active: 'Active',
  inactive: 'Inactive',
  decommissioned: 'Decommissioned',
  destroyed: 'Destroyed',
  proposed: 'Proposed',
  unknown: 'Status not published',
};

/**
 * Which statuses count as a hazard.
 *
 * Deliberately accept-all by default and deliberately NOT consulted by the risk
 * rules. Whether a plugged or abandoned well remains a cross-connection concern
 * is an open question for the client — a decommissioned well that was never
 * properly sealed is still a path. So the data is carried and the filter is
 * configurable, and this module takes no position.
 */
export type WellStatusFilter = 'accept_all' | ReadonlySet<WellStatusClass>;

export const DEFAULT_WELL_STATUS_FILTER: WellStatusFilter = 'accept_all';

export function passesStatusFilter(status: WellStatusClass, filter: WellStatusFilter): boolean {
  return filter === 'accept_all' || filter.has(status);
}

/** Everything a registry told us about one well, normalised. */
export interface WellEvidenceRecord {
  id: string;
  latitude?: number;
  longitude?: number;
  /** Permit, licence or completion-report number, whichever the registry issues. */
  permitId?: string;
  /** The registry's own parcel identifier, when it publishes one. */
  apn?: string;
  status: WellStatusClass;
  /** The registry's exact wording. Kept for audit; never parsed downstream. */
  statusRaw?: string;
  completedAt?: string;
  useType?: string;
  depthMeters?: number;
  /** Deep link to the registry's own record, where one exists. */
  sourceUrl?: string;
  city?: string;
  county?: string;
  /** This record's class, after any per-record downgrade. */
  accuracyClass: WellAccuracyClass;
}

/** Where the parcel boundary came from, so a determination can be reconstructed. */
export interface ParcelProvenance {
  provider: string;
  apn: string | null;
  sourceUrl: string;
  fetchedAt: string;
  /** Coordinate reference system of the geometry as fetched, e.g. 'EPSG:4326'. */
  crs: string;
}

/**
 * One well, one determination, and enough evidence to re-derive it.
 *
 * The audit requirement is that any determination can be reconstructed without
 * re-querying anything: which parcel source and when, the well's coordinate and
 * permit, the accuracy class that gated the test, the buffer applied, and the
 * state that came out.
 */
export interface WellDetermination {
  state: WellContainmentState;
  method: WellDeterminationMethod;
  /** The class the decision was made under — the record's, after downgrade. */
  accuracyClass: WellAccuracyClass;
  /** Null when no geometric test ran (APN match, refusal, or no parcel). */
  bufferMeters: number | null;
  /** Signed: positive inside the parcel, negative outside. Null when no test ran. */
  boundaryDistanceMeters: number | null;
  well: WellEvidenceRecord;
  parcel: ParcelProvenance | null;
  registryProvider: string;
  /** Why no determination was possible. Null unless state is `undetermined`. */
  reason: string | null;
}
