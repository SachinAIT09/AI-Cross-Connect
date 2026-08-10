import type { RiskDisposition } from '../utils/risk';
/**
 * Platform-level types: the enterprise wrapper around the existing assessment
 * domain in `types/assessment.ts`.
 */

/**
 * Where the user is in the end-to-end workflow.
 *
 * `queue`, `dashboard` and `datasources` are workspace destinations rather than
 * steps on the assessment spine, so they render without the WorkflowStepper.
 *
 * There is deliberately no `search` stage: finding one property is a lookup,
 * not a phase of work, so it lives in a global search overlay instead.
 */
export type WorkflowStage =
  | 'queue'
  | 'dashboard'
  | 'datasources'
  | 'overview'
  | 'processing'
  | 'assessment'
  | 'report';

/**
 * User-facing name for each stage.
 *
 * These MUST match the sidebar labels in `layout/Sidebar.tsx`. The stage *ids*
 * are historical — `queue` is the Assessment Queue and `dashboard` is the
 * programme Dashboard. Keeping the ids while aligning the labels here means the
 * topbar badge and breadcrumbs agree with the nav, which they previously did
 * not.
 */
export const STAGE_TITLES: Record<WorkflowStage, string> = {
  queue: 'Assessment Queue',
  dashboard: 'Dashboard',
  datasources: 'Data Sources',
  overview: 'Property Overview',
  processing: 'AI Assessment',
  assessment: 'Assessment Review',
  report: 'Determination',
};

/** Stages that render outside the assessment stepper. */
export const WORKSPACE_STAGES: WorkflowStage[] = ['queue', 'dashboard', 'datasources'];

export type RiskTier = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export const RISK_TIER_CLASS: Record<RiskTier, string> = {
  LOW: 'risk-low',
  MEDIUM: 'risk-mod',
  HIGH: 'risk-high',
  CRITICAL: 'risk-crit',
};

export type AssessmentStatus = 'Not assessed' | 'In review' | 'Assessed' | 'Escalated';

/**
 * What the utility's own systems already know about this service connection.
 *
 * This is the authoritative record. Meters and backflow assemblies are utility
 * assets — permitted, inventoried and (for assemblies) annually tested under
 * the cross-connection ordinance. The vision model does not get to *establish*
 * these facts; it gets to disagree with them, and a disagreement is itself a
 * finding worth investigating.
 */
export interface CisRecord {
  /** Metered services on this account, per the billing system. */
  meterCount: number;
  meterSerials: string[];
  backflowAssembly: {
    present: boolean;
    /** RPZ, DCVA, PVB, AVB — the assembly class on file. */
    type: string | null;
    installedOn: string | null;
    lastTested: string | null;
    testDueOn: string | null;
  };
  wellPermitOnFile: boolean;
  irrigationPermitOnFile: boolean;
  poolPermitOnFile: boolean;
  /** Most recent customer cross-connection survey response, if any. */
  lastSurveyReturned: string | null;
}

/**
 * Rate class as the billing system holds it. `Unclassified` is a real state —
 * an imported row whose class column was blank or unrecognised — not a default
 * worth hiding, because a misclassified connection is billed wrongly.
 */
export type CustomerClass =
  | 'Residential'
  | 'Commercial'
  | 'Industrial'
  | 'Institutional'
  | 'Agricultural'
  | 'Irrigation'
  | 'Unclassified';

export type ServiceStatus = 'Active' | 'Inactive' | 'Seasonal' | 'Final billed';

/**
 * Customer and service-connection facts from the utility billing/CIS system.
 * This sits beside `CisRecord`, not inside it: the CIS record is the asset
 * inventory (meters, assemblies, permits), this is the account behind it.
 */
export interface CustomerAccount {
  customerName: string;
  accountNumber: string;
  customerClass: CustomerClass;
  /**
   * Kept as the utility's own string — '5/8"', '1 1/2"', '50mm'. A number would
   * force a unit choice the source data does not make, and meter size is a
   * catalogue label rather than a measurement.
   */
  meterSize: string | null;
  serviceStatus: ServiceStatus;
  /** 'Domestic', 'Domestic + Irrigation', 'Fire line', … */
  connectionType: string | null;
  serviceStartDate: string | null;
}

/** One supplementary charge line on the bill. */
export interface BilledFee {
  feeType: string;
  amount: number;
}

/**
 * Billing as reported by the utility. Every figure here is imported and shown
 * verbatim — nothing in this app derives a charge from a rate table, because a
 * derived figure would be ours to defend against the customer's actual bill.
 *
 * `null` means "not supplied", which the UI renders as an em dash. It must
 * never be collapsed to 0: a connection with no billing data on file and a
 * connection billed nothing are different facts.
 */
