import type { AssessmentStatus, PropertyRecord, RiskTier } from './platform';
import { emptyCisRecord, emptyConsumption } from './platform';

/**
 * Data Sources module types.
 *
 * A dataset is what a utility onboards *before* any assessment runs. It holds
 * raw-ish rows rather than `PropertyRecord`s, because a row may be incomplete —
 * missing coordinates, a duplicate id — and the whole point of the validation
 * step is to surface that instead of silently coercing it into a clean record.
 * Only rows that pass are promoted with `toPropertyRecord()`.
 */

export type ImportMethod = 'file' | 'url' | 'sample';

export const IMPORT_METHOD_LABEL: Record<ImportMethod, string> = {
  file: 'File upload',
  url: 'Remote URL',
  sample: 'Public dataset',
};

export type CheckLevel = 'pass' | 'warn' | 'fail';

export interface ValidationCheck {
  id: string;
  label: string;
  level: CheckLevel;
  detail: string;
  /** Number of affected rows, when the check counts something. */
  count?: number;
}

export type DatasetStatus = 'Ready' | 'Needs Attention' | 'Validation Failed';

export const DATASET_STATUS_TONE: Record<DatasetStatus, 'ok' | 'warn' | 'danger'> = {
  Ready: 'ok',
  'Needs Attention': 'warn',
  'Validation Failed': 'danger',
};

/** One row as it arrives from the source file, after column mapping. */
export interface DatasetRow {
  rowNumber: number;
  propertyId: string;
  address: string;
  parcelNumber: string;
  latitude: number | null;
  longitude: number | null;
  waterDistrict: string;
  customerId: string;
  wellIdentifier: string | null;
  assessmentStatus: AssessmentStatus;
  riskTier: RiskTier | null;
  lastAssessment: string | null;
  propertyType: string;
  yearBuilt: number | null;
  city: string;
  /** Populated during validation — why this row cannot be assessed yet. */
  blockedReason: string | null;
  /**
   * Set at build time when a coordinate pair was present but unusable, so
   * validation can report "present but nonsense" separately from "absent" —
   * they have completely different causes and fixes. `latitude`/`longitude`
   * are nulled in both cases.
   *
   * `swapped` is the specific, very common case of lat/lng written the wrong
   * way round, which is worth naming because the fix is one column rename.
   */
  coordIssue: 'out_of_range' | 'swapped' | null;
}

export interface Dataset {
  id: string;
  name: string;
  method: ImportMethod;
  /** Filename, URL or sample identifier — whatever the rows came from. */
  sourceLabel: string;
  rows: number;
  columns: number;
  columnNames: string[];
  importedAt: string;
  importedBy: string;
  status: DatasetStatus;
  checks: ValidationCheck[];
  records: DatasetRow[];
  region: string;
  wellProviderKey: string;
  /**
   * True when the rows were genuinely parsed from what the user supplied.
   * False for simulated imports (URL fetch, .xlsx), which the UI labels.
   */
  parsed: boolean;
}

/** Canonical fields the importer tries to find in an arbitrary header row. */
export const CANONICAL_FIELDS = [
  'propertyId',
  'address',
  'parcelNumber',
  'latitude',
  'longitude',
  'waterDistrict',
  'customerId',
  'wellIdentifier',
] as const;

export type CanonicalField = (typeof CANONICAL_FIELDS)[number];

export const FIELD_LABEL: Record<CanonicalField, string> = {
  propertyId: 'Property ID',
  address: 'Address',
  parcelNumber: 'Parcel Number',
  latitude: 'Latitude',
  longitude: 'Longitude',
  waterDistrict: 'Water District',
  customerId: 'Customer ID',
  wellIdentifier: 'Well Identifier',
};

/** Fields an assessment genuinely cannot proceed without. */
export const REQUIRED_FIELDS: CanonicalField[] = ['address', 'latitude', 'longitude'];

export type ColumnMapping = Record<CanonicalField, string | null>;

/**
 * Promotes a validated row to the `PropertyRecord` the existing Property
 * Overview screen consumes. Returns null when the row lacks coordinates —
 * the assessment workflow is built around a geocoded parcel.
 */
export function toPropertyRecord(row: DatasetRow, dataset: Dataset): PropertyRecord | null {
  if (row.latitude === null || row.longitude === null) return null;
  return {
    // `rowNumber` is part of the key because `propertyId` is NOT guaranteed
    // unique — duplicate identifiers are one of the things validation reports.
    // Keying on the id alone would let a duplicate row silently collide with,
    // and be dropped in favour of, the row it duplicates.
    id: `${dataset.id}:${row.propertyId}:${row.rowNumber}`,
    address: row.address,
    parcelNumber: row.parcelNumber || 'Not supplied',
    latitude: row.latitude,
    longitude: row.longitude,
    waterDistrict: row.waterDistrict || 'Unassigned — confirm service area',
    serviceAccount: row.customerId || 'Not linked',
    propertyType: row.propertyType || 'Unclassified',
    yearBuilt: row.yearBuilt,
    lotSizeAcres: null,
    assessmentStatus: row.assessmentStatus,
    lastInspection: row.lastAssessment,
    riskTier: row.riskTier,
    wellProviderKey: dataset.wellProviderKey,
    saved: false,
    imagery: { satellite: true, streetView: true, driveBy: 0 },
    // An imported parcel carries no CIS or billing linkage until the account is
    // matched. The UI reports that honestly rather than inventing a record.
    cis: {
      ...emptyCisRecord(),
      wellPermitOnFile: Boolean(row.wellIdentifier),
    },
    consumption: emptyConsumption(),
  };
}
