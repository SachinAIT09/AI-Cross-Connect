import type {
  CanonicalField,
  ColumnMapping,
  Dataset,
  DatasetKind,
  DatasetRow,
  DatasetStatus,
  ImportMethod,
  ValidationCheck,
} from '../types/dataSource';
import { BILLING_FIELDS, FIELD_LABEL, requiredFieldsFor } from '../types/dataSource';
import type {
  AssessmentStatus,
  BilledFee,
  CustomerClass,
  RiskTier,
  ServiceStatus,
} from '../types/platform';
import { classifyCustomer, feesTotal } from './billing';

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
  customerName: ['customername', 'customer_name', 'accountname', 'ratepayer', 'billingname', 'name'],
  customerClass: ['customerclass', 'customer_class', 'rateclass', 'ratecode', 'usertype', 'category', 'class'],
  // `size` is last: a property extract's lot-size column would otherwise bind
  // here and every parcel would report a meter size in acres.
  meterSize: ['metersize', 'meter_size', 'meterdiameter', 'meter_diameter', 'tapsize', 'size'],
  serviceStatus: ['servicestatus', 'service_status', 'accountstatus', 'connectionstatus', 'active'],
  connectionType: ['connectiontype', 'connection_type', 'servicetype', 'service_type', 'connection'],
  serviceStartDate: ['servicestartdate', 'servicestart', 'connectiondate', 'startdate', 'servicesince'],
  monthlyServiceCharge: [
    'monthlyservicecharge', 'servicecharge', 'basecharge', 'basefee', 'fixedcharge', 'baserate',
  ],
  totalMonthly: ['totalmonthly', 'monthlytotal', 'totalbilledmonthly', 'monthlybill', 'monthlybilling'],
  totalAnnual: ['totalannual', 'annualtotal', 'annualbilling', 'totalbilledannual', 'annualbill'],
  lastBillDate: ['lastbilldate', 'lastbilled', 'billdate', 'lastinvoicedate'],
  billingPeriod: ['billingperiod', 'fiscalyear', 'billingyear', 'period'],
  additionalFees: ['additionalfees', 'otherfees', 'extrafees', 'surcharges', 'feelines', 'fees'],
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
 * Money as billing systems actually export it: `$1,234.56`, `1 234,00`-free
 * plain decimals, and accounting-style parenthesised negatives `(12.50)`.
 *
 * Returns null — never 0 — for anything blank or unparseable. A connection with
 * no charge on file and a connection charged nothing are different facts, and
 * collapsing the first into the second would put a confident $0.00 in front of
 * an inspector.
 */
const money = (v: string | undefined): number | null => {
  if (v === undefined) return null;
  const raw = v.trim();
  if (raw === '') return null;
  const negative = /^\(.*\)$/.test(raw);
  const cleaned = raw.replace(/[()$\s]/g, '').replace(/,/g, '');
  if (cleaned === '') return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
};

/** Fee lines cap — a row claiming more than this is malformed, not generous. */
const MAX_FEE_COLUMNS = 10;

/**
 * Additional fees arrive in one of two shapes, and utilities use both:
 *
 *   1. packed into a single cell — `Backflow Test:12.50; Irrigation Fee:5.00`
 *   2. as numbered column pairs — `fee_1_type` / `fee_1_amount`, …
 *
 * Anything that will not parse is kept with its raw text as the fee type and a
 * zero amount rather than being dropped. A silently missing line item on a
 * billing export is the worst failure this importer could produce — a visibly
 * odd one gets questioned.
 */
function readFees(packed: string, lowered: Record<string, string>): BilledFee[] {
  const fees: BilledFee[] = [];

  const packedText = packed.trim();
  if (packedText) {
    packedText
      .split(/[;|]/)
      .map((part) => part.trim())
      .filter(Boolean)
      .forEach((part) => {
        const split = part.match(/^(.*?)\s*[:=]\s*(.*)$/);
        if (!split) {
          fees.push({ feeType: part, amount: 0 });
          return;
        }
        fees.push({ feeType: split[1].trim() || part, amount: money(split[2]) ?? 0 });
      });
  }

  for (let n = 1; n <= MAX_FEE_COLUMNS; n += 1) {
    const type = lowered[`fee${n}type`] ?? lowered[`feetype${n}`] ?? '';
    const amount = lowered[`fee${n}amount`] ?? lowered[`fee${n}amt`] ?? lowered[`feeamount${n}`] ?? '';
    if (!type.trim() && !amount.trim()) continue;
    fees.push({ feeType: type.trim() || `Fee ${n}`, amount: money(amount) ?? 0 });
  }

  return fees;
}

