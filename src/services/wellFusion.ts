import type { WellDatasetMatch, WellDatasetRecord } from '../types/assessment';
import type {
  ParcelProvenance,
  WellContainmentState,
  WellDetermination,
  WellStatusFilter,
} from '../types/wellDetermination';
import { DEFAULT_WELL_STATUS_FILTER, passesStatusFilter } from '../types/wellDetermination';
import { decideContainment } from '../utils/containment';
import type { ParcelLookupResult } from './parcelDataset';
import { lookupParcel } from './parcelDataset';
import type { WellDatasetProvider } from './wellDataset';

/**
 * Turns "records near a coordinate" into "is a well on THIS parcel?".
 *
 * The registry providers deliberately know nothing about the property being
 * assessed — they take a coordinate and return what is nearby. The parcel
 * providers know nothing about wells. This is the layer that puts the two
 * together, and it is the only place in the application entitled to say a well
 * is on a parcel.
 *
 * RESOLUTION ORDER, and why it is that way:
 *
 *   1. Parcel identifier. Where a registry publishes one — CA's `APN`, BC's
 *      `legal_pid` — an exact match against the property's own parcel number
 *      is the strongest answer available, because it is the authority's own
 *      assertion about which parcel the well belongs to. It never reads the
 *      coordinate, so it is not subject to the accuracy gate and it works for
 *      California, whose coordinates cannot support a boundary test at all.
 *
 *   2. Geometry, where the coordinate is good enough. Point-in-polygon against
 *      a fetched assessor boundary, with a margin sized to the accuracy class.
 *
 *   3. Undetermined. No identifier, no usable coordinate, or no boundary
 *      available. This is a real answer and the most common one across the five
 *      configured registries — three of them cannot answer requirement 2 at
 *      all from their own data.
 *
 * `undetermined` is NEVER `off_parcel`. A county with no published parcel layer
 * is a gap in our coverage, not evidence about the property.
 */

export interface WellContainmentSummary {
  /** One per registry record, in the order the registry returned them. */
  determinations: WellDetermination[];
  /** The boundary used, when one was obtained. Null otherwise. */
  parcel: ParcelProvenance | null;
  /**
   * The parcel-level answer, by precedence. NOT a boolean, and nothing
   * downstream may reduce it to one.
   */
  overall: WellContainmentState;
  counts: Record<WellContainmentState, number>;
  /** Determinations asserting a well IS on the parcel. Drives the risk rule. */
  onParcel: WellDetermination[];
  /** Determinations a human has to resolve — ambiguous or undetermined. */
  reviewRequired: WellDetermination[];
  /** Carried through from the registry so "at least N" survives to the report. */
  truncated: boolean;
  recordCount: number;
  /** Records excluded by the status filter. Zero under the accept-all default. */
  filteredOut: number;
  registryProvider: string;
}

/**
 * Precedence for the parcel-level answer.
 *
 * `off_parcel` ranks LAST deliberately. It is the only state that clears a
 * parcel, so it may only be reported when every record was determined and every
 * one of them landed outside. One undetermined record is enough to stop this
 * reading as "no well here".
 */
const PRECEDENCE: WellContainmentState[] = [
  'on_parcel_by_apn',
  'on_parcel',
  'ambiguous',
  'undetermined',
  'off_parcel',
];

function emptyCounts(): Record<WellContainmentState, number> {
  return {
    on_parcel_by_apn: 0,
    on_parcel: 0,
    ambiguous: 0,
    off_parcel: 0,
    undetermined: 0,
  };
}

export interface WellFusionInput {
  property: {
    latitude: number;
    longitude: number;
    /** The assessor's key as carried on the property record. May be blank. */
    parcelNumber: string | null;
  };
  provider: WellDatasetProvider;
  match: WellDatasetMatch;
  /**
   * Which well conditions count. Defaults to accept-all, and deliberately so:
   * whether a decommissioned well remains a cross-connection path is a pending
   * client decision, and this module takes no position on it.
   */
  statusFilter?: WellStatusFilter;
  /** Overrides the per-accuracy-class boundary margin. */
  bufferOverride?: number;
  /** Injected in tests so a determination can be exercised without network. */
  parcelLookup?: (query: {
    apn?: string | null;
    latitude: number;
    longitude: number;
  }) => Promise<ParcelLookupResult>;
}

