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
    label: 'California Sample Properties',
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
    label: 'Ontario Sample Properties',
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
    label: 'New York Sample Properties',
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
    label: 'British Columbia Sample Properties',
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

export interface SampleDataset {
  key: string;
  label: string;
  fileName: string;
  region: string;
  wellProviderKey: string;
  district: string;
  method: ImportMethod;
  records: Record<string, string>[];
}

export const SAMPLE_DATASETS: SampleDataset[] = REGION_SEEDS.map((seed) => ({
  key: seed.key,
  label: seed.label,
  fileName: seed.fileName,
  region: seed.region,
  wellProviderKey: seed.wellProviderKey,
  district: seed.district,
  method: 'sample' as ImportMethod,
  records: buildRecords(seed),
}));

/**
 * Stand-in payload for the two import paths that cannot genuinely run in the
 * browser — an .xlsx upload (no bundled parser) and a remote URL fetch (blocked
 * by CORS on virtually every public host). Both are labelled as simulated in
 * the UI; only the row source is faked, the validation that follows is real.
 */
export function simulatedRecordsFor(hint: string): SampleDataset {
  const h = hint.toLowerCase();
  // Match on any region, district or city term that appears in the filename/URL,
  // so "durham-properties.xlsx" lands on the Ontario sample rather than the default.
  const match = SAMPLE_DATASETS.find((s) =>
    [s.region.split(',')[0], s.district, ...s.label.split(' ')]
      .filter((t) => t.length > 3)
      .some((t) => h.includes(t.toLowerCase()))
  );
  return match ?? SAMPLE_DATASETS[0];
}

/** Example URLs offered on the import card. */
export const URL_EXAMPLES = [
  'https://city.gov/properties.csv',
  'https://county.gov/wells.xlsx',
  'https://services.arcgis.com/.../FeatureServer/0/query?f=json',
  'https://example.com/property.json',
];
