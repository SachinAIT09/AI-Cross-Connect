import { fetchWithTimeout } from './http';

/**
 * Shared ArcGIS FeatureServer query layer.
 *
 * Lifted out of wellDataset.ts, where it was welded to one shape of question:
 * the output geometry was typed `{ x, y }`, so a response could only ever be a
 * point, and the only supported filter was a distance buffer around a
 * coordinate. Parcel boundaries need the two things that excludes — polygon
 * geometry out, and an attribute query by parcel number in.
 *
 * The five well providers keep byte-identical request parameters. Everything
 * here is transport and shape; no domain knowledge about wells or parcels.
 */

/** A point feature's geometry, in the layer's output spatial reference. */
export interface EsriPointGeometry {
  x: number;
  y: number;
}

/**
 * A polygon feature's geometry.
 *
 * `rings` is FLAT — outer rings and holes arrive in one array with no nesting,
 * distinguished only by winding order (Esri: clockwise is an outer ring,
 * counter-clockwise is a hole). Multi-part parcels — split lots, a driveway
 * parcel across a road — are simply more rings in the same array. Untangling
 * that is deliberately NOT done here; it is a geometry concern, handled where
 * containment is computed.
 */
export interface EsriPolygonGeometry {
  rings: number[][][];
}

export type EsriGeometry = EsriPointGeometry | EsriPolygonGeometry;

export function isEsriPolygon(geometry: EsriGeometry | undefined): geometry is EsriPolygonGeometry {
  return geometry !== undefined && Array.isArray((geometry as EsriPolygonGeometry).rings);
}

export function isEsriPoint(geometry: EsriGeometry | undefined): geometry is EsriPointGeometry {
  return (
    geometry !== undefined &&
    typeof (geometry as EsriPointGeometry).x === 'number' &&
    typeof (geometry as EsriPointGeometry).y === 'number'
  );
}

export interface EsriFeature {
  attributes: Record<string, unknown>;
  geometry?: EsriGeometry;
}

/**
 * A spatial filter: everything intersecting a buffer around a coordinate.
 *
 * The INPUT geometry is a point in both use cases here — wells within a mile of
 * the property, and the parcel containing the property's coordinate — so the
 * request geometry stays `esriGeometryPoint`. What changed is that the RESPONSE
 * is no longer assumed to be one.
 */
export interface ArcGisNearPoint {
  latitude: number;
  longitude: number;
  /** 0 asks for a pure intersection with no buffer — used for parcel lookup. */
  distanceMeters: number;
}

export interface ArcGisQuerySpec {
  url: string;
  /** Human-readable, used verbatim in error messages shown to an inspector. */
  label: string;
  outFields: string;
  returnGeometry: boolean;
  resultRecordCount?: number;
  nearPoint?: ArcGisNearPoint;
  /**
   * Attribute filter, already quoted and escaped by the caller. Combined with
   * `nearPoint` when both are present; ArcGIS ANDs them.
   */
  where?: string;
}

/**
 * Escapes a value for use inside a SQL string literal in a `where` clause.
 *
 * Parcel numbers come from imported customer spreadsheets, so they are not
 * trusted input. A stray apostrophe would otherwise produce a malformed query
 * at best, and the FeatureServer equivalent of an injection at worst.
 */
export function quoteSqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export async function queryArcGis(spec: ArcGisQuerySpec): Promise<EsriFeature[]> {
  const params = new URLSearchParams({ f: 'json' });

  if (spec.nearPoint) {
    params.set('geometry', `${spec.nearPoint.longitude},${spec.nearPoint.latitude}`);
    params.set('geometryType', 'esriGeometryPoint');
    params.set('inSR', '4326');
    params.set('outSR', '4326');
    params.set('spatialRel', 'esriSpatialRelIntersects');
    params.set('distance', String(spec.nearPoint.distanceMeters));
    params.set('units', 'esriSRUnit_Meter');
  } else {
    // No spatial filter: the output SR still has to be pinned, or the service
    // answers in its own projection and every coordinate read is wrong.
    params.set('outSR', '4326');
  }

  if (spec.where) params.set('where', spec.where);
  params.set('outFields', spec.outFields);
  params.set('returnGeometry', spec.returnGeometry ? 'true' : 'false');
  if (spec.resultRecordCount !== undefined) {
    params.set('resultRecordCount', String(spec.resultRecordCount));
  }

  let json: { features?: EsriFeature[]; error?: unknown };
  try {
    const res = await fetchWithTimeout(`${spec.url}?${params.toString()}`, spec.label);
    if (!res.ok) throw new Error(`request failed: ${res.status}`);
    json = await res.json();
  } catch (err) {
    const message = (err as Error).message;
    // The timeout message is already written for a human; anything else needs
    // wrapping so the caller's label is what an inspector sees.
    throw new Error(message.includes('timed out') ? message : `${spec.label} failed (${message}).`);
  }

  /*
   * A FeatureServer answers HTTP 200 with an error object in the body when a
   * field name is wrong or a layer has been retired. Treating that as an empty
   * result would report "no records" for a query that never ran.
   */
  if (json.error) {
    throw new Error(`${spec.label} returned an error: ${JSON.stringify(json.error)}`);
  }

  return json.features ?? [];
}
