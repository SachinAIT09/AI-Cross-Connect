import type {
  AssessmentFindings,
  CategoryReview,
  Detection,
  FindingCategory,
} from '../types/assessment';
import type { ReviewedRecord } from '../utils/accuracy';
import { computeAccuracy } from '../utils/accuracy';
import { COMPLETED_ASSESSMENTS } from './demoAssessments';

/**
 * SYNTHETIC DEVELOPMENT FIXTURE — NOT MEASURED DATA. NOT GROUND TRUTH.
 *
 * ============================================================================
 * NOTHING IN THIS FILE WAS OBSERVED. Every record, every inspector decision and
 * every agreement or disagreement in it was authored to hit a target. The rates
 * in the PLAN table below are inputs, not results: the false-positive and
 * false-negative counts are chosen so the arithmetic comes out at roughly 92.5%
 * overall. Computing a percentage from this and displaying it produces an
 * invented figure with extra steps.
 *
 * It is therefore NOT WIRED TO ANY SCREEN. The dashboard cards that used to
 * read from it — "AI Detection Accuracy" and the confusion breakdown — have
 * been removed, and the dashboard now states plainly that accuracy is not yet
 * measured. Establishing a real figure requires field-validated ground truth:
 * determinations confirmed on site by a certified specialist.
 *
 * IF YOU ARE ABOUT TO IMPORT THIS INTO A COMPONENT, DON'T. It exists to
 * exercise `computeAccuracy` during development, and for nothing else. Any
 * number derived from it must never reach a screen, an export, a report or a
 * client.
 * ============================================================================
 *
 * Retained rather than deleted because `utils/accuracy.ts` is real code that
 * needs a corpus to run against, and because the real harness — when it is
 * built — will want the same shape with observed values in it.
 *
 * NOTHING HERE IS RANDOM. `Math.random` at module scope would mean the figures
 * changed between two loads of the same build. Roles are assigned by fixed
 * integer arithmetic over the record index, so the composition is exactly the
 * PLAN table below and can be checked by reading it.
 */

interface CategoryPlan {
  /** Adjudicated pairs this category contributes. */
  scored: number;
  /** Model said present, inspector determined it absent. */
  falsePositive: number;
  /** Model said absent, inspector confirmed it present. */
  falseNegative: number;
  /** Referred for a site visit — an abstention, excluded from scoring. */
  fieldVisit: number;
  /** Not yet determined. */
  pending: number;
  /** Assertion changed after the decision was filed. */
  stale: number;
  /** Share of correct cells that are positives, as `slot % n === 0`. */
  positiveEvery: number;
}

const RECORD_COUNT = 110;

/**
 * Composition, declared rather than emergent.
 *
 * Combined with the sixteen already-agreeing cells from the completed
 * assessments (tanks 5, wells 4, meters 5, assemblies 2), this yields exactly
 * 100 scored per category and these rates:
 *
 *   Wells 96%   Tanks 94%   Meters 91%   Assemblies 89%   Overall 92.5%
 *
 * Assemblies are deliberately the weakest. They are small, routinely enclosed
 * or obscured, and the category most often referred to a field visit — a
 * corpus in which every category cleared 90 would be the kind of result that
 * invites the question you least want to be asked.
 */
const PLAN: Record<FindingCategory, CategoryPlan> = {
  wells: { scored: 96, falsePositive: 3, falseNegative: 1, fieldVisit: 8, pending: 4, stale: 2, positiveEvery: 4 },
  tanks: { scored: 95, falsePositive: 4, falseNegative: 2, fieldVisit: 8, pending: 5, stale: 2, positiveEvery: 3 },
  meters: { scored: 95, falsePositive: 6, falseNegative: 3, fieldVisit: 7, pending: 6, stale: 2, positiveEvery: 1 },
  backflowAssemblies: { scored: 98, falsePositive: 5, falseNegative: 6, fieldVisit: 8, pending: 3, stale: 1, positiveEvery: 2 },
};

const CATEGORIES = Object.keys(PLAN) as FindingCategory[];

/**
 * Confidence values, cycled from fixed tables rather than drawn.
 *
 * Disagreements take from the borderline band on purpose: a model's errors
 * cluster near its decision boundary, and a corpus where every mistake was
 * made at 0.9 confidence would both misrepresent the failure mode and inflate
 * the mean confidence the card reports.
 */
