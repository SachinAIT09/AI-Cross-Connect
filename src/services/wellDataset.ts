import type { WellDatasetMatch, WellDatasetRecord } from '../types/assessment';
import type { WellAccuracyClass } from '../types/wellDetermination';
import { isEsriPoint, queryArcGis } from './arcgis';
import { fetchWithTimeout } from './http';

/**
 * One mile. Declared once because it was declared twice — the ArcGIS path and
 * the BC path each had their own literal, and the UI hardcoded "within ~1 mile"
 * to match. Changing the radius in one place used to leave the other two
 * quietly describing a search that no longer happened.
 */
export const DEFAULT_RADIUS_METERS = 1609;

/** How the radius reads in a sentence, derived so it cannot drift. */
export const DEFAULT_RADIUS_LABEL = '~1 mile';

/**
 * How a record count should read on screen and in the filed determination.
 *
 * A capped result must read as a floor, never a total — "at least 25" is true,
 * "25 records" is not when the registry holds more. One helper so all six
 * render sites phrase it identically.
 */
export function describeRecordCount(match: {
  recordCount: number;
  truncated: boolean;
}): string {
  const noun = match.recordCount === 1 ? 'record' : 'records';
  return match.truncated
    ? `at least ${match.recordCount} ${noun}`
    : `${match.recordCount} ${noun}`;
}

export interface WellLookupQuery {
  latitude: number;
  longitude: number;
  radiusMeters?: number;
}

export interface WellDatasetProvider {
  key: string;
  name: string;
  region: string;
  /**
   * How well this registry's coordinates locate the actual wellhead.
   *
   * REQUIRED, and the reason is the whole point of the on-parcel work: a
   * coordinate registered to the centre of a survey section cannot be tested
   * against a parcel boundary, and the type system refuses to let it be. Adding
   * a provider without stating this is a compile error, which is the correct
   * outcome — there is no safe default to fall back to.
   */
  accuracy: WellAccuracyClass;
  /**
   * Whether this registry publishes a parcel identifier per record. When it
   * does, an exact match against the property's own parcel number determines
   * containment WITHOUT using the coordinate, and so is not subject to the
   * accuracy gate above.
   */
  publishesParcelId: boolean;
  lookup(query: WellLookupQuery): Promise<WellDatasetMatch>;
}

function haversineMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.sqrt(h));
}

interface ArcGisFieldMap {
  id: string;
  /** Attribute field names for lat/lng. Omit both and set useGeometry to read from the
   * feature's point geometry instead (for layers that don't expose lat/lng as attributes). */
  latitude?: string;
  longitude?: string;
  useGeometry?: boolean;
  city?: string;
  county?: string;
}

/**
 * Records returned per lookup.
 *
 * The cap is real and necessary — an urban parcel can sit near hundreds of
 * logged wells and none of the UI is built to list them. What was wrong was
 * hiding it: the query asked for exactly this many and reported whatever came
 * back as the total.
 */
const RECORD_LIMIT = 25;

/** Records plus whether the registry had more to give. */
interface QueryOutcome {
  records: WellDatasetRecord[];
  truncated: boolean;
}

async function queryArcGisFeatureServer(
  queryUrl: string,
  fields: ArcGisFieldMap,
  { latitude, longitude, radiusMeters = DEFAULT_RADIUS_METERS }: WellLookupQuery
): Promise<QueryOutcome> {
  const outFields = [fields.id, fields.latitude, fields.longitude, fields.city, fields.county]
    .filter(Boolean)
    .join(',');

  const features = await queryArcGis({
    url: queryUrl,
    label: 'Well registry lookup',
    outFields,
    returnGeometry: fields.useGeometry === true,
    resultRecordCount: RECORD_LIMIT + 1,
    nearPoint: { latitude, longitude, distanceMeters: radiusMeters },
  });

  const records = features.map((f) => {
    const a = f.attributes;
    /*
     * Layers that expose no lat/lng attributes are read from the feature's own
     * point geometry instead. The narrowing matters now that geometry is a
     * union: a well layer answering with a polygon would silently produce
     * `undefined` coordinates without it, which reads downstream as "record
     * with no position" rather than "this layer is not what we think it is".
     */
    const point = isEsriPoint(f.geometry) ? f.geometry : undefined;
    const lat = fields.useGeometry
      ? point?.y
      : typeof a[fields.latitude!] === 'number'
        ? (a[fields.latitude!] as number)
        : undefined;
    const lng = fields.useGeometry
      ? point?.x
      : typeof a[fields.longitude!] === 'number'
        ? (a[fields.longitude!] as number)
        : undefined;
    return {
      id: String(a[fields.id] ?? ''),
      city: fields.city && typeof a[fields.city] === 'string' ? (a[fields.city] as string) : undefined,
      county: fields.county && typeof a[fields.county] === 'string' ? (a[fields.county] as string) : undefined,
      latitude: lat,
      longitude: lng,
      distanceMeters:
        lat !== undefined && lng !== undefined
          ? Math.round(haversineMeters(latitude, longitude, lat, lng))
          : undefined,
    };
  });

  records.sort((a, b) => (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity));

  /*
   * Sort BEFORE trimming, so the records kept are the nearest ones rather than
   * whatever order the server happened to return. The extra row we asked for
   * is the evidence of truncation; it is not part of the answer.
   */
  const truncated = records.length > RECORD_LIMIT;
  return { records: truncated ? records.slice(0, RECORD_LIMIT) : records, truncated };
}

