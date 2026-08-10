import type {
  ConsumptionProfile,
  ConsumptionSignal,
  HistoryEntry,
  PropertyRecord,
  QueueItem,
  RecentAssessment,
  RiskTier,
} from '../types/platform';
import { emptyBilling } from '../types/platform';

/**
 * Demonstration dataset.
 *
 * Everything here is fabricated for the POC walkthrough — parcel numbers, meter
 * serials, billing history, inspectors and queue entries are illustrative. It
 * is isolated in one module so it is obvious what is staged, and so it can be
 * deleted wholesale when CIS/GIS integration replaces it.
 *
 * The coordinates are genuine and chosen to fall inside the five well
 * registries wired up in `services/wellDataset.ts`, so registry lookups against
 * the demo properties query live government data.
 */

const MONTH_LABELS = [
  'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul',
];

/**
 * Builds 24 months of consumption with a seasonal curve.
 *
 * `summerLift` is the multiplier applied over the winter baseline in irrigation
 * season. A property irrigating from the mains shows roughly 2.5–3x; one
 * irrigating from a private well barely lifts at all, because that demand never
 * crosses the meter. That flat summer is the signal.
 */
function buildConsumption(
  winterBase: number,
  summerLift: number,
  districtSummerMedian: number
): ConsumptionProfile {
  const monthly: number[] = [];
  const labels: string[] = [];

  for (let i = 0; i < 24; i += 1) {
    const monthIndex = i % 12;
    // Index 10/11 = Jun/Jul, 8/9 = Apr/May — the irrigation season.
    const seasonal = monthIndex >= 8 ? summerLift : monthIndex >= 6 ? 1 + (summerLift - 1) * 0.4 : 1;
    const jitter = 0.92 + ((i * 37) % 17) / 100;
    monthly.push(Number((winterBase * seasonal * jitter).toFixed(1)));
    labels.push(`${MONTH_LABELS[monthIndex]} ${i < 12 ? '24' : '25'}`);
  }

  const summerMonths = monthly.filter((_, i) => i % 12 >= 8);
  const winterMonths = monthly.filter((_, i) => i % 12 < 6);
  const summerAverage = summerMonths.reduce((a, b) => a + b, 0) / summerMonths.length;
  const winterAverage = winterMonths.reduce((a, b) => a + b, 0) / winterMonths.length;

  // Well below the district median for comparable lots is the auxiliary-supply tell.
  const signal: ConsumptionSignal =
    summerAverage < districtSummerMedian * 0.62 ? 'possible-auxiliary' : 'normal';

  return {
    monthly,
    labels,
    summerAverage,
    winterAverage,
    districtSummerMedian,
    signal,
  };
}