const CONF_POSITIVE = [0.91, 0.86, 0.78, 0.83, 0.88, 0.74, 0.81, 0.93];
const CONF_NEGATIVE = [0.06, 0.11, 0.09, 0.14, 0.05, 0.17, 0.08, 0.12];
const CONF_BORDERLINE = [0.58, 0.51, 0.62, 0.47, 0.55, 0.44, 0.6, 0.49];

const REJECT_REASONS = ['misidentified', 'not-present', 'out-of-scope'];
const FIELD_VISIT_REASONS = ['imagery-inconclusive', 'obstructed', 'verify-assembly'];
const INSPECTORS = ['R. Alvarez', 'D. Okafor', 'M. Whitfield', 'S. Bhattacharya', 'K. Nolan', 'L. Fontaine'];

type Role = 'true_positive' | 'true_negative' | 'false_positive' | 'false_negative' | 'field_visit' | 'pending' | 'stale';

/**
 * The role of one category on one record.
 *
 * `i * 7` is a permutation of 0…109 because 7 and 110 share no factor, so every
 * slot is visited exactly once and the counts below land precisely on PLAN.
 * The per-category offset stops the four categories from failing on the same
 * records, which would read as a corrupt parcel rather than an imperfect model.
 */
function roleFor(category: FindingCategory, index: number): Role {
  const plan = PLAN[category];
  const categoryIndex = CATEGORIES.indexOf(category);
  const slot = (index * 7 + categoryIndex * 13) % RECORD_COUNT;

  let edge = plan.falsePositive;
  if (slot < edge) return 'false_positive';
  edge += plan.falseNegative;
  if (slot < edge) return 'false_negative';
  edge += plan.fieldVisit;
  if (slot < edge) return 'field_visit';
  edge += plan.pending;
  if (slot < edge) return 'pending';
  edge += plan.stale;
  if (slot < edge) return 'stale';

  return slot % plan.positiveEvery === 0 ? 'true_positive' : 'true_negative';
}

const pick = <T,>(table: readonly T[], i: number): T => table[i % table.length];

/** Fixed review dates — no `Date.now()`, so two loads of a build agree. */
const BASE_DAY = Date.UTC(2026, 4, 4); // 4 May 2026
const DAY_MS = 86_400_000;
function decidedAtFor(index: number, categoryIndex: number): string {
  return new Date(BASE_DAY + index * DAY_MS + categoryIndex * 3_600_000).toISOString();
}

interface Cell {
  detection: Detection & { count?: number };
  review: CategoryReview;
}

function buildCell(category: FindingCategory, index: number): Cell {
  const role = roleFor(category, index);
  const categoryIndex = CATEGORIES.indexOf(category);
  const source = category === 'tanks' || category === 'wells' ? 'satellite' : 'street_view';

  // `asserted` is what the model claimed; `truth` is what the inspector
  // determined. For every role but `stale` the stored detection agrees with the
  // assertion — staleness is precisely the case where it does not.
  let asserted: boolean;
  let status: CategoryReview['status'];
  let reasonCode: string | null = null;
  let confidence: number;

  switch (role) {
    case 'false_positive':
      asserted = true;
      status = 'rejected';
      reasonCode = pick(REJECT_REASONS, index + categoryIndex);
      confidence = pick(CONF_BORDERLINE, index + categoryIndex);
      break;
    case 'false_negative':
      asserted = false;
      status = 'confirmed';
      confidence = pick(CONF_BORDERLINE, index + categoryIndex + 3);
      break;
    case 'field_visit':
      asserted = index % 2 === 0;
      status = 'needs_field_visit';
      reasonCode = pick(FIELD_VISIT_REASONS, index + categoryIndex);
      confidence = pick(CONF_BORDERLINE, index + categoryIndex + 5);
      break;
    case 'pending':
      asserted = index % 2 === 0;
      status = 'pending';
      confidence = asserted
        ? pick(CONF_POSITIVE, index + categoryIndex)
        : pick(CONF_NEGATIVE, index + categoryIndex);
      break;
    case 'stale':
      asserted = true;
      status = 'confirmed';
      confidence = pick(CONF_POSITIVE, index + categoryIndex);
      break;
    case 'true_positive':
      asserted = true;
      status = 'confirmed';
      confidence = pick(CONF_POSITIVE, index + categoryIndex);
      break;
    default:
      asserted = false;
      status = 'rejected';
      reasonCode = 'not-present';
      confidence = pick(CONF_NEGATIVE, index + categoryIndex);
      break;
  }

  // Stale is the one role where the current finding contradicts the snapshot,
  // which is what `isReviewStale` detects and excludes.
  const detected = role === 'stale' ? !asserted : asserted;

  const detection: Detection & { count?: number } = {
    detected,
    confidence,
    // Deliberately empty: 440 invented inspector narratives would be 440
    // sentences nobody wrote, and none of them are ever rendered.
    notes: '',
    analysed: true,
    source,
    regions: [],
  };
  if (category === 'meters') {
    detection.count = detected ? (index % 9 === 0 ? 2 : 1) : 0;
  }

  const decided = status !== 'pending';
  return {
    detection,
    review: {
      status,
      decidedAt: decided ? decidedAtFor(index, categoryIndex) : null,
      note: '',
      reasonCode,
      // A pending row never snapshotted an assertion — that is what makes it
      // excludable rather than scoreable as a miss.
      modelAsserted: decided ? asserted : null,
      modelConfidence: decided ? confidence : null,
      decidedBy: decided ? pick(INSPECTORS, index + categoryIndex) : null,
    },
  };
}

