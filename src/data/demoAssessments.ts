import type {
  AssessmentFindings,
  CategoryReview,
  FindingCategory,
  WellDatasetMatch,
  IntegrationHandoff,
} from '../types/assessment';
import type { WellAccuracyClass } from '../types/wellDetermination';
import type { WellContainmentSummary } from '../services/wellFusion';

/**
 * Completed assessments behind the "Recent Assessments" table.
 *
 * WHY THIS EXISTS: the dashboard used to advertise finished, inspector-signed,
 * escalated determinations that opened to an empty Property Overview. A list of
 * completed work whose rows cannot be opened is worse than no list at all — it
 * makes every other figure on the screen suspect.
 *
 * These are fabricated records, like everything else in `demoData.ts`. What
 * they are NOT is a fabricated *result*: once loaded they run through the same
 * risk engine, reconciliation and narrative as a live run, so the assessment
 * you open is computed from this data rather than pre-written.
 *
 * Imagery is deliberately absent. A real system stores findings, not base64
 * blobs in the browser, so the Image Evidence tab reports the imagery as
 * archived instead of inventing photographs.
 */

export interface StoredAssessment {
  propertyId: string;
  analysedAt: string;
  /** How many images the original run was based on — for the audit trail. */
  archivedImageCount: number;
  findings: AssessmentFindings;
  reviews: Record<FindingCategory, CategoryReview>;
  wellMatch: WellDatasetMatch | null;
  /**
   * On-parcel determinations, when the stored run performed them.
   *
   * Optional because these fixtures predate containment. Absent reads as
   * "never determined", which is the truth about them — inventing an on-parcel
   * verdict for a fabricated coordinate is exactly the fabrication this whole
   * change exists to remove.
   */
  containment?: WellContainmentSummary | null;
  /**
   * Where this determination was transmitted, when it was.
   *
   * Optional so the seeded fixtures stay valid untouched — they predate the
   * outbound connector and were never sent anywhere.
   */
  handoffs?: IntegrationHandoff[];
}

/**
 * The findings shape as these fixtures are written — without the per-source
 * attribution fields.
 *
 * These records predate the split into a street-level and an aerial pass. They
 * are hydrated by `hydrate()` below rather than being rewritten by hand,
 * because the source of each category is not a per-record judgement: meters and
 * backflow assemblies are always what the street pass answers, tanks and wells
 * always what the aerial pass answers. Encoding that once is both less to get
 * wrong and a clearer statement of the rule.
 */
type BareDetection = { detected: boolean; confidence: number; notes: string };
interface BareFindings {
  tanks: BareDetection;
  wells: BareDetection;
  meters: BareDetection & { count: number };
  backflowAssemblies: BareDetection;
}

/**
 * Adds the attribution fields to a fixture.
 *
 * `analysed: true` throughout — every stored assessment is a completed run, so
 * both passes did happen. `regions: []` because the original runs pre-date
 * bounding boxes and the imagery itself was never stored; inventing regions
 * for photographs that no longer exist is exactly the fabrication the overlay
 * was removed for in the first place.
 */
function hydrate(f: BareFindings): AssessmentFindings {
  const aerial = <T extends BareDetection>(d: T) =>
    ({ ...d, analysed: true, source: 'satellite' as const, regions: [] });
  const street = <T extends BareDetection>(d: T) =>
    ({ ...d, analysed: true, source: 'street_view' as const, regions: [] });

  return {
    tanks: aerial(f.tanks),
    wells: aerial(f.wells),
    meters: street(f.meters),
    backflowAssemblies: street(f.backflowAssemblies),
  };
}

/** Builds a decided review with the audit fields a filed determination carries. */
function decided(
  status: CategoryReview['status'],
  decidedAt: string,
  decidedBy: string,
  modelAsserted: boolean,
  modelConfidence: number,
  note = '',
  reasonCode: string | null = null
): CategoryReview {
  return { status, decidedAt, decidedBy, note, reasonCode, modelAsserted, modelConfidence };
}

/**
 * A stored registry result, as the original lookup returned it.
 *
 * `status: 'unknown'` and the accuracy class are stated per record rather than
 * defaulted, because both are now load-bearing. These fixtures predate the
 * fields, and inventing a status for them would put a well condition on a
 * filed determination that no registry ever reported.
 */
function storedMatch(
  source: string,
  accuracyClass: WellAccuracyClass,
  records: { id: string; county?: string; distanceMeters: number }[],
  caveat: string
): WellDatasetMatch {
  return {
    source,
    matched: records.length > 0,
    recordCount: records.length,
    // These fixtures were all well under the provider cap when they ran.
    truncated: false,
    records: records.map((r) => ({ ...r, status: 'unknown' as const, accuracyClass })),
    caveat,
  };
}

