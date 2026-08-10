import type { AssessmentFindings, PropertyImage, WellDatasetMatch } from '../types/assessment';
import { emptyReviews } from '../types/assessment';
import type { PropertyRecord } from '../types/platform';
import type { RiskResult } from '../utils/risk';
import { assessRisk } from '../utils/risk';
import { Cancelled } from '../utils/concurrency';
import type { ImageryKind } from './imagery';
import { fetchImagery, retrievalBlockedReason } from './imagery';
import { analyzePropertyImages } from './vision';
import { resolveWellProvider } from './wellDataset';

/**
 * One parcel, assessed end to end, with no UI attached.
 *
 * `App.tsx` spreads this same sequence across four handlers, each closing over
 * component state and each guarding itself with `activePropertyIdRef` so a late
 * result cannot land on the wrong parcel. That guard is the right answer for an
 * interactive screen and it stays exactly as it is — but it also means starting
 * a second run discards the first, which is precisely why more than one
 * assessment could never run at once.
 *
 * This function sidesteps the problem rather than weakening the guard: the
 * parcel arrives as an ARGUMENT and never as ambient state, so there is no
 * "current property" for a result to be misattributed to. Nothing here reads or
 * writes React state.
 *
 * It composes existing modules and reimplements none of them — `fetchImagery`,
 * `analyzePropertyImages`, the well providers and `assessRisk` are called as the
 * interactive path calls them, so the two paths cannot drift into scoring the
 * same parcel differently.
 */

/**
 * What a batch produces for one parcel.
 *
 * Note what is absent: the images. Each one is a base64 data URL of a 640px
 * composite, and retaining them for every parcel in a territory run is how a
 * batch quietly exhausts the tab's memory. The count is kept because the report
 * cites it as evidence; the bytes are dropped once the model has read them.
 */
export interface AssessmentRunResult {
  propertyId: string;
  analysedAt: string;
  imageCount: number;
  findings: AssessmentFindings;
  wellMatch: WellDatasetMatch | null;
  risk: RiskResult;
  /**
   * Degradations that did not stop the run — a registry that was unreachable,
   * an imagery source with no coverage here. Surfaced rather than swallowed:
   * a parcel scored without its registry check is a weaker determination than
   * one scored with it, and the inspector has to be able to see which they have.
   */
  warnings: string[];
}

export interface AssessmentRunOptions {
  /** Checked between steps. In-flight work is not aborted — see `Cancelled`. */
  signal?: AbortSignal;
  /** Overrides the parcel's own region. Omit to use `property.wellProviderKey`. */
  wellProviderKey?: string;
}

const IMAGERY_KINDS: readonly ImageryKind[] = ['street_view', 'satellite'];

const messageOf = (err: unknown, fallback: string): string =>
  err instanceof Error && err.message ? err.message : fallback;

function checkCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new Cancelled('Cancelled before this parcel finished.');
}

export async function runAssessment(
  property: PropertyRecord,
  options: AssessmentRunOptions = {}
): Promise<AssessmentRunResult> {
  const { signal } = options;
  const warnings: string[] = [];

  checkCancelled(signal);

  /*
   * Registry and imagery are independent, so they overlap. Per-host spacing in
   * services/http.ts keeps the combined outbound rate civil without this having
   * to know anything about it.
   */
  const registryPromise = lookupRegistry(
    property,
    options.wellProviderKey ?? property.wellProviderKey
  );
  const imageryPromise = retrieveImagery(property);

  const [registry, imagery] = await Promise.all([registryPromise, imageryPromise]);
  warnings.push(...registry.warnings, ...imagery.warnings);

  checkCancelled(signal);

  /*
   * No imagery is fatal for this parcel and nothing else. Calling the model with
   * an empty set would return an unanalysed result that scores as though the
   * imagery had been examined and found clean — the exact false negative the
   * tri-state `analysed` flag exists to prevent.
   */
  if (imagery.images.length === 0) {
    throw new Error(
      warnings.length > 0
        ? `No imagery could be retrieved — ${warnings.join('; ')}`
        : 'No imagery could be retrieved for this parcel.'
    );
  }

  const findings = await analyzePropertyImages(imagery.images);

  checkCancelled(signal);

  /*
   * Scored with EMPTY reviews, and that is not a shortcut — a batch has made no
   * determinations. `assessRisk` already models this correctly: unconfirmed
   * findings score without `humanConfirmed`, and a parcel whose inputs are
   * incomplete lands on REQUIRES_REVIEW rather than being cleared. The caller is
   * responsible for filing the result as awaiting review, never as assessed.
   */
  const risk = assessRisk({
    findings,
    reviews: emptyReviews(),
    wellMatch: registry.match,
    cis: property.cis,
    consumption: property.consumption,
  });

  return {
    propertyId: property.id,
    analysedAt: new Date().toISOString(),
    imageCount: imagery.images.length,
    findings,
    wellMatch: registry.match,
    risk,
    warnings,
  };
}

/**
 * A registry that cannot be reached degrades the parcel; it does not fail it.
 *
 * `evaluateRiskRules` already distinguishes "checked, nothing found" from "not
 * checked" and refuses to call the latter clear, so returning null here produces
 * an honest weaker determination rather than a wrong confident one.
 */
async function lookupRegistry(
  property: PropertyRecord,
  providerKey: string
): Promise<{ match: WellDatasetMatch | null; warnings: string[] }> {
  try {
    const match = await resolveWellProvider(providerKey).lookup({
      latitude: property.latitude,
      longitude: property.longitude,
    });
    return { match, warnings: [] };
  } catch (err) {
    return {
      match: null,
      warnings: [messageOf(err, 'the well registry could not be reached')],
    };
  }
}

/**
 * Both viewpoints, retrieved concurrently, each allowed to fail alone.
 *
 * One viewpoint is a usable assessment: aerial alone still answers tanks, street
 * level alone still answers meters. Requiring both would fail parcels that
 * simply have no Street View coverage — a large share of rural service area,
 * which is where wells actually are.
 */
async function retrieveImagery(
  property: PropertyRecord
): Promise<{ images: PropertyImage[]; warnings: string[] }> {
  const settled = await Promise.allSettled(
    IMAGERY_KINDS.map(async (kind) => {
      const blocked = retrievalBlockedReason(kind, true);
      if (blocked) throw new Error(blocked);
      return fetchImagery(kind, property.latitude, property.longitude);
    })
  );

  const images: PropertyImage[] = [];
  const warnings: string[] = [];

  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') images.push(result.value);
    else warnings.push(`${IMAGERY_KINDS[index]}: ${messageOf(result.reason, 'unavailable')}`);
  });

  return { images, warnings };
}
