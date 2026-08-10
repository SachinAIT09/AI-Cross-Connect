import pointInPolygon from 'point-in-polygon-hao';
import type { MultiPolygonCoordinates, ParcelLookupResult, Position } from '../services/parcelDataset';
import type {
  GeometricAccuracyClass,
  WellAccuracyClass,
  WellContainmentState,
  WellDeterminationMethod,
} from '../types/wellDetermination';
import { CONTAINMENT_BUFFER_METERS } from '../types/wellDetermination';
import { distanceToBoundaryMeters } from './geoProjection';

/**
 * Is this well on this parcel?
 *
 * Replaces `classifyRelevance`, which answered "is this well within 50 metres of
 * the property's coordinate" and labelled the result `on_parcel`. No distance
 * threshold can answer a containment question: 50m from the front door is the
 * neighbour's garden on a narrow lot and still your own land on a wide one.
 *
 * Two rules give this module its shape.
 *
 * FIRST, a test is only run on a coordinate good enough to support it. A
 * registry that positions wells at the centre of a survey section produces
 * points that are up to a mile from the wellhead; running point-in-polygon on
 * one yields a crisp true/false from an input that cannot justify either. Such
 * records are refused, not computed-then-caveated — and `testContainment` below
 * cannot even be CALLED with one, because its parameter type excludes the class.
 *
 * SECOND, some registries name the parcel outright. That answer never touches
 * the coordinate, so it is not subject to the first rule, and it is kept as its
 * own state so a reader can tell which question was actually answered.
 */

/*
 * The brand.
 *
 * `unique symbol` declared but never exported, so no code outside this module
 * can construct a value of this type — the only way to obtain a verdict is
 * `testContainment`, whose `accuracy` parameter is `GeometricAccuracyClass` and
 * therefore rejects `section_scale` at compile time. That makes the accuracy
 * gate structural rather than a convention a future caller can forget.
 */
declare const verdictBrand: unique symbol;

export interface GeometricVerdict {
  readonly [verdictBrand]: true;
  state: Extract<WellContainmentState, 'on_parcel' | 'ambiguous' | 'off_parcel'>;
  /** The margin applied, from the accuracy class or an explicit override. */
  bufferMeters: number;
  /** Positive inside the parcel, negative outside. */
  signedDistanceMeters: number;
  accuracy: GeometricAccuracyClass;
}

/** True when the point is inside any part of a multi-part parcel. */
function insideAnyPart(point: Position, polygons: MultiPolygonCoordinates): boolean {
  for (const rings of polygons) {
    /*
     * hao returns `0` for a point exactly on an edge. That is neither inside nor
     * outside, and it does not need to be resolved here: a point on the boundary
     * has a boundary distance of zero, so the buffer check below classifies it
     * `ambiguous` regardless of which way this call went.
     */
    if (pointInPolygon(point as unknown as number[], rings) === true) return true;
  }
  return false;
}

/**
 * The geometric test. Callable only with an accuracy class that supports it.
 *
 * `bufferOverride` exists so a deployment can widen or tighten the margin
 * without editing the per-class table; omitted, the class decides.
 */
export function testContainment(
  point: Position,
  polygons: MultiPolygonCoordinates,
  accuracy: GeometricAccuracyClass,
  bufferOverride?: number
): GeometricVerdict {
  const bufferMeters = bufferOverride ?? CONTAINMENT_BUFFER_METERS[accuracy];
  const inside = insideAnyPart(point, polygons);
  const distance = distanceToBoundaryMeters(point, polygons);
  const signedDistanceMeters = inside ? distance : -distance;

  /*
   * The buffer is applied to the DISTANCE FROM THE BOUNDARY, not to the parcel.
   * A well 2m inside the line and one 2m outside it are equally unresolvable
   * when the coordinate itself could be off by tens of metres, and both must
   * reach a human rather than being decided by which side of the line the
   * arithmetic happened to fall on.
   */
  const state = distance <= bufferMeters ? 'ambiguous' : inside ? 'on_parcel' : 'off_parcel';

  return { state, bufferMeters, signedDistanceMeters, accuracy } as GeometricVerdict;
}

