import type { ImportMethod } from '../types/dataSource';

/**
 * Public sample datasets for the Data Sources module.
 *
 * These are emitted as plain header/value records — exactly the shape
 * `parseDelimited()` produces from an uploaded CSV — so a sample flows through
 * the *same* column-mapping and validation pipeline as a real file. Nothing is
 * special-cased, which is why the validation panel shows genuine findings for
 * them rather than a canned result.
 *
 * The defects are deliberate: each sample carries missing coordinates,
 * duplicate identifiers and an absent well-identifier column, so the validation
 * step has something real to catch during a demo.
 */

interface RegionSeed {
  key: string;
  label: string;
  fileName: string;
  region: string;
  wellProviderKey: string;
  district: string;
  cities: string[];
  streets: string[];
  /** Parcel identifier format for the jurisdiction. */
  parcel: (i: number) => string;
  account: (i: number) => string;
  center: [number, number];
  spread: number;
  count: number;
}

const REGION_SEEDS: RegionSeed[] = [
  {
    key: 'sample-ca',
    label: 'California — Residential Properties',
    fileName: 'CA_ResidentialProperties.csv',
    region: 'California, USA',
    wellProviderKey: 'ca_oswcr',
    district: 'Fresno Irrigation District',
    cities: ['Fresno', 'Clovis', 'Sanger', 'Kerman'],
    streets: [
      'Riverside Drive', 'Almond Grove Road', 'Palm Avenue', 'Shaw Avenue',
      'Belmont Avenue', 'Chestnut Street', 'Ashlan Avenue', 'Herndon Way',
      'Cedar Ridge Lane', 'Olive Branch Court',
    ],
    parcel: (i) => `APN ${400 + (i % 90)}-${210 + (i % 40)}-${String(10 + (i % 89)).padStart(3, '0')}`,
    account: (i) => `ACCT-${80000 + i * 7}-${i % 9}`,
    center: [36.7378, -119.7871],
    spread: 0.16,
    count: 48,
  },
  {
    key: 'sample-on',
    label: 'Ontario — Residential Properties',
    fileName: 'ON_DurhamRegion_Properties.csv',
    region: 'Ontario, Canada',
    wellProviderKey: 'on_wwis',
    district: 'Region of Durham — Water Supply',
    cities: ['Oshawa', 'Whitby', 'Ajax', 'Bowmanville'],
    streets: [
      'Lakeshore Way', 'Simcoe Street', 'Rossland Road', 'Taunton Road',
      'Harmony Road', 'Bloor Street', 'Stevenson Road', 'Wentworth Street',
      'Grandview Drive', 'Conlin Road',
    ],
    parcel: (i) => `ROLL 1813-0${20 + (i % 9)}-0${11 + (i % 8)}-${24000 + i * 13}`,
    account: (i) => `ACCT-${41000 + i * 5}-${i % 9}`,
    center: [43.8971, -78.8658],
    spread: 0.13,
    count: 42,
  },
  {
    key: 'sample-ny',
    label: 'New York — Residential Properties',
    fileName: 'NY_SaratogaCounty_Properties.csv',
    region: 'New York, USA',
    wellProviderKey: 'ny_dec',
    district: 'Saratoga Springs Water Department',
    cities: ['Saratoga Springs', 'Ballston Spa', 'Malta', 'Wilton'],
    streets: [
      'Maple Ridge Road', 'Broadway', 'Union Avenue', 'Church Street',
      'Nelson Avenue', 'Caroline Street', 'Excelsior Avenue', 'Lake Avenue',
      'Clinton Street', 'Woodlawn Avenue',
    ],
    parcel: (i) => `SBL ${160 + (i % 30)}.-${1 + (i % 6)}-${20 + i}.${100 + (i % 40)}`,
    account: (i) => `ACCT-${20000 + i * 11}-${i % 9}`,
    center: [43.0831, -73.7846],
    spread: 0.11,
    count: 36,
  },
  {
    key: 'sample-bc',
    label: 'British Columbia — Residential Properties',
    fileName: 'BC_Kelowna_Properties.csv',
    region: 'British Columbia, Canada',
    wellProviderKey: 'bc_gwells',
    district: 'City of Kelowna Water Utility',
    cities: ['Kelowna', 'West Kelowna', 'Lake Country', 'Peachland'],
    streets: [
      'Okanagan Bench Road', 'Bernard Avenue', 'Gordon Drive', 'Glenmore Road',
      'Lakeshore Road', 'Rutland Road', 'Springfield Road', 'Benvoulin Road',
      'Casorso Road', 'Clifton Road',
    ],
    parcel: (i) => `PID 018-${400 + (i % 90)}-${String(900 + i).slice(-3)}`,
    account: (i) => `ACCT-${33000 + i * 9}-${i % 9}`,
    center: [49.888, -119.496],
    spread: 0.14,
    count: 40,
  },
];

