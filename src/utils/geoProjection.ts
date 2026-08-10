import type { MultiPolygonCoordinates, Position } from '../services/parcelDataset';

/**
 * Metric geometry at parcel scale.
 *
 * Distances here are all "how far is this well from that boundary", over spans
 * of metres to a few hundred metres. Over that range a local equirectangular
 * frame — flatten the earth around the point of interest, using the true
 * metres-per-degree at that latitude — is accurate to well under a centimetre,
 * which is orders of magnitude finer than the coordinates being compared.
 *
 * This is hand-rolled where the containment test is not, and the split is
 * deliberate. Ring winding, hole grouping and on-edge predicates are subtle and
 * fail silently, so those use libraries. Point-to-segment distance in a local
 * frame is a dot product and a clamp; pulling in a projection stack for it would
 * add six packages to avoid fifteen lines with no ambiguity in them.
 */

const DEG = Math.PI / 180;

/**
 * Length of one degree of latitude at this latitude, in metres.
 *
 * The series terms matter less than the fact that this is not a constant: the
 * naive 111 320 figure is a degree of longitude at the equator, and using it
 * for latitude introduces a systematic north-south error.
 */
export function metersPerDegreeLat(latDeg: number): number {
  const p = latDeg * DEG;
  return 111132.92 - 559.82 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p) - 0.0023 * Math.cos(6 * p);
}

/** Length of one degree of longitude at this latitude, in metres. */
export function metersPerDegreeLng(latDeg: number): number {
  const p = latDeg * DEG;
  return 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p) + 0.118 * Math.cos(5 * p);
}

export interface LocalFrame {
  /** GeoJSON [lng, lat] -> local metres [east, north] relative to the origin. */
  project(position: Position): readonly [number, number];
}

/**
 * A metric frame centred on the point being tested.
 *
 * Centring on the WELL rather than the parcel keeps the point at the origin, so
 * the scale factors are exactly right where precision matters most and degrade
 * harmlessly at the far edge of the parcel.
 */
export function makeLocalFrame(originLat: number, originLng: number): LocalFrame {
  const mLat = metersPerDegreeLat(originLat);
  const mLng = metersPerDegreeLng(originLat);
  return {
    project([lng, lat]) {
      return [(lng - originLng) * mLng, (lat - originLat) * mLat] as const;
    },
  };
}

/** Shortest distance from the origin to the segment ab, both in local metres. */
function originToSegment(
  a: readonly [number, number],
  b: readonly [number, number]
): number {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const lenSq = abx * abx + aby * aby;
  // Degenerate segment (repeated vertex) — distance to the point itself.
  if (lenSq === 0) return Math.hypot(a[0], a[1]);
  // Projection of (origin - a) onto ab, clamped to the segment.
  let t = -(a[0] * abx + a[1] * aby) / lenSq;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(a[0] + t * abx, a[1] + t * aby);
}

/**
 * Shortest distance in metres from a point to the nearest parcel boundary.
 *
 * Every ring counts, holes included: a well inside the doughnut hole of a
 * parcel is outside the parcel, and its nearest boundary is the hole's edge.
 * Multi-part parcels are handled by the same loop — the nearest edge of any
 * part is the answer.
 *
 * Returns Infinity for empty geometry, so a caller that forgets to check gets
 * an obviously-wrong number rather than a plausible zero.
 */
export function distanceToBoundaryMeters(
  point: Position,
  polygons: MultiPolygonCoordinates
): number {
  const frame = makeLocalFrame(point[1], point[0]);
  let best = Infinity;

  for (const rings of polygons) {
    for (const ring of rings) {
      if (ring.length < 2) continue;
      let previous = frame.project(ring[0]);
      for (let i = 1; i < ring.length; i += 1) {
        const current = frame.project(ring[i]);
        const d = originToSegment(previous, current);
        if (d < best) best = d;
        previous = current;
      }
    }
  }

  return best;
}