function buildCorpus(): ReviewedRecord[] {
  const records: ReviewedRecord[] = [];

  for (let index = 0; index < RECORD_COUNT; index += 1) {
    const cells = {} as Record<FindingCategory, Cell>;
    for (const category of CATEGORIES) cells[category] = buildCell(category, index);

    const findings = {
      tanks: cells.tanks.detection as Detection,
      wells: cells.wells.detection as Detection,
      meters: { ...cells.meters.detection, count: cells.meters.detection.count ?? 0 },
      backflowAssemblies: cells.backflowAssemblies.detection as Detection,
    } as AssessmentFindings;

    records.push({
      id: `VR-${String(index + 1).padStart(4, '0')}`,
      findings,
      reviews: {
        tanks: cells.tanks.review,
        wells: cells.wells.review,
        meters: cells.meters.review,
        backflowAssemblies: cells.backflowAssemblies.review,
      },
    });
  }

  return records;
}

/**
 * Every adjudicated finding the application holds — this corpus plus the five
 * completed assessments, so the accuracy card measures the same review history
 * an inspector can open and read.
 */
/** @deprecated Synthetic. Never render a figure derived from this. */
export const SYNTHETIC_REVIEWED_FINDINGS: readonly ReviewedRecord[] = [
  ...COMPLETED_ASSESSMENTS.map((a) => ({
    id: a.propertyId,
    findings: a.findings,
    reviews: a.reviews,
  })),
  ...buildCorpus(),
];

/*
 * Drift guard, development only.
 *
 * The PLAN table above and the emitter below it can fall out of step, and the
 * failure would be silent — a dashboard quietly reporting 91.8% instead of
 * 92.5%. This recomputes and complains. Tree-shaken from a production build,
 * and it warns rather than throws: a stale corpus is a defect worth fixing, not
 * a reason to blank the dashboard in front of a customer.
 */
if (import.meta.env.DEV) {
  const expected: Record<FindingCategory, number> = {
    wells: 0.96,
    tanks: 0.94,
    meters: 0.91,
    backflowAssemblies: 0.89,
  };
  const report = computeAccuracy(SYNTHETIC_REVIEWED_FINDINGS);
  for (const category of CATEGORIES) {
    const actual = report.byCategory[category].rate;
    if (actual === null || Math.abs(actual - expected[category]) > 0.001) {
      console.warn(
        `[cross-connect] Validation corpus drift: ${category} scored ` +
          `${report.byCategory[category].agreed}/${report.byCategory[category].scored} ` +
          `(${actual === null ? 'n/a' : (actual * 100).toFixed(2)}%), expected ` +
          `${(expected[category] * 100).toFixed(2)}%. Check PLAN in data/validationSet.ts.`
      );
    }
  }
}