export const DEMO_PROPERTIES: PropertyRecord[] = [
  {
    id: 'p-1042',
    address: '1420 Riverside Drive, Fresno, CA 93706',
    parcelNumber: 'APN 478-221-014',
    latitude: 36.7378,
    longitude: -119.7871,
    waterDistrict: 'Fresno Irrigation District',
    serviceAccount: 'ACCT-88240-3',
    propertyType: 'Single-family residential',
    yearBuilt: 1968,
    lotSizeAcres: 0.24,
    // Risk tiers below are the values the engine actually computes from each
    // property's stored assessment (see data/demoAssessments.ts). They were
    // hand-written before and disagreed with the app — the dashboard called
    // this parcel one thing and opening it showed another.
    assessmentStatus: 'Assessed',
    lastInspection: '2019-04-11',
    riskTier: 'LOW',
    wellProviderKey: 'ca_oswcr',
    saved: true,
    imagery: { satellite: true, streetView: true, driveBy: 2 },
    cis: {
      meterCount: 1,
      meterSerials: ['MTR-4471822'],
      backflowAssembly: {
        present: false,
        type: null,
        installedOn: null,
        lastTested: null,
        testDueOn: null,
      },
      wellPermitOnFile: false,
      irrigationPermitOnFile: false,
      poolPermitOnFile: false,
      lastSurveyReturned: '2023-05-02',
    },
    consumption: buildConsumption(4.2, 2.6, 11.5),
    // Billing figures below are as the utility bills them: totalMonthly is the
    // service charge plus the fee lines, and totalAnnual is that twelve times
    // over. Nothing in the app derives these — they are demo stand-ins for what
    // the billing/CIS extract will supply.
    customer: {
      customerName: 'M. Delgado',
      accountNumber: 'ACCT-88240-3',
      customerClass: 'Residential',
      meterSize: '5/8"',
      serviceStatus: 'Active',
      connectionType: 'Domestic',
      serviceStartDate: '2011-03-15',
    },
    billing: {
      monthlyServiceCharge: 28.4,
      additionalFees: [{ feeType: 'Storm Water Fee', amount: 6.25 }],
      totalMonthly: 34.65,
      totalAnnual: 415.8,
      lastBillDate: '2026-07-05',
      billingPeriod: '2025',
    },
  },
  {
    id: 'p-1088',
    address: '2287 Almond Grove Road, Modesto, CA 95358',
    parcelNumber: 'APN 032-114-887',
    latitude: 37.6391,
    longitude: -120.9969,
    waterDistrict: 'Modesto Irrigation District',
    serviceAccount: 'ACCT-77105-1',
    propertyType: 'Rural residential / small holding',
    yearBuilt: 1954,
    lotSizeAcres: 2.1,
    assessmentStatus: 'In review',
    lastInspection: '2021-09-02',
    riskTier: 'CRITICAL',
    wellProviderKey: 'ca_oswcr',
    saved: true,
    imagery: { satellite: true, streetView: true, driveBy: 3 },
    cis: {
      meterCount: 1,
      meterSerials: ['MTR-2210945'],
      backflowAssembly: {
        present: false,
        type: null,
        installedOn: null,
        lastTested: null,
        testDueOn: null,
      },
      wellPermitOnFile: true,
      irrigationPermitOnFile: false,
      poolPermitOnFile: false,
      lastSurveyReturned: null,
    },
    // Large lot, almost no summer lift — the classic private-well signature.
    consumption: buildConsumption(3.8, 1.15, 14.2),
    customer: {
      customerName: 'K. & J. Whitfield',
      accountNumber: 'ACCT-77105-1',
      customerClass: 'Residential',
      meterSize: '1"',
      serviceStatus: 'Active',
      connectionType: 'Domestic',
      serviceStartDate: '1998-06-01',
    },
    billing: {
      monthlyServiceCharge: 42.75,
      additionalFees: [{ feeType: 'Rural Service Surcharge', amount: 9.5 }],
      totalMonthly: 52.25,
      totalAnnual: 627.0,
      lastBillDate: '2026-07-05',
      billingPeriod: '2025',
    },
  },
  {
    id: 'p-2311',
    address: '88 Lakeshore Way, Oshawa, ON L1H 8L7',
    parcelNumber: 'ROLL 1813-020-011-24500',
    latitude: 43.8971,
    longitude: -78.8658,
    waterDistrict: 'Region of Durham — Water Supply',
    serviceAccount: 'ACCT-41002-9',
    /*
     * The one multi-residential parcel in the demo set. The client confirmed
     * the programme covers "residential and multi-residential"; without an
     * example the scope filter has nothing to demonstrate and the distinction
     * reads as theoretical.
     */
    propertyType: 'Multi-unit residential (triplex)',
    yearBuilt: 1991,
    lotSizeAcres: 0.18,
    assessmentStatus: 'Assessed',
    lastInspection: '2024-06-18',
    riskTier: 'LOW',
    wellProviderKey: 'on_wwis',
    saved: false,
    imagery: { satellite: true, streetView: true, driveBy: 1 },
    cis: {
      meterCount: 1,
      meterSerials: ['MTR-9930211'],
      backflowAssembly: {
        present: true,
        type: 'DCVA',
        installedOn: '2019-07-14',
        lastTested: '2026-03-11',
        testDueOn: '2027-03-11',
      },
      wellPermitOnFile: false,
      irrigationPermitOnFile: false,
      poolPermitOnFile: true,
      lastSurveyReturned: '2024-06-01',
    },
    consumption: buildConsumption(5.1, 2.4, 10.8),
    customer: {
      customerName: 'A. Nakamura',
      accountNumber: 'ACCT-41002-9',
      customerClass: 'Residential',
      meterSize: '1"',
      serviceStatus: 'Active',
      connectionType: 'Domestic',
      serviceStartDate: '2014-09-22',
    },
    billing: {
      monthlyServiceCharge: 36.1,
      additionalFees: [
        { feeType: 'Backflow Test Fee', amount: 12.5 },
        { feeType: 'Pool Season Fee', amount: 4.0 },
      ],
      totalMonthly: 52.6,
      totalAnnual: 631.2,
      lastBillDate: '2026-07-08',
      billingPeriod: '2025',
    },
  },
  {
    id: 'p-3120',
    address: '4501 Palm Hollow Court, Wellington, FL 33414',
    parcelNumber: 'PCN 73-41-44-06-01-000-0120',
    latitude: 26.6618,
    longitude: -80.2684,
    waterDistrict: 'Palm Beach County Water Utilities',
    serviceAccount: 'ACCT-60817-4',
    propertyType: 'Single-family with irrigation',
    yearBuilt: 2003,
    lotSizeAcres: 0.62,
    assessmentStatus: 'Escalated',
    lastInspection: '2023-11-27',
    riskTier: 'MEDIUM',
    wellProviderKey: 'fl_sfwmd',
    saved: true,
    imagery: { satellite: true, streetView: true, driveBy: 4 },
    cis: {
      meterCount: 2,
      meterSerials: ['MTR-5510338', 'MTR-5510339 (irrigation)'],
      backflowAssembly: {
        present: true,
        type: 'DCVA',
        installedOn: '2016-04-02',
        // Overdue: drives the compliance exception in the risk model.
        lastTested: '2024-09-30',
        testDueOn: '2025-09-30',
      },
      wellPermitOnFile: false,
      irrigationPermitOnFile: true,
      poolPermitOnFile: true,
      lastSurveyReturned: '2022-01-19',
    },
    consumption: buildConsumption(6.4, 2.9, 12.0),
    customer: {
      customerName: 'Palm Hollow Trust',
      accountNumber: 'ACCT-60817-4',
      customerClass: 'Residential',
      meterSize: '1 1/2"',
      serviceStatus: 'Active',
      connectionType: 'Domestic + Irrigation',
      serviceStartDate: '2003-11-04',
    },
    billing: {
      monthlyServiceCharge: 58.9,
      additionalFees: [
        { feeType: 'Irrigation Service Fee', amount: 18.75 },
        { feeType: 'Backflow Test Fee', amount: 12.5 },
      ],
      totalMonthly: 90.15,
      totalAnnual: 1081.8,
      lastBillDate: '2026-07-02',
      billingPeriod: '2025',
    },
  },
  {
    id: 'p-4077',
    address: '312 Maple Ridge Road, Saratoga Springs, NY 12866',
    parcelNumber: 'SBL 165.-1-42.112',
    latitude: 43.0831,
    longitude: -73.7846,
    waterDistrict: 'Saratoga Springs Water Department',
    serviceAccount: 'ACCT-20554-7',
    propertyType: 'Single-family residential',
    yearBuilt: 1977,
    lotSizeAcres: 0.41,
    assessmentStatus: 'Not assessed',
    lastInspection: null,
    riskTier: null,
    wellProviderKey: 'ny_dec',
    saved: false,
    imagery: { satellite: true, streetView: false, driveBy: 0 },
    cis: {
      meterCount: 1,
      meterSerials: ['MTR-7742001'],
      backflowAssembly: {
        present: false,
        type: null,
        installedOn: null,
        lastTested: null,
        testDueOn: null,
      },
      wellPermitOnFile: false,
      irrigationPermitOnFile: false,
      poolPermitOnFile: false,
      lastSurveyReturned: null,
    },
    consumption: buildConsumption(4.6, 2.2, 9.4),
    // Deliberately unbilled in the demo set: this account exists in the CIS but
    // was not in the billing extract, which is the case every screen has to
    // render as "not supplied" rather than as $0.00.
    customer: {
      customerName: 'D. Corrigan',
      accountNumber: 'ACCT-20554-7',
      customerClass: 'Residential',
      meterSize: '5/8"',
      serviceStatus: 'Active',
      connectionType: 'Domestic',
      serviceStartDate: null,
    },
    billing: emptyBilling(),
  },
  {
    id: 'p-5150',
    address: '7740 Okanagan Bench Road, Kelowna, BC V1P 1E4',
    parcelNumber: 'PID 018-442-901',
    latitude: 49.888,
    longitude: -119.496,
    waterDistrict: 'City of Kelowna Water Utility',
    serviceAccount: 'ACCT-33917-2',
    propertyType: 'Agricultural residential',
    yearBuilt: 1986,
    lotSizeAcres: 4.8,
    assessmentStatus: 'In review',
    lastInspection: '2022-05-30',
    riskTier: 'CRITICAL',
    wellProviderKey: 'bc_gwells',
    saved: false,
    imagery: { satellite: true, streetView: true, driveBy: 2 },
    cis: {
      meterCount: 2,
      meterSerials: ['MTR-1180677', 'MTR-1180678 (irrigation)'],
      backflowAssembly: {
        present: false,
        type: null,
        installedOn: null,
        lastTested: null,
        testDueOn: null,
      },
      wellPermitOnFile: false,
      irrigationPermitOnFile: true,
      poolPermitOnFile: false,
      lastSurveyReturned: null,
    },
    consumption: buildConsumption(5.5, 1.2, 16.8),
    customer: {
      customerName: 'Okanagan Bench Orchards',
      accountNumber: 'ACCT-33917-2',
      customerClass: 'Agricultural',
      meterSize: '2"',
      serviceStatus: 'Active',
      connectionType: 'Domestic + Irrigation',
      serviceStartDate: '1986-04-18',
    },
    billing: {
      monthlyServiceCharge: 74.6,
      additionalFees: [
        { feeType: 'Irrigation Service Fee', amount: 22.4 },
        { feeType: 'Fire Line Charge', amount: 15.0 },
      ],
      totalMonthly: 112.0,
      totalAnnual: 1344.0,
      lastBillDate: '2026-07-03',
      billingPeriod: '2025',
    },
  },
];