/**
 * California DWR "Online System for Well Completion Reports" (OSWCR), served via the
 * public ArcGIS FeatureServer. Most records are only spatially registered to the center
 * of a 1x1 mile PLSS section, not a parcel — treat matches as "a well was reported nearby",
 * not confirmation on this exact parcel.
 */
export const caOswcrProvider: WellDatasetProvider = {
  key: 'ca_oswcr',
  name: 'California DWR — Well Completion Reports (OSWCR)',
  region: 'California, USA',
  /*
   * Section scale. The layer carries Township/Range/Section and MTRS alongside
   * the coordinate, and DWR positions many records at the section centroid —
   * up to about a mile from the wellhead. Containment is refused for this
   * provider's coordinates.
   *
   * It does, however, publish APN, which is why refusing the geometry test does
   * not make this provider useless for the on-parcel question. It is the one
   * registry that can answer it outright.
   */
  accuracy: 'section_scale',
  publishesParcelId: true,
  async lookup(query) {
    const { records, truncated } = await queryArcGisFeatureServer(
      'https://gis.water.ca.gov/arcgis/rest/services/Environment/i07_WellCompletionReports/FeatureServer/0/query',
      { id: 'OBJECTID', latitude: 'DecimalLatitude', longitude: 'DecimalLongitude', city: 'City', county: 'CountyName' },
      query
    );
    return {
      truncated,
      source: caOswcrProvider.name,
      matched: records.length > 0,
      recordCount: records.length,
      records,
      caveat:
        'CA OSWCR records are spatially approximate (often centered on a 1-mile PLSS section), ' +
        'so a match indicates a reported well nearby, not confirmation on this exact parcel.',
    };
  },
};

/**
 * South Florida Water Management District's DBHYDRO well/borehole inventory, served via
 * a public ArcGIS FeatureServer. IMPORTANT: this only covers SFWMD's jurisdiction (roughly
 * Miami-Dade/Broward/Palm Beach and neighboring counties) — it does NOT cover the Tampa
 * Bay area (Pinellas/Hillsborough, under SWFWMD) or the rest of Florida's four other water
 * management districts, which maintain separate, less API-friendly systems.
 */
export const flSfwmdProvider: WellDatasetProvider = {
  key: 'fl_sfwmd',
  name: 'South Florida WMD — DBHYDRO Wells & Boreholes',
  region: 'South Florida, USA (SFWMD district only)',
  /*
   * Section scale, conservatively. DBHYDRO is a monitoring-station inventory
   * rather than a parcel-referenced well register: stations carry LAT_DD/LON_DD
   * with no published positional accuracy and no parcel identifier, and the
   * network mixes surveyed monitoring wells with far coarser historical
   * entries. With nothing in the payload to distinguish them, the safe class is
   * the one that refuses to assert containment.
   */
  accuracy: 'section_scale',
  publishesParcelId: false,
  async lookup(query) {
    const { records, truncated } = await queryArcGisFeatureServer(
      'https://services1.arcgis.com/sDAPyc2rGRn7vf9B/arcgis/rest/services/DBHydro_Wells_and_Boreholes/FeatureServer/0/query',
      { id: 'STATION', latitude: 'LAT_DD', longitude: 'LON_DD', county: 'COUNTY' },
      query
    );
    return {
      truncated,
      source: flSfwmdProvider.name,
      matched: records.length > 0,
      recordCount: records.length,
      records,
      caveat:
        'Only covers the South Florida Water Management District (roughly Miami-Dade/Broward/' +
        'Palm Beach and nearby counties). A "no records" result for a Tampa Bay/Pinellas or ' +
        'North/Central Florida address means this district has no data there, not that no well exists.',
    };
  },
};