export async function resolveWellContainment(
  input: WellFusionInput
): Promise<WellContainmentSummary> {
  const { property, provider, match } = input;
  const statusFilter = input.statusFilter ?? DEFAULT_WELL_STATUS_FILTER;
  const lookup = input.parcelLookup ?? lookupParcel;

  const considered = match.records.filter((r) => passesStatusFilter(r.status, statusFilter));
  const filteredOut = match.records.length - considered.length;

  /*
   * The parcel is fetched ONCE for the property, not once per well. A dense
   * urban lookup can return twenty-five records and they all sit on the same
   * parcel; twenty-five identical assessor queries would be the difference
   * between a batch that completes and one that gets rate limited.
   *
   * Skipped entirely when there is nothing to determine — a registry that
   * returned no records needs no boundary.
   */
  let parcelResult: ParcelLookupResult = { kind: 'no_provider' };
  if (considered.length > 0) {
    parcelResult = await lookup({
      apn: property.parcelNumber,
      latitude: property.latitude,
      longitude: property.longitude,
    });
  }

  const parcel: ParcelProvenance | null =
    parcelResult.kind === 'found'
      ? {
          provider: parcelResult.parcel.provider,
          apn: parcelResult.parcel.apn,
          sourceUrl: parcelResult.parcel.sourceUrl,
          fetchedAt: parcelResult.parcel.fetchedAt,
          crs: parcelResult.parcel.crs,
        }
      : null;

  const determinations = considered.map((record) =>
    determine(record, property.parcelNumber, provider, parcelResult, input.bufferOverride)
  );

  const counts = emptyCounts();
  for (const d of determinations) counts[d.state] += 1;

  /*
   * With no records at all the parcel is not "clear" — it is unexamined by this
   * registry, and three of the five cannot examine it in principle. Reporting
   * `off_parcel` here is exactly the false negative this work exists to remove.
   */
  const overall: WellContainmentState =
    determinations.length === 0
      ? 'undetermined'
      : (PRECEDENCE.find((state) => counts[state] > 0) ?? 'undetermined');

  return {
    determinations,
    parcel,
    overall,
    counts,
    onParcel: determinations.filter(
      (d) => d.state === 'on_parcel' || d.state === 'on_parcel_by_apn'
    ),
    reviewRequired: determinations.filter(
      (d) => d.state === 'ambiguous' || d.state === 'undetermined'
    ),
    truncated: match.truncated,
    recordCount: match.recordCount,
    filteredOut,
    registryProvider: match.source,
  };
}

function determine(
  record: WellDatasetRecord,
  propertyParcelId: string | null,
  provider: WellDatasetProvider,
  parcelResult: ParcelLookupResult,
  bufferOverride: number | undefined
): WellDetermination {
  const decision = decideContainment({
    wellLatitude: record.latitude,
    wellLongitude: record.longitude,
    // Only consult the identifier where the registry actually publishes one.
    // Reading a field the provider does not populate would silently compare
    // undefined against undefined and match nothing, which looks the same as a
    // real negative and is not.
    wellParcelId: provider.publishesParcelId ? record.apn : null,
    propertyParcelId,
    accuracy: record.accuracyClass,
    parcel: parcelResult,
    bufferOverride,
  });

  return {
    state: decision.state,
    method: decision.method,
    accuracyClass: record.accuracyClass,
    bufferMeters: decision.bufferMeters,
    boundaryDistanceMeters: decision.boundaryDistanceMeters,
    well: {
      id: record.id,
      latitude: record.latitude,
      longitude: record.longitude,
      permitId: record.permitId,
      apn: record.apn,
      status: record.status,
      statusRaw: record.statusRaw,
      completedAt: record.completedAt,
      useType: record.useType,
      depthMeters: record.depthMeters,
      sourceUrl: record.sourceUrl,
      city: record.city,
      county: record.county,
      accuracyClass: record.accuracyClass,
    },
    parcel:
      parcelResult.kind === 'found'
        ? {
            provider: parcelResult.parcel.provider,
            apn: parcelResult.parcel.apn,
            sourceUrl: parcelResult.parcel.sourceUrl,
            fetchedAt: parcelResult.parcel.fetchedAt,
            crs: parcelResult.parcel.crs,
          }
        : null,
    registryProvider: provider.name,
    reason: decision.reason,
  };
}
