import type { WellContainmentSummary } from '../services/wellFusion';
import type { WellAccuracyClass, WellStatusClass } from './wellDetermination';
export type ImageSourceType = 'satellite' | 'street_view' | 'drive_by';

export interface PropertyImage {
  id: string;
  sourceType: ImageSourceType;
  dataUrl: string;
  fileName: string;
}

/**
 * A model-estimated region on one image.
 *
 * `box` is [x0, y0, x1, y1] normalised 0–1 against the image it belongs to, so
 * it survives any display size. These come from the vision model itself — an
 * earlier revision drew boxes derived from a hash of the image id, which
 * asserted a localisation the system did not perform. Everything that renders
 * a region must caption it as ESTIMATED: this model localises far less
 * reliably than it classifies, and a tight rectangle implies a precision the
 * coordinates do not carry.
 */
export interface DetectionRegion {
  /** [x0, y0, x1, y1], normalised 0–1, origin top-left. */
  box: [number, number, number, number];
  label: string;
  /** Which attached image the box belongs to. */
  imageId: string;
}

export interface Detection {
  detected: boolean;
  confidence: number;
  notes: string;
  /**
   * Whether any imagery capable of answering this category was actually
   * analysed.
   *
   * The critical distinction in the product: `analysed: false` means nobody
   * looked, `analysed: true, detected: false` means somebody looked and found
   * nothing. Collapsing the two lets a property with no satellite tile report
   * "no tank" — a confident clear result nobody would revisit. Drives
   * REQUIRES_REVIEW in the risk engine.
   */
  analysed: boolean;
  /** The imagery source that produced this finding, when one did. */
  source: ImageSourceType | null;
  /** Model-estimated regions. Empty when the model returned none. */
  regions: DetectionRegion[];
}

export interface MeterDetection extends Detection {
  count: number;
}

export interface AssessmentFindings {
  tanks: Detection;
  wells: Detection;
  meters: MeterDetection;
  backflowAssemblies: Detection;
}

export type FindingCategory = keyof AssessmentFindings;

export interface WellDatasetMatch {
  /**
   * Whether the registry had MORE records than were returned.
   *
   * Providers cap their result set. `recordCount` is therefore the number of
   * records in hand, not the number that exist — and a determination that says
   * "3 records within ~1 mile" when the registry holds forty is materially
   * misleading about how well-dense a parcel is. When this is true the count
   * must be presented as a floor ("at least N"), never as a total.
   */
  truncated: boolean;
  source: string;
  matched: boolean;
  recordCount: number;
  records: WellDatasetRecord[];
  caveat: string;
}

export interface WellDatasetRecord {
  id: string;
  city?: string;
  county?: string;
  latitude?: number;
  longitude?: number;
  /**
   * Straight-line metres from the property's coordinate.
   *
   * RETAINED AS EVIDENCE ONLY. This no longer decides anything: it does not
   * gate a rule, it does not contribute to a score, and it is not a proxy for
   * whether the well is on the parcel. It is shown so an inspector can sanity
   * check a determination, and nothing downstream may branch on it.
   */
  distanceMeters?: number;
  /** The registry's own parcel identifier, where it publishes one. */
  apn?: string;
  permitId?: string;
  status: WellStatusClass;
  /** The registry's exact wording, kept for audit. Never parsed downstream. */
  statusRaw?: string;
  completedAt?: string;
  useType?: string;
  depthMeters?: number;
  sourceUrl?: string;
  /** This record's accuracy class, after any per-record downgrade. */
  accuracyClass: WellAccuracyClass;
}

export type PropertyStatus = 'idle' | 'extracting' | 'ready' | 'error';

/**
 * Union rather than an enum — tsconfig sets `erasableSyntaxOnly`.
 *
 * `needs_field_visit` exists because it is the most common real outcome of a
 * desktop screen: the imagery is inconclusive and somebody has to go and look.
 * Forcing that into confirm/reject would put a determination on record that the
 * inspector never actually made.
 */
export type ReviewStatus = 'pending' | 'confirmed' | 'rejected' | 'needs_field_visit';

export type Decision = Exclude<ReviewStatus, 'pending'>;

export const DECISION_LABELS: Record<ReviewStatus, string> = {
  pending: 'Awaiting review',
  confirmed: 'Confirmed present',
  rejected: 'Rejected',
  needs_field_visit: 'Needs field visit',
};

/**
 * Structured reasons, not free text. Free text cannot be aggregated, so a
 * programme could never answer "why does the model fail here?" — which is the
 * question that drives the next round of model work.
 */