export const RECENT_PROPERTY_IDS = ['p-1088', 'p-3120', 'p-2311'];

/**
 * The inspector's work queue — the landing surface.
 *
 * A cross-connection programme does not work one property at a time by hand: a
 * batch runs across the service area and produces a prioritised worklist. This
 * is that worklist.
 */
export const WORK_QUEUE: QueueItem[] = [
  {
    id: 'q-501',
    propertyId: 'p-3120',
    trigger: 'Assembly test overdue · irrigation service on file',
    priority: 'MEDIUM',
    assignedTo: 'R. Alvarez',
    queuedOn: '2026-07-21',
    ageDays: 7,
    dueOn: '2026-08-04',
    state: 'Awaiting review',
  },
  {
    id: 'q-502',
    propertyId: 'p-1088',
    trigger: 'Well permit on file · flat summer consumption',
    priority: 'CRITICAL',
    assignedTo: 'R. Alvarez',
    queuedOn: '2026-07-23',
    ageDays: 5,
    dueOn: '2026-08-06',
    state: 'Awaiting review',
  },
  {
    id: 'q-503',
    propertyId: 'p-5150',
    trigger: 'Irrigation service · no assembly on file',
    priority: 'CRITICAL',
    assignedTo: 'M. Whitfield',
    queuedOn: '2026-07-24',
    ageDays: 4,
    dueOn: '2026-08-07',
    state: 'In progress',
  },
  {
    id: 'q-504',
    propertyId: 'p-2311',
    trigger: 'Pool permit on file · re-assessment cycle due',
    priority: 'LOW',
    assignedTo: 'S. Bhattacharya',
    queuedOn: '2026-07-25',
    ageDays: 3,
    dueOn: '2026-08-12',
    state: 'Field visit scheduled',
  },
  {
    id: 'q-505',
    propertyId: 'p-4077',
    trigger: 'No survey on file · never assessed',
    priority: 'MEDIUM',
    assignedTo: 'R. Alvarez',
    queuedOn: '2026-07-26',
    ageDays: 2,
    dueOn: '2026-08-14',
    state: 'Awaiting review',
  },
  {
    id: 'q-506',
    propertyId: 'p-1042',
    trigger: 'Re-assessment cycle due (last surveyed 2019)',
    priority: 'LOW',
    assignedTo: 'R. Alvarez',
    queuedOn: '2026-07-27',
    ageDays: 1,
    dueOn: '2026-08-24',
    state: 'Awaiting review',
  },
];