/**
 * British Columbia's GWELLS (Groundwater Wells and Aquifers) registry — a real public
 * REST API, bounding-box queried. Covers BC only; other Canadian provinces/territories
 * (Ontario's WWIS, Alberta, Quebec, etc.) run separate systems with no unified national
 * query API, so "Canada" support here means BC specifically.
 */
export const bcGwellsProvider: WellDatasetProvider = {
  key: 'bc_gwells',
  name: 'British Columbia — GWELLS Groundwater Wells Registry',
  region: 'British Columbia, Canada',
  /*
   * Driller report. GWELLS positions wells from the submitted well report and
   * publishes `coordinate_acquisition_code` per record, so accuracy varies from
   * surveyed GPS to a description transcribed off a map. The wider buffer for
   * this class exists for exactly that spread.
   *
   * It also publishes `legal_pid`, BC's parcel identifier — so like CA it can
   * answer the parcel question directly when the property record carries a PID.
   */
  accuracy: 'driller_report',
  publishesParcelId: true,
  async lookup({ latitude, longitude, radiusMeters = DEFAULT_RADIUS_METERS }: WellLookupQuery): Promise<WellDatasetMatch> {
    // ~1 degree latitude ≈ 111km; longitude degrees shrink with cos(latitude).
    const dLat = radiusMeters / 111_000;
    const dLng = radiusMeters / (111_000 * Math.cos((latitude * Math.PI) / 180) || 1);

    const params = new URLSearchParams({
      sw_lat: String(latitude - dLat),
      sw_long: String(longitude - dLng),
      ne_lat: String(latitude + dLat),
      ne_long: String(longitude + dLng),
      limit: String(RECORD_LIMIT),
    });

    let json: { results?: Record<string, unknown>[]; count?: number };
    try {
      const res = await fetchWithTimeout(
        `https://apps.nrs.gov.bc.ca/gwells/api/v2/wells?${params.toString()}`,
        'Well registry lookup'
      );
      if (!res.ok) throw new Error(`request failed: ${res.status}`);
      json = await res.json();
    } catch (err) {
      const message = (err as Error).message;
      throw new Error(
        message.includes('timed out') ? message : `Well dataset lookup failed (${message}).`
      );
    }

    const records: WellDatasetRecord[] = (json.results ?? []).map((r) => {
      const lat = typeof r.latitude === 'number' ? r.latitude : undefined;
      const lng = typeof r.longitude === 'number' ? r.longitude : undefined;
      return {
        id: String(r.well_tag_number ?? ''),
        city: typeof r.city === 'string' ? r.city : undefined,
        latitude: lat,
        longitude: lng,
        distanceMeters:
          lat !== undefined && lng !== undefined
            ? Math.round(haversineMeters(latitude, longitude, lat, lng))
            : undefined,
      };
    });
    records.sort((a, b) => (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity));

    /*
     * GWELLS is the one provider that reports a true total, and it was being
     * read into the response type and then discarded. Use it rather than
     * inferring from the page size — it is the better answer.
     */
    const total = typeof json.count === 'number' ? json.count : records.length;

    return {
      truncated: total > records.length,
      source: bcGwellsProvider.name,
      matched: records.length > 0,
      recordCount: records.length,
      records,
      caveat:
        'Covers British Columbia only — other Canadian provinces/territories maintain separate ' +
        'well registries with no unified national query API.',
    };
  },
};

/**
 * Ontario's Water Well Information System (WWIS) — well completion records submitted by
 * licensed well contractors under Regulation 903, republished as a public ArcGIS
 * FeatureServer. Covers Ontario, including Oshawa/Durham Region.
 */
export const ontarioWwisProvider: WellDatasetProvider = {
  key: 'on_wwis',
  name: 'Ontario — Water Well Information System (WWIS)',
  region: 'Ontario, Canada',
  /*
   * Driller report — self-reported under Regulation 903, located to whatever
   * accuracy the contractor recorded.
   *
   * Worth knowing when reading a determination from this provider: it is the
   * thinnest of the five. The layer publishes seven fields in total
   * (BOREHOLEID, WELL_ID, COMPLETED, DEPTH, DP_BEDROCK, STATIC_LEV and the
   * geometry) — no status, no use type, no parcel identifier, and no per-record
   * accuracy field. So unlike BC, a record here cannot be downgraded on its own
   * evidence and cannot fall back to a parcel-id match.
   */
  accuracy: 'driller_report',
  publishesParcelId: false,
  async lookup(query) {
    const { records, truncated } = await queryArcGisFeatureServer(
      'https://services.arcgis.com/QI0dObYawrKkuwDp/arcgis/rest/services/Ontario_Wells/FeatureServer/0/query',
      { id: 'WELL_ID', useGeometry: true },
      query
    );
    return {
      truncated,
      source: ontarioWwisProvider.name,
      matched: records.length > 0,
      recordCount: records.length,
      records,
      caveat:
        'WWIS records are self-reported by well contractors and located to the accuracy the ' +
        'driller recorded — treat a match as "a well was reported nearby", not a surveyed parcel location.',
    };
  },
};