export const REASON_CODES: Record<'rejected' | 'needs_field_visit', { id: string; label: string }[]> = {
  rejected: [
    { id: 'not-present', label: 'Asset is not present' },
    { id: 'misidentified', label: 'Model misidentified another object' },
    { id: 'already-on-record', label: 'Already captured in the system of record' },
    { id: 'out-of-scope', label: 'Outside the assessed parcel' },
    { id: 'other', label: 'Other (see note)' },
  ],
  needs_field_visit: [
    { id: 'imagery-inconclusive', label: 'Imagery inconclusive' },
    { id: 'obstructed', label: 'View obstructed (vegetation, fence, structure)' },
    { id: 'verify-assembly', label: 'Verify assembly type and test status' },
    { id: 'suspected-auxiliary', label: 'Suspected auxiliary supply — confirm on site' },
    { id: 'other', label: 'Other (see note)' },
  ],
};

export function reasonLabel(code: string | null): string | null {
  if (!code) return null;
  const all = [...REASON_CODES.rejected, ...REASON_CODES.needs_field_visit];
  return all.find((r) => r.id === code)?.label ?? code;
}

/**
 * What the certified specialist decided, kept deliberately separate from
 * `Detection` (which is the wire format built from the model's JSON).
 *
 * The snapshot fields record what the model was asserting at the moment the
 * decision was made. That is what makes re-running the analysis safe: the
 * decision survives, but if the model has since changed its mind we can say
 * so instead of silently carrying a signature across to a different claim.
 */
export interface CategoryReview {
  status: ReviewStatus;
  decidedAt: string | null;
  /** The specialist's own note. Never the model's — that lives on Detection. */
  note: string;
  /** Structured reason for a reject or field-visit outcome. See REASON_CODES. */
  reasonCode: string | null;
  modelAsserted: boolean | null;
  modelConfidence: number | null;
  /** Who filed the determination — the audit trail a regulator will ask for. */
  decidedBy: string | null;
}

/**
 * A determination successfully transmitted to a utility system of record.
 *
 * `target` is a plain string rather than the service's key union: types/ must
 * not depend on services/. Only SUCCESSFUL sends are recorded — a failure is
 * transient UI state, not a fact about the determination.
 */
export interface IntegrationHandoff {
  target: string;
  targetLabel: string;
  sentAt: string;
  httpStatus: number;
  referenceId: string | null;
}

export interface PropertyAssessment {
  id: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  images: PropertyImage[];
  aiFindings: AssessmentFindings | null;
  reviews: Record<FindingCategory, CategoryReview>;
  wellMatch: WellDatasetMatch | null;
  /**
   * Whether any registry record is ON this parcel.
   *
   * Separate from `wellMatch`, which is only ever "records near a coordinate".
   * Null means the determination has not been attempted — which is NOT the same
   * as determining that no well is present, and nothing may treat it as such.
   */
  containment: WellContainmentSummary | null;
  status: PropertyStatus;
  error: string | null;
  /**
   * Handoffs to utility systems of record, oldest first.
   *
   * An array, not a single field: a determination can legitimately go to both
   * CCS and KloudGin, and a re-send after a corrected review is a second event
   * rather than an overwrite of the first.
   */
  handoffs: IntegrationHandoff[];
}

/**
 * A decision is stale when the model's assertion has flipped since it was made.
 *
 * Compares `detected` only, never `confidence` — confidence jitters on every
 * model call even when the assertion is unchanged, so comparing it would mark
 * everything stale, always.
 */
export function isReviewStale(review: CategoryReview, detection: Detection): boolean {
  return (
    review.status !== 'pending' &&
    review.modelAsserted !== null &&
    review.modelAsserted !== detection.detected
  );
}

/** `analysed: false` throughout — nothing has been looked at yet. */
const UNANALYSED = { detected: false, confidence: 0, notes: '', analysed: false, source: null, regions: [] };

export const EMPTY_FINDINGS: AssessmentFindings = {
  tanks: { ...UNANALYSED },
  wells: { ...UNANALYSED },
  meters: { ...UNANALYSED, count: 0 },
  backflowAssemblies: { ...UNANALYSED },
};

const PENDING_REVIEW: CategoryReview = {
  status: 'pending',
  decidedAt: null,
  note: '',
  reasonCode: null,
  modelAsserted: null,
  modelConfidence: null,
  decidedBy: null,
};

/** Fresh, undecided reviews for every category. Call it — don't share the object. */
export function emptyReviews(): Record<FindingCategory, CategoryReview> {
  return {
    tanks: { ...PENDING_REVIEW },
    wells: { ...PENDING_REVIEW },
    meters: { ...PENDING_REVIEW },
    backflowAssemblies: { ...PENDING_REVIEW },
  };
}

export const CATEGORY_LABELS: Record<FindingCategory, string> = {
  tanks: 'Tanks',
  wells: 'Wells',
  meters: 'Meters',
  backflowAssemblies: 'Backflow Prevention Assemblies',
};