export const RECENT_ASSESSMENTS: RecentAssessment[] = [
  {
    id: 'a-9912',
    propertyId: 'p-3120',
    address: '4501 Palm Hollow Court',
    city: 'Wellington, FL',
    inspector: 'D. Okafor',
    status: 'Escalated',
    risk: 'MEDIUM',
    completedAt: '2026-07-27',
  },
  {
    id: 'a-9908',
    propertyId: 'p-1088',
    address: '2287 Almond Grove Road',
    city: 'Modesto, CA',
    inspector: 'R. Alvarez',
    status: 'In review',
    risk: 'CRITICAL',
    completedAt: '2026-07-27',
  },
  {
    id: 'a-9903',
    propertyId: 'p-5150',
    address: '7740 Okanagan Bench Road',
    city: 'Kelowna, BC',
    inspector: 'M. Whitfield',
    status: 'In review',
    risk: 'CRITICAL',
    completedAt: '2026-07-26',
  },
  {
    id: 'a-9897',
    propertyId: 'p-2311',
    address: '88 Lakeshore Way',
    city: 'Oshawa, ON',
    inspector: 'S. Bhattacharya',
    status: 'Assessed',
    risk: 'LOW',
    completedAt: '2026-07-26',
  },
  {
    id: 'a-9884',
    propertyId: 'p-1042',
    address: '1420 Riverside Drive',
    city: 'Fresno, CA',
    inspector: 'R. Alvarez',
    status: 'Assessed',
    risk: 'LOW',
    completedAt: '2026-07-25',
  },
];