/**
 * New York State DEC's registered water well completion reports, served via a public
 * ArcGIS FeatureServer. NYSDEC notes locations are "generally accurate to the parcel
 * scale" but data collection only began in April 2000, so older wells may be absent.
 */
export const nyDecProvider: WellDatasetProvider = {
  key: 'ny_dec',
  name: 'New York State DEC — Water Wells',
  region: 'New York, USA',
  /*
   * Parcel scale — the only one of the five. NYSDEC states its locations are
   * "generally accurate to the parcel scale", so this is the provider whose
   * coordinates a containment test is actually entitled to trust, and it gets
   * the tightest boundary buffer.
   *
   * The trade is coverage, not precision: reporting began in April 2000, so a
   * clean result here means "no well registered since 2000", which is why a
   * negative from this provider still carries its caveat.
   */
  accuracy: 'parcel_scale',
  publishesParcelId: false,
  async lookup(query) {
    const { records, truncated } = await queryArcGisFeatureServer(
      'https://services6.arcgis.com/DZHaqZm9cxOD4CWM/arcgis/rest/services/Water_Wells/FeatureServer/28/query',
      { id: 'OBJECTID', county: 'COUNTY', useGeometry: true },
      query
    );
    return {
      truncated,
      source: nyDecProvider.name,
      matched: records.length > 0,
      recordCount: records.length,
      records,
      caveat:
        'NYSDEC well completion reporting began April 2000 — wells drilled earlier may not appear ' +
        'even if a well genuinely exists on the parcel.',
    };
  },
};

export type WellProviderKey = 'ca_oswcr' | 'fl_sfwmd' | 'bc_gwells' | 'on_wwis' | 'ny_dec';

/*
 * `Readonly<Record<WellProviderKey, …>>` rather than `Record<string, …>`, so a
 * key added to the union without a row here is a compile error rather than a
 * runtime `undefined` — the same discipline aerialProviders and integrations
 * already use.
 */
export const wellDatasetProviders: Readonly<Record<WellProviderKey, WellDatasetProvider>> = {
  ca_oswcr: caOswcrProvider,
  fl_sfwmd: flSfwmdProvider,
  bc_gwells: bcGwellsProvider,
  on_wwis: ontarioWwisProvider,
  ny_dec: nyDecProvider,
};

/** The registry queried when a record names one this build does not have. */
export const DEFAULT_WELL_PROVIDER_KEY: WellProviderKey = 'ca_oswcr';

export function isWellProviderKey(value: string): value is WellProviderKey {
  return Object.prototype.hasOwnProperty.call(wellDatasetProviders, value);
}

/**
 * Resolves a provider key that came from OUTSIDE this module.
 *
 * `PropertyRecord.wellProviderKey` and `Dataset.wellProviderKey` are plain
 * strings carried in from an imported spreadsheet, so nothing guarantees they
 * name a registry that exists. Indexing the registry directly with one turned
 * a typo in a customer's file into `Cannot read properties of undefined` on the
 * assessment run — a crash, on the screen where an inspector is working.
 *
 * Falling back is the right failure here rather than throwing: a wrong registry
 * is visible and correctable in the UI, and `matchProviderKey` already drives a
 * "checked against a different registry" caveat. Silently wrong would not be
 * acceptable, so it warns.
 */
export function resolveWellProvider(key: string): WellDatasetProvider {
  if (isWellProviderKey(key)) return wellDatasetProviders[key];
  console.warn(
    `[cross-connect] Unknown well registry “${key}”. Falling back to ` +
      `${wellDatasetProviders[DEFAULT_WELL_PROVIDER_KEY].name}. ` +
      `Valid keys are "${Object.keys(wellDatasetProviders).join('", "')}".`
  );
  return wellDatasetProviders[DEFAULT_WELL_PROVIDER_KEY];
}
