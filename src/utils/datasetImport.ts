import type {
  CanonicalField,
  ColumnMapping,
  Dataset,
  DatasetRow,
  DatasetStatus,
  ImportMethod,
  ValidationCheck,
} from '../types/dataSource';
import { FIELD_LABEL, REQUIRED_FIELDS } from '../types/dataSource';
import type { AssessmentStatus, RiskTier } from '../types/platform';

/**
 * Dataset import + validation.
 *
 * CSV and JSON uploads are parsed for real: the column mapping, row count and
 * every validation figure below are computed from the file the user actually
 * chose. Excel and URL imports are simulated (no XLSX parser is bundled, and a
 * browser fetch to an arbitrary host is blocked by CORS) — those paths are
 * flagged with `parsed: false` so the UI can say so rather than imply otherwise.
 */

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

/**
 * RFC-4180-ish delimited parser: honours quoted fields, escaped quotes and
 * newlines inside quotes. Sniffs comma vs. semicolon vs. tab from the header.
 */
export function parseDelimited(text: string): Record<string, string>[] {
  const clean = text.replace(/^﻿/, '');
  const headerLine = clean.slice(0, clean.indexOf('\n') === -1 ? undefined : clean.indexOf('\n'));
  const delimiter = [',', ';', '\t']
    .map((d) => ({ d, n: headerLine.split(d).length }))
    .sort((a, b) => b.n - a.n)[0].d;

  const rows: string[][] = [];
  let field = '';
  let row: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.replace(/\r$/, ''));
    rows.push(row);
  }

  const nonEmpty = rows.filter((r) => r.some((c) => c.trim() !== ''));
  if (nonEmpty.length < 2) return [];

  const headers = nonEmpty[0].map((h) => h.trim());
  return nonEmpty.slice(1).map((cells) => {
    const record: Record<string, string> = {};
    headers.forEach((h, i) => {
      record[h] = (cells[i] ?? '').trim();
    });
    return record;
  });
}

/** Accepts a bare array, or an object wrapping one under a common key. */
export function parseJsonRows(text: string): Record<string, string>[] {
  const data = JSON.parse(text);
  const arr = Array.isArray(data)
    ? data
    : (data.features ?? data.records ?? data.properties ?? data.data ?? data.items);
  if (!Array.isArray(arr)) throw new Error('JSON did not contain an array of records.');

  return arr.map((entry: unknown) => {
    // GeoJSON-ish features keep their fields one level down.
    const e = entry as Record<string, unknown>;
    const source = (e.attributes ?? e.properties ?? e) as Record<string, unknown>;
    const record: Record<string, string> = {};
    Object.entries(source).forEach(([k, v]) => {
      record[k] = v === null || v === undefined ? '' : String(v);
    });
    return record;
  });
}

// ---------------------------------------------------------------------------
// Column mapping
// ---------------------------------------------------------------------------

const ALIASES: Record<CanonicalField, string[]> = {
  propertyId: ['propertyid', 'property_id', 'id', 'propid', 'objectid', 'uid'],
  address: ['address', 'propertyaddress', 'property_address', 'siteaddress', 'site_address', 'fulladdress', 'street'],
  parcelNumber: ['parcel', 'parcelnumber', 'parcel_number', 'apn', 'pin', 'pid', 'sbl', 'pcn', 'roll', 'rollnumber'],
  latitude: ['latitude', 'lat', 'y', 'decimallatitude', 'lat_dd'],
  longitude: ['longitude', 'lon', 'lng', 'long', 'x', 'decimallongitude', 'lon_dd'],
  waterDistrict: ['waterdistrict', 'water_district', 'district', 'utility', 'waterutility', 'purveyor'],
  customerId: ['customerid', 'customer_id', 'customer', 'account', 'accountnumber', 'serviceaccount', 'acct'],
  wellIdentifier: ['wellid', 'well_id', 'well', 'welltag', 'well_tag_number', 'wellidentifier', 'wcr', 'wellnumber'],
};

const normalise = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export function mapColumns(headers: string[]): ColumnMapping {
  const mapping = {} as ColumnMapping;
  (Object.keys(ALIASES) as CanonicalField[]).forEach((field) => {
    const hit = headers.find((h) => ALIASES[field].includes(normalise(h)));
    mapping[field] = hit ?? null;
  });
  return mapping;
}

// ---------------------------------------------------------------------------
// Row construction
// ---------------------------------------------------------------------------