/** Deterministic pseudo-random in [0,1) — samples must not shuffle per render. */
function rand(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

const STATUSES = ['Not assessed', 'Not assessed', 'Not assessed', 'In review', 'Assessed', 'Escalated'];
const RISKS = ['', '', 'LOW', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const TYPES = [
  'Single-family residential',
  'Single-family with irrigation',
  'Rural residential / small holding',
  'Agricultural residential',
  'Multi-unit residential',
];

function buildRecords(seed: RegionSeed): Record<string, string>[] {
  const records: Record<string, string>[] = [];

  for (let i = 0; i < seed.count; i += 1) {
    const r1 = rand(i + 1);
    const r2 = rand(i + 101);
    const r3 = rand(i + 251);

    const city = seed.cities[i % seed.cities.length];
    const street = seed.streets[i % seed.streets.length];
    const houseNumber = 100 + Math.floor(r1 * 8900);

    // Eight rows per sample deliberately ship without coordinates.
    const missingCoords = i % 6 === 5 && records.filter((x) => x.Latitude === '').length < 8;

    const lat = seed.center[0] + (r2 - 0.5) * seed.spread;
    const lng = seed.center[1] + (r3 - 0.5) * seed.spread;

    const status = STATUSES[Math.floor(r1 * STATUSES.length)];
    const risk = status === 'Not assessed' ? '' : RISKS[Math.floor(r2 * RISKS.length)];
    const year = 1946 + Math.floor(r3 * 76);
    const assessed =
      status === 'Not assessed'
        ? ''
        : `${2019 + Math.floor(r1 * 7)}-${String(1 + Math.floor(r2 * 12)).padStart(2, '0')}-${String(1 + Math.floor(r3 * 27)).padStart(2, '0')}`;

    records.push({
      // NOTE: no well-identifier column — the validation step reports it missing.
      PropertyID: `${seed.key.slice(-2).toUpperCase()}-${String(1000 + i)}`,
      Address: `${houseNumber} ${street}, ${city}`,
      City: city,
      ParcelNumber: seed.parcel(i),
      Latitude: missingCoords ? '' : lat.toFixed(6),
      Longitude: missingCoords ? '' : lng.toFixed(6),
      WaterDistrict: seed.district,
      CustomerID: seed.account(i),
      PropertyType: TYPES[Math.floor(r2 * TYPES.length)],
      YearBuilt: String(year),
      AssessmentStatus: status,
      Risk: risk,
      LastAssessment: assessed,
    });
  }

  // Three duplicated identifiers, so "Duplicate Property IDs (3)" is a real finding.
  [4, 11, 19].forEach((sourceIndex, n) => {
    const original = records[sourceIndex];
    if (!original) return;
    records.push({
      ...original,
      Address: `${original.Address} (Unit ${String.fromCharCode(66 + n)})`,
      CustomerID: seed.account(seed.count + n),
    });
  });

  return records;
}

// ---------------------------------------------------------------------------
// Customer & billing samples
// ---------------------------------------------------------------------------

const CUSTOMER_SURNAMES = [
  'Delgado', 'Whitfield', 'Nakamura', 'Okafor', 'Lindqvist', 'Barrett', 'Vasquez',
  'Thibault', 'Moreau', 'Sandhu', 'Ferreira', 'Kowalski',
];

const CLASSES = [
  'Residential', 'Residential', 'Residential', 'Residential',
  'Commercial', 'Agricultural', 'Irrigation', 'Industrial',
];

const METER_SIZES = ['5/8"', '5/8"', '3/4"', '1"', '1 1/2"', '2"'];

const CONNECTION_TYPES = ['Domestic', 'Domestic', 'Domestic + Irrigation', 'Fire line'];

const FEE_TYPES = [
  'Backflow Test Fee',
  'Irrigation Service Fee',
  'Storm Water Fee',
  'Fire Line Charge',
  'Rural Service Surcharge',
];

/**
 * A customer & billing extract for the same service area.
 *
 * It carries the property columns too, because a real CIS extract is keyed on
 * the service address and the app still needs coordinates to assess a parcel —
 * a billing-only file with no geometry would import but never promote.
 *
 * The defects here are as deliberate as the ones in the property samples: some
 * rows have no meter size, some have no billing at all, and a few have fee
 * lines that do not sum to the stated monthly total. Each one trips a specific
 * validation check, so the validation page has something real to report.
 */
function buildBillingRecords(seed: RegionSeed): Record<string, string>[] {
  return buildRecords(seed).map((row, i) => {
    const r1 = rand(i + 601);
    const r2 = rand(i + 751);
    const r3 = rand(i + 907);

    const customerClass = CLASSES[Math.floor(r1 * CLASSES.length)];
    // Every sixth row ships without a meter size.
    const meterSize = i % 6 === 4 ? '' : METER_SIZES[Math.floor(r2 * METER_SIZES.length)];
    // Every ninth row has no billing on file at all.
    const unbilled = i % 9 === 7;

    const serviceCharge = 22 + Math.round(r1 * 6400) / 100;
    const feeCount = r2 < 0.28 ? 0 : r2 < 0.78 ? 1 : 2;
    const fees = Array.from({ length: feeCount }, (_, n) => ({
      type: FEE_TYPES[Math.floor(rand(i + 300 + n * 37) * FEE_TYPES.length)],
      amount: Math.round((3 + rand(i + 400 + n * 53) * 22) * 100) / 100,
    }));
    const feeSum = fees.reduce((sum, f) => sum + f.amount, 0);
    // Every eleventh row's total is deliberately wrong, to trip the
    // charge-plus-fees consistency check.
    const drift = i % 11 === 3 ? 7.5 : 0;
    const monthly = Math.round((serviceCharge + feeSum + drift) * 100) / 100;

    const startYear = 1978 + Math.floor(r3 * 44);

    return {
      ...row,
      CustomerName: `${String.fromCharCode(65 + (i % 26))}. ${CUSTOMER_SURNAMES[i % CUSTOMER_SURNAMES.length]}`,
      CustomerClass: customerClass,
      MeterSize: meterSize,
      ServiceStatus: i % 17 === 9 ? 'Inactive' : 'Active',
      ConnectionType: CONNECTION_TYPES[Math.floor(r3 * CONNECTION_TYPES.length)],
      ServiceStartDate: `${startYear}-${String(1 + Math.floor(r1 * 12)).padStart(2, '0')}-${String(1 + Math.floor(r2 * 27)).padStart(2, '0')}`,
      ServiceCharge: unbilled ? '' : `$${serviceCharge.toFixed(2)}`,
      Fee_1_Type: fees[0]?.type ?? '',
      Fee_1_Amount: fees[0] ? fees[0].amount.toFixed(2) : '',
      Fee_2_Type: fees[1]?.type ?? '',
      Fee_2_Amount: fees[1] ? fees[1].amount.toFixed(2) : '',
      TotalMonthly: unbilled ? '' : `$${monthly.toFixed(2)}`,
      TotalAnnual: unbilled ? '' : `$${(monthly * 12).toFixed(2)}`,
      LastBillDate: '2026-07-05',
      BillingPeriod: '2025',
    };
  });
}

/** Which kind of extract a sample represents — see `DatasetKind`. */
export type SampleKind = 'property' | 'billing';

export interface SampleDataset {
  key: string;
  label: string;
  fileName: string;
  region: string;
  wellProviderKey: string;
  district: string;
  method: ImportMethod;
  kind: SampleKind;
  records: Record<string, string>[];
}

export const SAMPLE_DATASETS: SampleDataset[] = [
  ...REGION_SEEDS.map((seed) => ({
    key: seed.key,
    label: seed.label,
    fileName: seed.fileName,
    region: seed.region,
    wellProviderKey: seed.wellProviderKey,
    district: seed.district,
    method: 'sample' as ImportMethod,
    kind: 'property' as SampleKind,
    records: buildRecords(seed),
  })),
  // Billing extracts for the two largest service areas. Keyed off the same
  // seeds, so account numbers line up with the property samples.
  ...REGION_SEEDS.slice(0, 2).map((seed) => ({
    key: `${seed.key}-billing`,
    label: `${seed.label.replace(' — Residential Properties', '')} — Customer & Billing`,
    fileName: seed.fileName.replace('.csv', '_CustomerBilling.csv'),
    region: seed.region,
    wellProviderKey: seed.wellProviderKey,
    district: seed.district,
    method: 'sample' as ImportMethod,
    kind: 'billing' as SampleKind,
    records: buildBillingRecords(seed),
  })),
];

/** Samples offered for a given import kind. */
export function samplesForKind(kind: SampleKind): SampleDataset[] {
  return SAMPLE_DATASETS.filter((s) => s.kind === kind);
}

/**
 * Stand-in payload for the two import paths that cannot genuinely run in the
 * browser — an .xlsx upload (no bundled parser) and a remote URL fetch (blocked
 * by CORS on virtually every public host). Both are labelled as simulated in
 * the UI; only the row source is faked, the validation that follows is real.
 */
export function simulatedRecordsFor(hint: string, kind: SampleKind = 'property'): SampleDataset {
  const h = hint.toLowerCase();
  const pool = samplesForKind(kind);
  // Match on any region, district or city term that appears in the filename/URL,
  // so "durham-properties.xlsx" lands on the Ontario sample rather than the default.
  const match = pool.find((s) =>
    [s.region.split(',')[0], s.district, ...s.label.split(' ')]
      .filter((t) => t.length > 3)
      .some((t) => h.includes(t.toLowerCase()))
  );
  return match ?? pool[0] ?? SAMPLE_DATASETS[0];
}

/** Example URLs offered on the import card, per dataset kind. */
export const URL_EXAMPLES = [
  'https://city.gov/properties.csv',
  'https://county.gov/wells.xlsx',
  'https://services.arcgis.com/.../FeatureServer/0/query?f=json',
  'https://example.com/property.json',
];

export const BILLING_URL_EXAMPLES = [
  'https://city.gov/customer-data.csv',
  'https://city.gov/billing/service-connections.json',
  'https://utility.gov/exports/CustomerBilling.xlsx',
];