function readCustomerClass(raw: string, propertyType: string): CustomerClass {
  const supplied = classifyCustomer(raw);
  // Only fall back to inferring from the free-text property type when the
  // source gave us nothing usable — the utility's own rate code always wins.
  if (supplied !== 'Unclassified') return supplied;
  return classifyCustomer(propertyType);
}

const SERVICE_STATUS_ALIASES: Record<string, ServiceStatus> = {
  active: 'Active',
  a: 'Active',
  yes: 'Active',
  y: 'Active',
  true: 'Active',
  open: 'Active',
  inactive: 'Inactive',
  no: 'Inactive',
  n: 'Inactive',
  false: 'Inactive',
  closed: 'Inactive',
  seasonal: 'Seasonal',
  finalbilled: 'Final billed',
  final: 'Final billed',
};

function readServiceStatus(raw: string): ServiceStatus {
  const key = normalise(raw);
  if (!key) return 'Active';
  return SERVICE_STATUS_ALIASES[key] ?? 'Active';
}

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
      customerName: get(r, 'customerName'),
      customerClass: readCustomerClass(get(r, 'customerClass'), lowered.propertytype || ''),
      meterSize: get(r, 'meterSize').trim() || null,
      serviceStatus: readServiceStatus(get(r, 'serviceStatus')),
      connectionType: get(r, 'connectionType').trim() || null,
      serviceStartDate: get(r, 'serviceStartDate').trim() || null,
      monthlyServiceCharge: money(get(r, 'monthlyServiceCharge')),
      additionalFees: readFees(get(r, 'additionalFees'), lowered),
      totalMonthly: money(get(r, 'totalMonthly')),
      totalAnnual: money(get(r, 'totalAnnual')),
      lastBillDate: get(r, 'lastBillDate').trim() || null,
      billingPeriod: get(r, 'billingPeriod').trim() || null,
    };
  });
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Which canonical fields a given kind of extract is reported on.
 *
 * A property extract is not asked about billing columns — reporting twelve
 * missing charge fields on a parcel file would bury the coordinate findings
 * that actually matter, and "missing" would be the wrong word for a column that
 * was never expected.
 */
const PROPERTY_FIELDS: CanonicalField[] = [
  'propertyId',
  'address',
  'parcelNumber',
  'latitude',
  'longitude',
  'waterDistrict',
  'customerId',
  'wellIdentifier',
];

function reportedFieldsFor(kind: DatasetKind): CanonicalField[] {
  if (kind !== 'billing') return PROPERTY_FIELDS;
  return [...PROPERTY_FIELDS, ...BILLING_FIELDS.filter((f) => !PROPERTY_FIELDS.includes(f))];
}