const num = (v: string | undefined): number | null => {
  if (v === undefined || v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const STATUS_VALUES: AssessmentStatus[] = ['Not assessed', 'In review', 'Assessed', 'Escalated'];
const RISK_VALUES: RiskTier[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

function readStatus(record: Record<string, string>): AssessmentStatus {
  const raw = normalise(record.assessmentstatus ?? record.status ?? '');
  return STATUS_VALUES.find((s) => normalise(s) === raw) ?? 'Not assessed';
}

function readRisk(record: Record<string, string>): RiskTier | null {
  const raw = (record.risk ?? record.risktier ?? '').toUpperCase().trim();
  return RISK_VALUES.find((r) => r === raw) ?? null;
}

export function buildRows(
  records: Record<string, string>[],
  mapping: ColumnMapping
): DatasetRow[] {
  const get = (r: Record<string, string>, f: CanonicalField) =>
    mapping[f] ? (r[mapping[f]!] ?? '') : '';

  return records.map((r, i) => {
    const lowered: Record<string, string> = {};
    Object.entries(r).forEach(([k, v]) => {
      lowered[normalise(k)] = v;
    });

    const lat = num(get(r, 'latitude'));
    const lng = num(get(r, 'longitude'));
    // A 0/0 pair is the classic "unset coordinate" sentinel, not the Gulf of Guinea.
    const validCoords = lat !== null && lng !== null && !(lat === 0 && lng === 0);

    return {
      rowNumber: i + 1,
      propertyId: get(r, 'propertyId') || `ROW-${String(i + 1).padStart(4, '0')}`,
      address: get(r, 'address'),
      parcelNumber: get(r, 'parcelNumber'),
      latitude: validCoords ? lat : null,
      longitude: validCoords ? lng : null,
      waterDistrict: get(r, 'waterDistrict'),
      customerId: get(r, 'customerId'),
      wellIdentifier: get(r, 'wellIdentifier') || null,
      assessmentStatus: readStatus(lowered),
      riskTier: readRisk(lowered),
      lastAssessment: lowered.lastassessment || lowered.lastinspection || null,
      propertyType: lowered.propertytype || 'Unclassified',
      yearBuilt: num(lowered.yearbuilt),
      city: lowered.city || '',
      blockedReason: null,
    };
  });
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export function validate(
  rows: DatasetRow[],
  mapping: ColumnMapping,
  headers: string[]
): { checks: ValidationCheck[]; status: DatasetStatus; rows: DatasetRow[] } {
  const checks: ValidationCheck[] = [];

  // --- column presence ----------------------------------------------------
  (Object.keys(FIELD_LABEL) as CanonicalField[]).forEach((field) => {
    const column = mapping[field];
    const required = REQUIRED_FIELDS.includes(field);
    if (column) {
      checks.push({
        id: `col-${field}`,
        label: FIELD_LABEL[field],
        level: 'pass',
        detail: `Mapped from column “${column}”.`,
      });
    } else {
      checks.push({
        id: `col-${field}`,
        label: `${FIELD_LABEL[field]} missing`,
        level: required ? 'fail' : 'warn',
        detail: required
          ? 'Required for assessment — no column in the source file matched.'
          : 'No matching column. Rows will carry no value for this field.',
      });
    }
  });

  // --- duplicates ---------------------------------------------------------
  const seen = new Map<string, number>();
  rows.forEach((r) => seen.set(r.propertyId, (seen.get(r.propertyId) ?? 0) + 1));
  const duplicateIds = [...seen.entries()].filter(([, n]) => n > 1);
  const duplicateRows = duplicateIds.reduce((n, [, c]) => n + c - 1, 0);
  if (duplicateRows > 0) {
    checks.push({
      id: 'duplicates',
      label: `Duplicate Property IDs (${duplicateRows})`,
      level: 'warn',
      detail: `${duplicateIds.length} identifier(s) appear more than once. Later rows will overwrite earlier ones on export.`,
      count: duplicateRows,
    });
  } else {
    checks.push({
      id: 'duplicates',
      label: 'Property IDs unique',
      level: 'pass',
      detail: 'No identifier appears more than once.',
    });
  }

  // --- coordinates --------------------------------------------------------
  const missingCoords = rows.filter((r) => r.latitude === null || r.longitude === null);
  if (missingCoords.length > 0) {
    checks.push({
      id: 'coords',
      label: `Missing Coordinates (${missingCoords.length})`,
      level: 'warn',
      detail:
        'These rows cannot be assessed until they are geocoded. They are listed in the explorer but not selectable.',
      count: missingCoords.length,
    });
  } else if (mapping.latitude && mapping.longitude) {
    checks.push({
      id: 'coords',
      label: 'All rows geocoded',
      level: 'pass',
      detail: 'Every row carries a usable latitude and longitude.',
    });
  }

  // --- addresses ----------------------------------------------------------
  const missingAddress = rows.filter((r) => !r.address.trim());
  if (missingAddress.length > 0) {
    checks.push({
      id: 'address-blank',
      label: `Blank addresses (${missingAddress.length})`,
      level: 'warn',
      detail: 'Rows without an address cannot be reconciled against the billing system.',
      count: missingAddress.length,
    });
  }

  // --- empty file ---------------------------------------------------------
  if (rows.length === 0) {
    checks.push({
      id: 'empty',
      label: 'No data rows found',
      level: 'fail',
      detail: `Parsed ${headers.length} column header(s) but no records beneath them.`,
    });
  }

  // Flag the rows the explorer must not let through.
  const flagged = rows.map((r) => ({
    ...r,
    blockedReason:
      r.latitude === null || r.longitude === null
        ? 'No coordinates — geocode required before assessment'
        : !r.address.trim()
          ? 'No address on record'
          : null,
  }));

  const status: DatasetStatus = checks.some((c) => c.level === 'fail')
    ? 'Validation Failed'
    : checks.some((c) => c.level === 'warn')
      ? 'Needs Attention'
      : 'Ready';

  return { checks, status, rows: flagged };
}

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

let datasetCounter = 0;

export function buildDataset(input: {
  name: string;
  method: ImportMethod;
  sourceLabel: string;
  records: Record<string, string>[];
  region: string;
  wellProviderKey: string;
  importedBy: string;
  parsed: boolean;
}): Dataset {
  const headers = input.records.length > 0 ? Object.keys(input.records[0]) : [];
  const mapping = mapColumns(headers);
  const built = buildRows(input.records, mapping);
  const { checks, status, rows } = validate(built, mapping, headers);

  datasetCounter += 1;
  return {
    id: `ds-${Date.now()}-${datasetCounter}`,
    name: input.name,
    method: input.method,
    sourceLabel: input.sourceLabel,
    rows: rows.length,
    columns: headers.length,
    columnNames: headers,
    importedAt: new Date().toISOString(),
    importedBy: input.importedBy,
    status,
    checks,
    records: rows,
    region: input.region,
    wellProviderKey: input.wellProviderKey,
    parsed: input.parsed,
  };
}

/** Human-readable file size for the upload card. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