export interface BillingRecord {
  monthlyServiceCharge: number | null;
  additionalFees: BilledFee[];
  totalMonthly: number | null;
  totalAnnual: number | null;
  lastBillDate: string | null;
  /** Fiscal or calendar year the annual figure covers, e.g. '2025'. */
  billingPeriod: string | null;
}

export type ConsumptionSignal = 'normal' | 'possible-auxiliary' | 'insufficient-data';

/**
 * Billing history. For residential cross-connection work this is the strongest
 * and cheapest auxiliary-supply signal there is: a property irrigating from a
 * private well shows summer consumption well below comparable lots, because the
 * outdoor demand never crosses the meter.
 */
export interface ConsumptionProfile {
  /** 24 monthly readings in kgal, oldest first. */
  monthly: number[];
  /** Month labels aligned to `monthly`. */
  labels: string[];
  summerAverage: number;
  winterAverage: number;
  /** Summer median for comparable lots on the same district and lot band. */
  districtSummerMedian: number;
  signal: ConsumptionSignal;
}

export interface PropertyRecord {
  id: string;
  address: string;
  parcelNumber: string;
  latitude: number;
  longitude: number;
  waterDistrict: string;
  serviceAccount: string;
  propertyType: string;
  yearBuilt: number | null;
  lotSizeAcres: number | null;
  assessmentStatus: AssessmentStatus;
  lastInspection: string | null;
  riskTier: RiskTier | null;
  /**
   * THE HEADLINE. What this property's assessment concluded, in the client's
   * own vocabulary: HIGH RISK / REQUIRES REVIEW / LOW RISK.
   *
   * `riskTier` and `disposition` are computed differently and could disagree —
   * a parcel whose containment is undetermined scores 0 (tier LOW) while its
   * disposition is REQUIRES_REVIEW. The queue badged the tier and the report
   * headlined the disposition, so the same property read "LOW" on one screen
   * and "requires review" on the next.
   *
   * This is now the single value every surface headlines. `riskTier` is
   * retained as the SCORE BAND — it drives triage ordering in utils/priority
   * and is shown as supporting detail — but it is no longer a headline
   * anywhere. Null until the property has been assessed.
   */
  disposition: RiskDisposition | null;
  wellProviderKey: string;
  saved: boolean;
  /*
   * `imagery: { satellite, streetView, driveBy }` WAS REMOVED FROM THIS TYPE.
   *
   * They were seeded booleans claiming imagery was on file for a parcel. No
   * imagery is stored anywhere — findings are, deliberately — and nothing had
   * checked whether any existed, so the Property Overview rendered "Available
   * — not yet attached" as a statement of fact about a parcel it knew nothing
   * about. What is attached now comes from the assessment's own images, and
   * whether a source can be retrieved comes from `retrievalBlockedReason`,
   * which reflects the actual configuration.
   */
  cis: CisRecord;
  consumption: ConsumptionProfile;
  customer: CustomerAccount;
  billing: BillingRecord;
}

/** A parcel with no utility record behind it — an ad-hoc coordinate lookup. */
export function emptyCisRecord(): CisRecord {
  return {
    meterCount: 0,
    meterSerials: [],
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
  };
}

export function emptyConsumption(): ConsumptionProfile {
  return {
    monthly: [],
    labels: [],
    summerAverage: 0,
    winterAverage: 0,
    districtSummerMedian: 0,
    signal: 'insufficient-data',
  };
}

/**
 * A parcel with no billing linkage yet. `serviceStatus` defaults to Active
 * because an unlinked parcel is presumed in service until the utility says
 * otherwise — every other field stays empty rather than being invented.
 */
export function emptyCustomerAccount(): CustomerAccount {
  return {
    customerName: '',
    accountNumber: '',
    customerClass: 'Unclassified',
    meterSize: null,
    serviceStatus: 'Active',
    connectionType: null,
    serviceStartDate: null,
  };
}

export function emptyBilling(): BillingRecord {
  return {
    monthlyServiceCharge: null,
    additionalFees: [],
    totalMonthly: null,
    totalAnnual: null,
    lastBillDate: null,
    billingPeriod: null,
  };
}

export interface HistoryEntry {
  id: string;
  date: string;
  status: string;
  inspector: string;
  risk: RiskTier;
  aiConfidence: number;
  note: string;
}

export interface RecentAssessment {
  id: string;
  propertyId: string;
  address: string;
  city: string;
  inspector: string;
  status: AssessmentStatus;
  risk: RiskTier;
  completedAt: string;
}

/** One row of the inspector's work queue. */
export interface QueueItem {
  id: string;
  propertyId: string;
  /** Why this parcel entered the queue. */
  trigger: string;
  priority: RiskTier;
  assignedTo: string;
  queuedOn: string;
  /** Days waiting — drives the ageing indicator. */
  ageDays: number;
  dueOn: string;
  state: 'Awaiting review' | 'In progress' | 'Field visit scheduled';
}