/** Accuracy classes a geometric test may be run against. */
export function supportsGeometry(accuracy: WellAccuracyClass): accuracy is GeometricAccuracyClass {
  return accuracy !== 'section_scale';
}

/**
 * Normalises a parcel identifier for comparison.
 *
 * Property records carry the assessor's key with a human prefix — `APN
 * 478-221-014`, `SBL 165.-1-42.112`, `PID 018-442-901` — while a registry
 * publishes the bare key. Only the prefix and surrounding whitespace are
 * removed. Punctuation is NOT stripped: in `9.3-4-6.100` the dots and dashes
 * are part of the key, and flattening them would let distinct parcels collide,
 * which is a false positive on the single most consequential assertion this
 * module makes.
 */
export function normaliseParcelId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const stripped = raw
    .trim()
    .replace(/^(APN|SBL|PID|PCN|ROLL|PARCEL(\s+(NO|NUMBER))?)[\s.:#-]*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
  return stripped.length > 0 ? stripped : null;
}

export function parcelIdsMatch(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  const left = normaliseParcelId(a);
  const right = normaliseParcelId(b);
  return left !== null && right !== null && left === right;
}

export interface ContainmentDecision {
  state: WellContainmentState;
  method: WellDeterminationMethod;
  bufferMeters: number | null;
  boundaryDistanceMeters: number | null;
  /** Populated only when the state is `undetermined`. */
  reason: string | null;
}

export interface ContainmentInput {
  wellLatitude: number | undefined;
  wellLongitude: number | undefined;
  /** The registry's own parcel identifier for this well, when it publishes one. */
  wellParcelId: string | null | undefined;
  /** The parcel identifier on the property record being assessed. */
  propertyParcelId: string | null | undefined;
  accuracy: WellAccuracyClass;
  parcel: ParcelLookupResult;
  bufferOverride?: number;
}

/**
 * One well against one parcel, resolved to a state and a reason.
 *
 * The order of the checks is the design. The parcel-identifier match is tried
 * FIRST and independently of everything else, because when a registry names the
 * parcel it is a better answer than any geometry we could compute — and it
 * remains available when the coordinate is too coarse to test, which is the
 * common case for California.
 */
export function decideContainment(input: ContainmentInput): ContainmentDecision {
  if (parcelIdsMatch(input.wellParcelId, input.propertyParcelId)) {
    return {
      state: 'on_parcel_by_apn',
      method: 'apn',
      bufferMeters: null,
      boundaryDistanceMeters: null,
      reason: null,
    };
  }

  if (!supportsGeometry(input.accuracy)) {
    return {
      state: 'undetermined',
      method: 'refused',
      bufferMeters: null,
      boundaryDistanceMeters: null,
      reason:
        'This registry positions records to the survey section rather than the wellhead, so it cannot place a well on a specific parcel.',
    };
  }

  if (input.wellLatitude === undefined || input.wellLongitude === undefined) {
    return {
      state: 'undetermined',
      method: 'unavailable',
      bufferMeters: null,
      boundaryDistanceMeters: null,
      reason: 'The registry record carries no coordinate.',
    };
  }

  if (input.parcel.kind !== 'found') {
    return {
      state: 'undetermined',
      method: 'unavailable',
      bufferMeters: null,
      boundaryDistanceMeters: null,
      reason: parcelUnavailableReason(input.parcel),
    };
  }

  const verdict = testContainment(
    [input.wellLongitude, input.wellLatitude],
    input.parcel.parcel.geometry,
    input.accuracy,
    input.bufferOverride
  );

  return {
    state: verdict.state,
    method: 'geometry',
    bufferMeters: verdict.bufferMeters,
    boundaryDistanceMeters: verdict.signedDistanceMeters,
    reason: null,
  };
}

/** Why no boundary was available — the three causes are not interchangeable. */
function parcelUnavailableReason(parcel: ParcelLookupResult): string {
  switch (parcel.kind) {
    case 'no_provider':
      return 'No parcel boundary source is available for this jurisdiction.';
    case 'not_found':
      return `${parcel.provider} holds no parcel boundary at this location.`;
    case 'error':
      return `${parcel.provider} could not be reached (${parcel.message}).`;
    default:
      return 'No parcel boundary was available.';
  }
}