export function validate(
  rows: DatasetRow[],
  mapping: ColumnMapping,
  headers: string[],
  kind: DatasetKind = 'property'
): { checks: ValidationCheck[]; status: DatasetStatus; rows: DatasetRow[] } {
  const checks: ValidationCheck[] = [];
  const requiredFields = requiredFieldsFor(kind);

  /*
   * Fee lines have two valid shapes and only one of them is a mapped column:
   * a packed `additionalFees` cell, or numbered `fee_1_type`/`fee_1_amount`
   * pairs that buildRows reads directly off the header map. Without this, a
   * file using the numbered form was told its fee columns were "missing" while
   * its fees were sitting parsed in the rows — the single most confusing thing
   * this panel could say about a billing extract.
   */
  const feeRows = rows.filter((r) => r.additionalFees.length > 0).length;

  // --- column presence ----------------------------------------------------
  reportedFieldsFor(kind).forEach((field) => {
    const column = mapping[field];
    const required = requiredFields.includes(field);
    if (field === 'additionalFees' && !column && feeRows > 0) {
      checks.push({
        id: `col-${field}`,
        label: FIELD_LABEL[field],
        level: 'pass',
        detail: `Read from numbered fee columns on ${feeRows} row(s).`,
        count: feeRows,
      });
      return;
    }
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

  // --- customer & billing -------------------------------------------------
  /*
   * Billing checks warn, never fail. A charge that does not add up is a
   * question for the utility, not grounds for refusing their extract — and the
   * assessment workflow does not depend on any of these values. What matters is
   * that a mis-mapped column is loud: the consistency check below is the one
   * most likely to catch `ServiceCharge` bound to the wrong header.
   */
  if (kind === 'billing' && rows.length > 0) {
    const unbilled = rows.filter((r) => r.totalMonthly === null);
    if (unbilled.length > 0) {
      checks.push({
        id: 'billing-blank',
        label: `No billing on file (${unbilled.length})`,
        level: 'warn',
        detail:
          'These connections carry no monthly total. They will show as “not supplied” rather than as a zero charge.',
        count: unbilled.length,
      });
    }

    const inconsistent = rows.filter((r) => {
      if (r.totalMonthly === null || r.monthlyServiceCharge === null) return false;
      return Math.abs(r.monthlyServiceCharge + feesTotal(r.additionalFees) - r.totalMonthly) > 0.01;
    });
    if (inconsistent.length > 0) {
      checks.push({
        id: 'billing-consistency',
        label: `Monthly total disagrees with charges (${inconsistent.length})`,
        level: 'warn',
        detail:
          'Service charge plus fee lines does not equal the stated monthly total. Usually a mis-mapped charge column; the values are imported unchanged either way.',
        count: inconsistent.length,
      });
    }

    const annualDrift = rows.filter((r) => {
      if (r.totalAnnual === null || r.totalMonthly === null || r.totalMonthly === 0) return false;
      return Math.abs(r.totalAnnual - r.totalMonthly * 12) > Math.abs(r.totalMonthly * 12) * 0.05;
    });
    if (annualDrift.length > 0) {
      checks.push({
        id: 'billing-annual',
        label: `Annual total off the monthly run rate (${annualDrift.length})`,
        level: 'warn',
        detail:
          'The annual figure is more than 5% away from twelve monthly bills. Expected for mid-year connections and rate changes — flagged, never corrected.',
        count: annualDrift.length,
      });
    }

    const noMeterSize = rows.filter((r) => !r.meterSize);
    if (noMeterSize.length > 0) {
      checks.push({
        id: 'billing-metersize',
        label: `Meter size missing (${noMeterSize.length})`,
        level: 'warn',
        detail: 'No meter size on these connections — they will be excluded from meter-size filters.',
        count: noMeterSize.length,
      });
    }

    const unclassified = rows.filter((r) => r.customerClass === 'Unclassified');
    if (unclassified.length > 0) {
      checks.push({
        id: 'billing-class',
        label: `Customer class unresolved (${unclassified.length})`,
        level: 'warn',
        detail:
          'The class column was blank or held a value this app does not recognise, and the property type gave no usable hint.',
        count: unclassified.length,
      });
    }

    const unlinked = rows.filter((r) => !r.customerId.trim());
    if (unlinked.length > 0) {
      checks.push({
        id: 'billing-link',
        label: `No account number (${unlinked.length})`,
        level: 'warn',
        detail: 'Billing rows without an account number cannot be reconciled against the CIS.',
        count: unlinked.length,
      });
    }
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
  /** Defaults to a property extract, so existing callers are unaffected. */
  kind?: DatasetKind;
}): Dataset {
  const kind = input.kind ?? 'property';
  /*
   * Headers are the UNION across every row, not the keys of the first one.
   *
   * `parseDelimited` emits uniform rows, so this never bit a CSV. `parseJsonRows`
   * does not: a JSON extract whose first object happens to omit a field — a
   * blank `wellIdentifier`, an absent `meterSize` — dropped that column for the
   * entire dataset. Every later row's value for it was discarded silently, and
   * the column never appeared for mapping, so nothing on screen said so.
   */
  const headers: string[] = [];
  const seen = new Set<string>();
  for (const record of input.records) {
    for (const key of Object.keys(record)) {
      if (seen.has(key)) continue;
      seen.add(key);
      headers.push(key);
    }
  }
  const mapping = mapColumns(headers);
  const built = buildRows(input.records, mapping);
  const { checks, status, rows } = validate(built, mapping, headers, kind);

  datasetCounter += 1;
  return {
    id: `ds-${Date.now()}-${datasetCounter}`,
    name: input.name,
    method: input.method,
    kind,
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
