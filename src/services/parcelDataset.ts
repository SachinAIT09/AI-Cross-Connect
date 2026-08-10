import { arcgisToGeoJSON } from '@terraformer/arcgis';
import type { EsriPolygonGeometry } from './arcgis';
import { isEsriPolygon, quoteSqlLiteral, queryArcGis } from './arcgis';

/**
 * Parcel boundaries, so "is this well ON the property?" can be answered.
 *
 * A SIBLING of wellDataset.ts, deliberately not an extension of it. A well
 * lookup takes a coordinate and returns N scored points; a parcel lookup takes
 * an address or parcel number and returns ONE polygon. `WellDatasetProvider`
 * cannot express either half of that, and forcing it to would have made a
 * parcel export itself as a well match.
 *
 * WHAT LIMITS COVERAGE, AND WHY IT IS NOT A BUG. This app is a browser SPA with
 * no backend, so every request is a cross-origin fetch that the remote server
 * must consent to. ArcGIS Online-hosted layers (services*.arcgis.com) send the
 * CORS headers; a great many county-hosted assessor servers do not, and without
 * a backend there is nothing to proxy through. Coverage is therefore partial by
 * construction, which is exactly why `no_provider` and `not_found` are typed
 * results rather than exceptions: not knowing is a normal answer here, and it
 * has to travel intact rather than being flattened into "no well".
 */

/** [longitude, latitude] — GeoJSON axis order, not the lat/lng used elsewhere. */
export type Position = [number, number];
/** First ring is the outer boundary; any others are holes. */
export type PolygonRings = Position[][];
/** Every parcel is normalised to this, so a split lot needs no special case. */
export type MultiPolygonCoordinates = PolygonRings[];

export interface ParcelBoundary {
  /** Always MultiPolygon-shaped, even for a single-ring parcel. */
  geometry: MultiPolygonCoordinates;
  apn: string | null;
  address: string | null;
  provider: string;
  /** The query that produced this, so the determination can be re-run. */
  sourceUrl: string;
  fetchedAt: string;
  crs: string;
}

export type ParcelLookupResult =
  | { kind: 'found'; parcel: ParcelBoundary }
  /** A provider covers this location but holds no parcel at it. */
  | { kind: 'not_found'; provider: string }
  /** No parcel source is configured for this jurisdiction. */
  | { kind: 'no_provider' }
  /** The provider was reached and failed. Distinct from holding no parcel. */
  | { kind: 'error'; provider: string; message: string };

export interface ParcelLookupQuery {
  /** Preferred when the assessor supports it — an exact key beats a point hit. */
  apn?: string | null;
  latitude: number;
  longitude: number;
}

interface GeographicBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export interface ParcelProvider {
  key: ParcelProviderKey;
  name: string;
  region: string;
  /** Cheap rejection before any network call. */
  bounds: GeographicBounds;
  /** Whether `apn` is worth sending. False providers ignore it. */
  supportsApnQuery: boolean;
  getParcel(query: ParcelLookupQuery): Promise<ParcelLookupResult>;
}

function within(bounds: GeographicBounds, latitude: number, longitude: number): boolean {
  return (
    latitude >= bounds.minLat &&
    latitude <= bounds.maxLat &&
    longitude >= bounds.minLng &&
    longitude <= bounds.maxLng
  );
}

/**
 * Esri rings -> GeoJSON MultiPolygon.
 *
 * Not hand-rolled, and the reason is specific. ArcGIS returns rings as ONE flat
 * array in which outer rings and holes are distinguished only by winding
 * direction (clockwise is outer), and holes then have to be associated with the
 * ring that contains them. A multi-part parcel — a split lot, or a strip across
 * a road — is simply more rings in that same array. Getting the winding or the
 * hole-grouping wrong produces a plausible polygon that is quietly the wrong
 * shape, and the failure only shows up on irregular parcels, which are exactly
 * the ones a boundary question gets asked about.
 */
function toMultiPolygon(geometry: EsriPolygonGeometry): MultiPolygonCoordinates | null {
  const geojson = arcgisToGeoJSON(geometry as unknown as Parameters<typeof arcgisToGeoJSON>[0]) as {
    type?: string;
    coordinates?: unknown;
  };
  if (geojson.type === 'MultiPolygon') return geojson.coordinates as MultiPolygonCoordinates;
  if (geojson.type === 'Polygon') return [geojson.coordinates as PolygonRings];
  return null;
}

interface ArcGisParcelConfig {
  key: ParcelProviderKey;
  name: string;
  region: string;
  queryUrl: string;
  bounds: GeographicBounds;
  fields: {
    apn: string;
    address?: string;
  };
  /** Null disables APN lookup for providers whose key field is unusable. */
  apnField: string | null;
}

/**
 * Builds a provider over an ArcGIS parcel layer.
 *
 * Factory rather than five hand-written objects, because every assessor layer
 * differs only in URL, field names and extent. The two-strategy lookup is the
 * part worth reading.
 */
