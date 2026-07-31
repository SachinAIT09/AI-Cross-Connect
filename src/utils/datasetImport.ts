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
  /*
   * Sniff on a quote-stripped header, otherwise delimiters *inside* a quoted
   * header cell are counted as separators. `"Name, Full";age` scored 2 commas
   * and 2 semicolons, the sort picked the comma, and the whole file collapsed
   * into a single mashed column that mapped no required fields — surfacing as
   * an unexplained "Validation Failed".
   */
  const sniffLine = headerLine.replace(/"[^"]*"/g, '');
  const delimiter = [',', ';', '\t']
    .map((d) => ({ d, n: sniffLine.split(d).length }))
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
    /*
     * A quote only OPENS a field when it is the field's first character.
     * Anywhere else it is literal data — which matters enormously here,
     * because inch marks are everyday values in this domain: `2" backflow
     * assembly`, `5" service`. Treating any quote as an open/close toggle
     * meant one inch mark made the quote count odd and failed the whole
     * import, and two of them silently swallowed the delimiters between
     * them. This is also what RFC-4180 actually specifies.
     */
    if (ch === '"' && field.length === 0) {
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

  /*
   * An odd number of quote characters used to be swallowed in silence: the
   * parser simply ran to EOF still inside the quote, so `a,b\n"oops,2\n3,4`
   * returned ONE row instead of two and the missing data was never reported.
   * Losing rows without saying so is the worst outcome for a dataset the
   * utility is going to make regulatory decisions from.
   */
  if (inQuotes) {
    throw new Error(
      'Unclosed quote — the file has an odd number of " characters, so rows cannot be read reliably.'
    );
  }

  const nonEmpty = rows.filter((r) => r.some((c) => c.trim() !== ''));
  if (nonEmpty.length < 2) return [];

  /*
   * De-duplicate header names. Writing straight into a plain object meant a
   * repeated column silently overwrote the earlier one — `id,lat,id` kept only
   * the last `id`, and the column count reported to the user was wrong too.
   * Suffixing keeps every column addressable and visible in the mapping panel.
   */
  const taken = new Set<string>();
  const headers = nonEmpty[0].map((h) => {
    const name = h.trim();
    if (!taken.has(name)) {
      taken.add(name);
      return name;
    }
    // Probe until genuinely free — a naive `${name}_${count}` collides when the
    // file already contains the suffixed name (`id, id, id_2` produced two
    // `id_2` columns, i.e. the silent overwrite this is meant to prevent).
    let n = 2;
    while (taken.has(`${name}_${n}`)) n += 1;
    const unique = `${name}_${n}`;
    taken.add(unique);
    return unique;
  });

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

const normalise = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/*
 * ORDER IS SIGNIFICANT — most specific alias first, ambiguous ones last.
 *
 * Matching used to iterate the *headers* and take the first one that appeared
 * anywhere in this list, so a shapefile export with columns
 * `X, Y, LATITUDE, LONGITUDE` bound latitude to `Y` and longitude to `X` —
 * which in a projected export are UTM metres, not degrees. Those sailed
 * through as valid coordinates and the registry lookup then queried a point
 * in the wrong hemisphere. mapColumns() now walks the ALIASES in order and
 * takes the earliest alias that any header matches, so `LATITUDE` wins over
 * `Y` no matter which column comes first in the file.
 *
 * Entries are written in raw form for readability and normalised at module
 * load below. Writing `lat_dd` here and comparing it against a normalised
 * header meant `LAT_DD` never matched anything — dead entries that broke the
 * app's own DBHYDRO reference format (see services/wellDataset.ts).
 */
const ALIASES_RAW: Record<CanonicalField, string[]> = {
  propertyId: ['propertyid', 'property_id', 'propid', 'objectid', 'uid', 'id'],
  address: ['address', 'propertyaddress', 'property_address', 'siteaddress', 'site_address', 'fulladdress', 'street'],
  parcelNumber: ['parcelnumber', 'parcel_number', 'parcel', 'apn', 'pin', 'sbl', 'pcn', 'rollnumber', 'roll', 'pid'],
  latitude: ['latitude', 'decimallatitude', 'lat_dd', 'lat', 'y'],
  longitude: ['longitude', 'decimallongitude', 'lon_dd', 'lng', 'long', 'lon', 'x'],
  waterDistrict: ['waterdistrict', 'water_district', 'waterutility', 'district', 'utility', 'purveyor'],
  customerId: ['customerid', 'customer_id', 'serviceaccount', 'accountnumber', 'customer', 'account', 'acct'],
  wellIdentifier: ['wellidentifier', 'wellid', 'well_id', 'welltag', 'well_tag_number', 'wellnumber', 'wcr', 'well'],
};

const ALIASES = Object.fromEntries(
  (Object.keys(ALIASES_RAW) as CanonicalField[]).map((f) => [f, ALIASES_RAW[f].map(normalise)])
) as Record<CanonicalField, string[]>;

export function mapColumns(headers: string[]): ColumnMapping {
  const mapping = {} as ColumnMapping;
  (Object.keys(ALIASES) as CanonicalField[]).forEach((field) => {
    let hit: string | null = null;
    // Alias-major, not header-major: the first alias to match anything wins.
    for (const alias of ALIASES[field]) {
      const found = headers.find((h) => normalise(h) === alias);
      if (found) {
        hit = found;
        break;
      }
    }
    mapping[field] = hit;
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

/**
 * A coordinate pair is only usable if it is actually on the globe.
 *
 * There was no range check at all: `num()` accepts any finite number, and the
 * only rejection was the literal `0,0` sentinel. So a projected export in UTM
 * metres (latitude 4,061,234) or a lat/lng pair written the wrong way round
 * (-119.7 / 36.7) was reported as "All rows geocoded", handed to the property
 * record, and then used to query the well registry — which dutifully returned
 * "no wells found" for a point in the wrong part of the world. A confident
 * negative from a bad coordinate is exactly the failure this product must not
 * produce.
 */
const LAT_MAX = 90;
const LNG_MAX = 180;
const coordsInRange = (lat: number, lng: number) =>
  Math.abs(lat) <= LAT_MAX && Math.abs(lng) <= LNG_MAX;
/** Would this pair be valid if read the other way round? Used for the hint. */
const coordsLookSwapped = (lat: number, lng: number) =>
  Math.abs(lat) > LAT_MAX && Math.abs(lng) <= LAT_MAX && Math.abs(lat) <= LNG_MAX;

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
    // Out-of-range values (projected metres, swapped pairs) are discarded too —
    // see coordsInRange. Better a row flagged "no coordinates" than one that
    // silently queries the registry at the wrong place on Earth.
    const bothPresent = lat !== null && lng !== null;
    const validCoords =
      bothPresent && !(lat === 0 && lng === 0) && coordsInRange(lat, lng);
    const coordIssue: DatasetRow['coordIssue'] =
      bothPresent && !validCoords && !(lat === 0 && lng === 0)
        ? coordsLookSwapped(lat, lng)
          ? 'swapped'
          : 'out_of_range'
        : null;

    return {
      rowNumber: i + 1,
      propertyId: get(r, 'propertyId') || `ROW-${String(i + 1).padStart(4, '0')}`,
      address: get(r, 'address'),
      parcelNumber: get(r, 'parcelNumber'),
      latitude: validCoords ? lat : null,
      longitude: validCoords ? lng : null,
      coordIssue,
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
  } else if (mapping.propertyId) {
    checks.push({
      id: 'duplicates',
      label: 'Property IDs unique',
      level: 'pass',
      detail: 'No identifier appears more than once.',
    });
  } else {
    /*
     * With no identifier column, buildRows() substitutes ROW-0001… — which is
     * unique by construction. Reporting a green "Property IDs unique" for a
     * file that carries no identifier at all was the validator congratulating
     * itself on its own placeholder.
     */
    checks.push({
      id: 'duplicates',
      label: 'No identifier column',
      level: 'warn',
      detail:
        'No Property ID column was matched, so row numbers have been substituted. Rows cannot be reconciled against the billing system or re-matched on a future import.',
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
  } else if (mapping.latitude && mapping.longitude && rows.length > 0) {
    checks.push({
      id: 'coords',
      label: 'All rows geocoded',
      level: 'pass',
      detail: 'Every row carries a usable latitude and longitude.',
    });
  }

  /*
   * Coordinates that were present but off-globe get their own check. Folding
   * them into "Missing Coordinates" would tell the user to geocode rows that
   * already have values — the actual fix is a column mapping or a projection
   * problem, and for the swapped case it is a one-column rename.
   */
  const swapped = rows.filter((r) => r.coordIssue === 'swapped');
  const outOfRange = rows.filter((r) => r.coordIssue === 'out_of_range');
  if (swapped.length > 0) {
    checks.push({
      id: 'coords-swapped',
      label: `Latitude and longitude look swapped (${swapped.length})`,
      level: 'warn',
      detail:
        'These rows carry a latitude outside ±90° that would be valid as a longitude. Check the column mapping — the two are most likely the wrong way round.',
      count: swapped.length,
    });
  }
  if (outOfRange.length > 0) {
    checks.push({
      id: 'coords-range',
      label: `Coordinates out of range (${outOfRange.length})`,
      level: 'warn',
      detail:
        'Values fall outside ±90° latitude / ±180° longitude — usually a projected export (metres, not degrees). They have been discarded rather than used to query the well registry at the wrong location.',
      count: outOfRange.length,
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
        ? r.coordIssue === 'swapped'
          ? 'Latitude and longitude look swapped — check the column mapping'
          : r.coordIssue === 'out_of_range'
            ? 'Coordinates outside the valid range — likely a projected export'
            : 'No coordinates — geocode required before assessment'
        : !r.address.trim()
          ? 'No address on record'
          : null,
  }));

  /*
   * A dataset in which every single row is blocked is a failure, not a
   * warning. Status previously only ever inspected the *columns*, so a
   * 5,000-row file with no usable coordinate anywhere still reported "Needs
   * Attention" with Continue enabled — and dropped the user into an explorer
   * where nothing was selectable and nothing said why.
   */
  const blockedCount = flagged.filter((r) => r.blockedReason !== null).length;
  if (rows.length > 0 && blockedCount === rows.length) {
    checks.push({
      id: 'all-blocked',
      label: 'No usable rows',
      level: 'fail',
      detail: `All ${rows.length} row(s) are missing something required for assessment. Fix the source file or the column mapping and re-import.`,
      count: rows.length,
    });
  }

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