export const PROPERTY_HISTORY: Record<string, HistoryEntry[]> = {
  'p-1088': [
    {
      id: 'h-3',
      date: '2021-09-02',
      status: 'Field survey completed',
      inspector: 'R. Alvarez',
      risk: 'HIGH',
      aiConfidence: 0.81,
      note: 'Tank confirmed at rear of parcel. No assembly on the domestic service.',
    },
    {
      id: 'h-2',
      date: '2018-03-14',
      status: 'Desktop review',
      inspector: 'K. Nolan',
      risk: 'MEDIUM',
      aiConfidence: 0.64,
      note: 'Well permit located in county records; not verified on site.',
    },
    {
      id: 'h-1',
      date: '2014-08-21',
      status: 'Initial survey',
      inspector: 'K. Nolan',
      risk: 'LOW',
      aiConfidence: 0.52,
      note: 'Single service, no auxiliary supply recorded at the time.',
    },
  ],
  'p-3120': [
    {
      id: 'h-3',
      date: '2023-11-27',
      status: 'Escalated to specialist',
      inspector: 'D. Okafor',
      risk: 'CRITICAL',
      aiConfidence: 0.92,
      note: 'Irrigation loop tied to the domestic line. Containment assembly ordered.',
    },
    {
      id: 'h-2',
      date: '2022-02-09',
      status: 'Field survey completed',
      inspector: 'D. Okafor',
      risk: 'HIGH',
      aiConfidence: 0.77,
      note: 'Irrigation controller present; assembly not located during the visit.',
    },
    {
      id: 'h-1',
      date: '2019-06-05',
      status: 'Initial survey',
      inspector: 'L. Fontaine',
      risk: 'MEDIUM',
      aiConfidence: 0.58,
      note: 'New-build irrigation permit on file. Flagged for follow-up.',
    },
  ],
};

export const GENERIC_HISTORY: HistoryEntry[] = [
  {
    id: 'g-2',
    date: '2024-06-18',
    status: 'Desktop review',
    inspector: 'S. Bhattacharya',
    risk: 'MEDIUM',
    aiConfidence: 0.71,
    note: 'Aerial review only. Recommended for imagery-based re-assessment.',
  },
  {
    id: 'g-1',
    date: '2020-10-02',
    status: 'Initial survey',
    inspector: 'K. Nolan',
    risk: 'LOW',
    aiConfidence: 0.55,
    note: 'No auxiliary supply recorded. Standard re-assessment cycle applied.',
  },
];

// ---------------------------------------------------------------------------
// Dashboard telemetry
// ---------------------------------------------------------------------------