export const COMPLETED_ASSESSMENTS: StoredAssessment[] = [
  // ---- 4501 Palm Hollow Court, Wellington FL — Escalated / CRITICAL --------
  {
    propertyId: 'p-3120',
    analysedAt: '2026-07-27T14:12:00.000Z',
    archivedImageCount: 4,
    findings: hydrate({
      tanks: { detected: false, confidence: 0.12, notes: 'No above-ground storage vessel visible.' },
      wells: { detected: false, confidence: 0.18, notes: 'No well head or pump house identified.' },
      meters: {
        detected: true,
        confidence: 0.88,
        notes: 'Two meter boxes at the kerb, consistent with a dedicated irrigation service.',
        count: 2,
      },
      backflowAssemblies: {
        detected: true,
        confidence: 0.74,
        notes: 'Above-ground assembly visible adjacent to the irrigation controller.',
      },
    }),
    reviews: {
      tanks: decided('rejected', '2026-07-27T15:02:00.000Z', 'D. Okafor', false, 0.12, '', 'not-present'),
      wells: decided('rejected', '2026-07-27T15:03:00.000Z', 'D. Okafor', false, 0.18, '', 'not-present'),
      meters: decided(
        'confirmed',
        '2026-07-27T15:05:00.000Z',
        'D. Okafor',
        true,
        0.88,
        'Second service confirmed against the billing record — irrigation meter MTR-5510339.'
      ),
      backflowAssemblies: decided(
        'needs_field_visit',
        '2026-07-27T15:09:00.000Z',
        'D. Okafor',
        true,
        0.74,
        'Assembly is on file but its annual test lapsed in Sept 2025. Verify class and re-test on site.',
        'verify-assembly'
      ),
    },
    wellMatch: storedMatch(
      'South Florida WMD — DBHYDRO Wells & Boreholes',
      'section_scale',
      [
        { id: 'PB-1147', county: 'Palm Beach', distanceMeters: 412 },
        { id: 'PB-1152', county: 'Palm Beach', distanceMeters: 738 },
      ],
      'Only covers the South Florida Water Management District (roughly Miami-Dade/Broward/Palm Beach and nearby counties). A "no records" result for a Tampa Bay/Pinellas or North/Central Florida address means this district has no data there, not that no well exists.'
    ),
  },

  // ---- 2287 Almond Grove Road, Modesto CA — In review / HIGH --------------
  {
    propertyId: 'p-1088',
    analysedAt: '2026-07-27T09:40:00.000Z',
    archivedImageCount: 3,
    findings: hydrate({
      tanks: {
        detected: true,
        confidence: 0.79,
        notes: 'Cylindrical above-ground tank at the rear of the parcel, adjacent to the outbuilding.',
      },
      wells: {
        detected: true,
        confidence: 0.51,
        notes: 'Possible well casing near the treeline; partially obscured by vegetation.',
      },
      meters: { detected: true, confidence: 0.68, notes: 'Single meter box at the property line.', count: 1 },
      backflowAssemblies: {
        detected: false,
        confidence: 0.15,
        notes: 'No assembly visible on the domestic service.',
      },
    }),
    reviews: {
      tanks: decided(
        'confirmed',
        '2026-07-27T10:14:00.000Z',
        'R. Alvarez',
        true,
        0.79,
        'Matches the tank recorded during the 2021 field survey.'
      ),
      wells: decided(
        'needs_field_visit',
        '2026-07-27T10:18:00.000Z',
        'R. Alvarez',
        true,
        0.51,
        'Well permit is on file and summer consumption is flat. Confirm the casing location on site.',
        'suspected-auxiliary'
      ),
      meters: decided('confirmed', '2026-07-27T10:20:00.000Z', 'R. Alvarez', true, 0.68),
      backflowAssemblies: {
        status: 'pending',
        decidedAt: null,
        decidedBy: null,
        note: '',
        reasonCode: null,
        modelAsserted: null,
        modelConfidence: null,
      },
    },
    wellMatch: storedMatch(
      'California DWR — Well Completion Reports (OSWCR)',
      'section_scale',
      [
        { id: '4332', county: 'Stanislaus', distanceMeters: 935 },
        { id: '4333', county: 'Stanislaus', distanceMeters: 935 },
        { id: '6473', county: 'Stanislaus', distanceMeters: 935 },
      ],
      'CA OSWCR records are spatially approximate (often centered on a 1-mile PLSS section), so a match indicates a reported well nearby, not confirmation on this exact parcel.'
    ),
  },

  // ---- 7740 Okanagan Bench Road, Kelowna BC — In review / HIGH -----------
  {
    propertyId: 'p-5150',
    analysedAt: '2026-07-26T11:05:00.000Z',
    archivedImageCount: 2,
    findings: hydrate({
      tanks: { detected: true, confidence: 0.83, notes: 'Large storage tank beside the equipment shed.' },
      wells: { detected: false, confidence: 0.22, notes: 'No well head visible from the supplied angles.' },
      meters: {
        detected: true,
        confidence: 0.76,
        notes: 'Two meter pits, consistent with a separate agricultural service.',
        count: 2,
      },
      backflowAssemblies: { detected: false, confidence: 0.09, notes: 'None identified.' },
    }),
    reviews: {
      tanks: decided('confirmed', '2026-07-26T11:44:00.000Z', 'M. Whitfield', true, 0.83),
      wells: decided('rejected', '2026-07-26T11:46:00.000Z', 'M. Whitfield', false, 0.22, '', 'obstructed'),
      meters: decided('confirmed', '2026-07-26T11:48:00.000Z', 'M. Whitfield', true, 0.76,
        'Irrigation service confirmed on the account.'),
      backflowAssemblies: decided(
        'needs_field_visit',
        '2026-07-26T11:52:00.000Z',
        'M. Whitfield',
        false,
        0.09,
        'Irrigation service with no assembly on file. Site survey required before the next billing cycle.',
        'imagery-inconclusive'
      ),
    },
    wellMatch: storedMatch(
      'British Columbia — GWELLS Groundwater Wells Registry',
      'driller_report',
      [{ id: '88421', distanceMeters: 268 }],
      'Covers British Columbia only — other Canadian provinces/territories maintain separate well registries with no unified national query API.'
    ),
  },

  // ---- 88 Lakeshore Way, Oshawa ON — Assessed / MEDIUM -------------------
  {
    propertyId: 'p-2311',
    analysedAt: '2026-07-26T08:20:00.000Z',
    archivedImageCount: 1,
    findings: hydrate({
      tanks: { detected: false, confidence: 0.07, notes: '' },
      wells: { detected: false, confidence: 0.05, notes: '' },
      meters: { detected: true, confidence: 0.81, notes: 'Single meter box at the kerb.', count: 1 },
      backflowAssemblies: {
        detected: true,
        confidence: 0.66,
        notes: 'Assembly visible on the service riser.',
      },
    }),
    reviews: {
      tanks: decided('rejected', '2026-07-26T08:51:00.000Z', 'S. Bhattacharya', false, 0.07, '', 'not-present'),
      wells: decided('rejected', '2026-07-26T08:52:00.000Z', 'S. Bhattacharya', false, 0.05, '', 'not-present'),
      meters: decided('confirmed', '2026-07-26T08:53:00.000Z', 'S. Bhattacharya', true, 0.81),
      backflowAssemblies: decided(
        'confirmed',
        '2026-07-26T08:56:00.000Z',
        'S. Bhattacharya',
        true,
        0.66,
        'DCVA on file, tested March 2026. Pool permit noted — assembly is appropriate for the hazard.'
      ),
    },
    wellMatch: storedMatch(
      'Ontario — Water Well Information System (WWIS)',
      'driller_report',
      [],
      'WWIS records are self-reported by well contractors and located to the accuracy the driller recorded — treat a match as "a well was reported nearby", not a surveyed parcel location.'
    ),
  },

  // ---- 1420 Riverside Drive, Fresno CA — Assessed / LOW ------------------
  {
    propertyId: 'p-1042',
    analysedAt: '2026-07-25T13:30:00.000Z',
    archivedImageCount: 2,
    findings: hydrate({
      tanks: { detected: false, confidence: 0.04, notes: '' },
      wells: { detected: false, confidence: 0.06, notes: '' },
      meters: { detected: true, confidence: 0.85, notes: 'Single meter box, clearly visible.', count: 1 },
      backflowAssemblies: { detected: false, confidence: 0.11, notes: 'None visible; none on file.' },
    }),
    reviews: {
      tanks: decided('rejected', '2026-07-25T13:58:00.000Z', 'R. Alvarez', false, 0.04, '', 'not-present'),
      wells: decided('rejected', '2026-07-25T13:59:00.000Z', 'R. Alvarez', false, 0.06, '', 'not-present'),
      meters: decided('confirmed', '2026-07-25T14:00:00.000Z', 'R. Alvarez', true, 0.85),
      backflowAssemblies: decided(
        'rejected',
        '2026-07-25T14:02:00.000Z',
        'R. Alvarez',
        false,
        0.11,
        'No hazard indicated, so no assembly required at this time.',
        'not-present'
      ),
    },
    wellMatch: storedMatch(
      'California DWR — Well Completion Reports (OSWCR)',
      'section_scale',
      [],
      'CA OSWCR records are spatially approximate (often centered on a 1-mile PLSS section), so a match indicates a reported well nearby, not confirmation on this exact parcel.'
    ),
  },
];

export function storedAssessmentFor(propertyId: string): StoredAssessment | null {
  return COMPLETED_ASSESSMENTS.find((a) => a.propertyId === propertyId) ?? null;
}