function arcgisParcelProvider(config: ArcGisParcelConfig): ParcelProvider {
  const outFields = [config.fields.apn, config.fields.address].filter(Boolean).join(',');

  const readParcel = (
    attributes: Record<string, unknown>,
    geometry: EsriPolygonGeometry,
    sourceUrl: string
  ): ParcelBoundary | null => {
    const rings = toMultiPolygon(geometry);
    if (!rings || rings.length === 0) return null;
    const apnValue = attributes[config.fields.apn];
    const addressValue = config.fields.address ? attributes[config.fields.address] : undefined;
    return {
      geometry: rings,
      apn: typeof apnValue === 'string' && apnValue.trim() ? apnValue.trim() : null,
      address: typeof addressValue === 'string' && addressValue.trim() ? addressValue.trim() : null,
      provider: config.name,
      sourceUrl,
      fetchedAt: new Date().toISOString(),
      crs: 'EPSG:4326',
    };
  };

  return {
    key: config.key,
    name: config.name,
    region: config.region,
    bounds: config.bounds,
    supportsApnQuery: config.apnField !== null,

    async getParcel(query) {
      const label = `${config.name} parcel lookup`;
      try {
        /*
         * APN first. `PropertyRecord.parcelNumber` has always been carried and
         * never used in a query; where the assessor keys on it, it is a better
         * answer than a point hit, because a geocoded coordinate can land in a
         * road reserve or on the neighbour's side of a shared driveway while
         * the parcel number is unambiguous.
         */
        if (config.apnField && query.apn) {
          const apn = query.apn.trim();
          if (apn) {
            const where = `${config.apnField}=${quoteSqlLiteral(apn)}`;
            const features = await queryArcGis({
              url: config.queryUrl,
              label,
              outFields,
              returnGeometry: true,
              resultRecordCount: 1,
              where,
            });
            const hit = features[0];
            if (hit && isEsriPolygon(hit.geometry)) {
              const parcel = readParcel(
                hit.attributes,
                hit.geometry,
                `${config.queryUrl}?where=${encodeURIComponent(where)}`
              );
              if (parcel) return { kind: 'found', parcel };
            }
            // Fall through to the spatial query: a parcel number that does not
            // match is a stale or differently-formatted record, not a reason to
            // give up on a coordinate we already trust.
          }
        }

        const features = await queryArcGis({
          url: config.queryUrl,
          label,
          outFields,
          returnGeometry: true,
          resultRecordCount: 1,
          where: '1=1',
          nearPoint: { latitude: query.latitude, longitude: query.longitude, distanceMeters: 0 },
        });

        const hit = features[0];
        if (!hit || !isEsriPolygon(hit.geometry)) return { kind: 'not_found', provider: config.name };

        const parcel = readParcel(
          hit.attributes,
          hit.geometry,
          `${config.queryUrl}?geometry=${query.longitude},${query.latitude}`
        );
        return parcel
          ? { kind: 'found', parcel }
          : { kind: 'not_found', provider: config.name };
      } catch (err) {
        /*
         * An unreachable assessor is NOT "no parcel here". Collapsing the two
         * would let a network blip read as a determination, which is the whole
         * failure mode this feature exists to remove one level up.
         */
        return {
          kind: 'error',
          provider: config.name,
          message: err instanceof Error ? err.message : 'Parcel lookup failed',
        };
      }
    },
  };
}

export type ParcelProviderKey = 'ny_nys';

/**
 * New York State's public tax parcel layer.
 *
 * Statewide service, but publication is OPT-IN PER COUNTY — 38 of 62 counties
 * at time of writing, so a New York address outside those returns `not_found`.
 * That is a real answer about coverage, not a failure, and it is why the
 * containment states include `undetermined` as a first-class outcome.
 *
 * `PRINT_KEY` is the assessor's parcel key in the same `9.3-4-6.100` form the
 * property records already carry, which is what makes the APN path usable here.
 */
const nysParcelProvider = arcgisParcelProvider({
  key: 'ny_nys',
  name: 'New York State — Tax Parcels (public)',
  region: 'New York, USA',
  queryUrl:
    'https://services6.arcgis.com/EbVsqZ18sv1kVJ3k/arcgis/rest/services/NYS_Tax_Parcels_Public/FeatureServer/1/query',
  bounds: { minLat: 40.4, maxLat: 45.1, minLng: -79.8, maxLng: -71.8 },
  fields: { apn: 'PRINT_KEY', address: 'PARCEL_ADDR' },
  apnField: 'PRINT_KEY',
});

/*
 * Same `Readonly<Record<Key, Spec>>` discipline as aerialProviders, integrations
 * and wellDatasetProviders: a key added to the union without a row here is a
 * compile error rather than a runtime undefined.
 */
export const parcelProviders: Readonly<Record<ParcelProviderKey, ParcelProvider>> = {
  ny_nys: nysParcelProvider,
};

export const PARCEL_PROVIDER_KEYS: readonly ParcelProviderKey[] = ['ny_nys'];

/** The provider covering this coordinate, or null when none is configured. */
export function resolveParcelProvider(latitude: number, longitude: number): ParcelProvider | null {
  for (const key of PARCEL_PROVIDER_KEYS) {
    const provider = parcelProviders[key];
    if (within(provider.bounds, latitude, longitude)) return provider;
  }
  return null;
}

/**
 * The one entry point. Never throws — every outcome is a typed result, because
 * every one of them means something different to a determination.
 */
export async function lookupParcel(query: ParcelLookupQuery): Promise<ParcelLookupResult> {
  const provider = resolveParcelProvider(query.latitude, query.longitude);
  if (!provider) return { kind: 'no_provider' };
  return provider.getParcel({
    ...query,
    apn: provider.supportsApnQuery ? (query.apn ?? null) : null,
  });
}