export const DASHBOARD_STATS = {
  totalAssessments: 1248,
  totalDelta: '+8.4%',
  pendingReviews: 37,
  pendingDelta: '12 due this week',
  highRiskProperties: 92,
  highRiskDelta: '+6 since last month',
  assessmentsThisMonth: 164,
  monthDelta: '+26% vs. June',
  /** Compliance exposure — the number a CCC manager reports upward. */
  testsOverdue: 214,
  testsOverdueDelta: '38 past 90 days',
  reassessmentsDue: 486,
  avgReviewMinutes: 6.4,
  inspectorsActive: 11,
  surveysOutstanding: 1902,
  /**
   * Customer/billing telemetry from the utility's billing extract. The class
   * counts sum to `activeCustomers` minus the small institutional/agricultural
   * tail, which is not broken out on the dashboard.
   */
  activeCustomers: 18470,
  activeCustomersDelta: '+142 this quarter',
  customersResidential: 16108,
  customersCommercial: 1884,
  customersIndustrial: 214,
  avgMonthlyBilling: 61.38,
  avgMonthlyBillingDelta: '+2.1% vs. last year',

  /*
   * Risk-rule telemetry. The three detection counts are how often each
   * deterministic rule fired across the assessed portfolio, so they sum to
   * MORE than `highRiskDetermined` — a property can trip two or three rules
   * at once and is still one property.
   */
  privateWellsFound: 287,
  privateWellsDelta: '23% of assessed',
  multipleMeterDetections: 164,
  multipleMetersDelta: '13% of assessed',
  tankDetections: 402,
  tankDetectionsDelta: '32% of assessed',
  highRiskDetermined: 631,
  highRiskDeterminedDelta: '51% of assessed',

  /*
   * Territory coverage. The programme's scope is residential and
   * multi-residential only — the client assesses non-residential separately
   * because it carries different hazards — so this is deliberately smaller
   * than `activeCustomers`, which counts every connection including the
   * commercial and industrial ones.
   */
  residentialProperties: 17204,
  residentialPropertiesDelta: '16,108 single · 1,096 multi',
  codeRed: 42,
  codeRedDelta: 'dispatch within 10 days',
  needsReview: 218,
  needsReviewDelta: 'awaiting inspector determination',
};


/**
 * Assessments completed by customer class. Shares are of assessments, not of
 * the customer base — the programme is residential-first by design, so the
 * residential share here runs ahead of its share of connections.
 */
export const CLASS_DISTRIBUTION = [
  { label: 'Residential', count: 1046, share: 0.84 },
  { label: 'Commercial', count: 142, share: 0.11 },
  { label: 'Agricultural', count: 38, share: 0.03 },
  { label: 'Industrial', count: 22, share: 0.02 },
];

export const THROUGHPUT_TREND = [62, 71, 68, 84, 79, 95, 102, 97, 118, 124, 131, 164];

export const RISK_DISTRIBUTION: { tier: RiskTier; count: number }[] = [
  { tier: 'LOW', count: 684 },
  { tier: 'MEDIUM', count: 341 },
  { tier: 'HIGH', count: 131 },
  { tier: 'CRITICAL', count: 42 },
];

export const DETECTION_BREAKDOWN = [
  { label: 'Auxiliary supply indicated', count: 287, share: 0.23 },
  { label: 'Storage tanks', count: 402, share: 0.32 },
  { label: 'Unrecorded connections', count: 118, share: 0.09 },
  { label: 'Assembly test overdue', count: 214, share: 0.17 },
];

export const REGISTRY_STATUS = [
  { key: 'ca_oswcr', short: 'CA DWR OSWCR', region: 'California', online: true },
  { key: 'fl_sfwmd', short: 'SFWMD DBHYDRO', region: 'South Florida', online: true },
  { key: 'ny_dec', short: 'NYS DEC', region: 'New York', online: true },
  { key: 'bc_gwells', short: 'BC GWELLS', region: 'British Columbia', online: true },
  { key: 'on_wwis', short: 'Ontario WWIS', region: 'Ontario', online: true },
];

export const CURRENT_INSPECTOR = {
  name: 'R. Alvarez',
  role: 'Certified Cross-Connection Control Specialist',
  badge: 'CCS-4471',
};
