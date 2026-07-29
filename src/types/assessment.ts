export type ImageSourceType = 'satellite' | 'street_view' | 'drive_by';

export interface PropertyImage {
  id: string;
  sourceType: ImageSourceType;
  dataUrl: string;
  fileName: string;
}

export interface Detection {
  detected: boolean;
  confidence: number;
  notes: string;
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
  distanceMeters?: number;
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

export interface PropertyAssessment {
  id: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  images: PropertyImage[];
  aiFindings: AssessmentFindings | null;
  reviews: Record<FindingCategory, CategoryReview>;
  wellMatch: WellDatasetMatch | null;
  status: PropertyStatus;
  error: string | null;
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

export const EMPTY_FINDINGS: AssessmentFindings = {
  tanks: { detected: false, confidence: 0, notes: '' },
  wells: { detected: false, confidence: 0, notes: '' },
  meters: { detected: false, confidence: 0, notes: '', count: 0 },
  backflowAssemblies: { detected: false, confidence: 0, notes: '' },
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
