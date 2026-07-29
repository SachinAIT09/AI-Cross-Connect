import type { WellDatasetMatch, WellDatasetRecord } from '../types/assessment';
import { fetchWithTimeout } from './geocode';

export interface WellLookupQuery {
  latitude: number;
  longitude: number;
  radiusMeters?: number;
}

export interface WellDatasetProvider {
  key: string;
  name: string;
  region: string;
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

async function queryArcGisFeatureServer(
  queryUrl: string,
  fields: ArcGisFieldMap,
  { latitude, longitude, radiusMeters = 1609 }: WellLookupQuery
): Promise<WellDatasetRecord[]> {
  const outFields = [fields.id, fields.latitude, fields.longitude, fields.city, fields.county]
    .filter(Boolean)
    .join(',');

  const params = new URLSearchParams({
    f: 'json',
    geometry: `${longitude},${latitude}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    outSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    distance: String(radiusMeters),
    units: 'esriSRUnit_Meter',
    outFields,
    returnGeometry: fields.useGeometry ? 'true' : 'false',
    resultRecordCount: '25',
  });

  let json: {
    features?: { attributes: Record<string, unknown>; geometry?: { x: number; y: number } }[];
    error?: unknown;
  };
  try {
    const res = await fetchWithTimeout(`${queryUrl}?${params.toString()}`, 'Well registry lookup');
    if (!res.ok) throw new Error(`request failed: ${res.status}`);
    json = await res.json();
  } catch (err) {
    const message = (err as Error).message;
    throw new Error(
      message.includes('timed out') ? message : `Well dataset lookup failed (${message}).`
    );
  }
  if (json.error) {
    throw new Error(`Well dataset lookup returned an error: ${JSON.stringify(json.error)}`);
  }

  const records = (json.features ?? []).map((f) => {
    const a = f.attributes;
    const lat = fields.useGeometry
      ? f.geometry?.y
      : typeof a[fields.latitude!] === 'number'
        ? (a[fields.latitude!] as number)
        : undefined;
    const lng = fields.useGeometry
      ? f.geometry?.x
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
  return records;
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
  async lookup(query) {
    const records = await queryArcGisFeatureServer(
      'https://gis.water.ca.gov/arcgis/rest/services/Environment/i07_WellCompletionReports/FeatureServer/0/query',
      { id: 'OBJECTID', latitude: 'DecimalLatitude', longitude: 'DecimalLongitude', city: 'City', county: 'CountyName' },
      query
    );
    return {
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
  async lookup(query) {
    const records = await queryArcGisFeatureServer(
      'https://services1.arcgis.com/sDAPyc2rGRn7vf9B/arcgis/rest/services/DBHydro_Wells_and_Boreholes/FeatureServer/0/query',
      { id: 'STATION', latitude: 'LAT_DD', longitude: 'LON_DD', county: 'COUNTY' },
      query
    );
    return {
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
  async lookup({ latitude, longitude, radiusMeters = 1609 }: WellLookupQuery): Promise<WellDatasetMatch> {
    // ~1 degree latitude ≈ 111km; longitude degrees shrink with cos(latitude).
    const dLat = radiusMeters / 111_000;
    const dLng = radiusMeters / (111_000 * Math.cos((latitude * Math.PI) / 180) || 1);

    const params = new URLSearchParams({
      sw_lat: String(latitude - dLat),
      sw_long: String(longitude - dLng),
      ne_lat: String(latitude + dLat),
      ne_long: String(longitude + dLng),
      limit: '25',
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

    return {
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
  async lookup(query) {
    const records = await queryArcGisFeatureServer(
      'https://services.arcgis.com/QI0dObYawrKkuwDp/arcgis/rest/services/Ontario_Wells/FeatureServer/0/query',
      { id: 'WELL_ID', useGeometry: true },
      query
    );
    return {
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
  async lookup(query) {
    const records = await queryArcGisFeatureServer(
      'https://services6.arcgis.com/DZHaqZm9cxOD4CWM/arcgis/rest/services/Water_Wells/FeatureServer/28/query',
      { id: 'OBJECTID', county: 'COUNTY', useGeometry: true },
      query
    );
    return {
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

export const wellDatasetProviders: Record<string, WellDatasetProvider> = {
  ca_oswcr: caOswcrProvider,
  fl_sfwmd: flSfwmdProvider,
  bc_gwells: bcGwellsProvider,
  on_wwis: ontarioWwisProvider,
  ny_dec: nyDecProvider,
};
